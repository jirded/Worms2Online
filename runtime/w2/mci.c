/* The CD player the game's music comes from: mciSendCommandA on a "cdaudio"
 * device, as worms2.exe's CD class (vtable 0x46b7a8) uses it:
 *
 *   MCI_OPEN (cdaudio), MCI_SET time format TMSF,
 *   at the start of a match: MCI_STATUS length of track N, MCI_PLAY from
 *   track N to that length, then now and then MCI_STATUS mode, and when the
 *   player has stopped the same again; MCI_STOP / MCI_PAUSE / MCI_CLOSE.
 *
 * (W2-Plus points this import at its own win32.dll, which plays
 * music\TrackNN.ogg or .flac of the game folder in place of the CD.)
 *
 * Here the player is a small state: which track was asked for and when.  The
 * sound is the page's (web-w2/src/music.ts): it sees each command in a block
 * published as host kind 11, plays the track's file and says when it has
 * ended.  With no page (the native build) a track "plays" for the length the
 * player reports for it, by the clock.
 *
 * Platform independent: native Linux and the browser build. */
#include "cpu.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MCI_OPEN 0x803u
#define MCI_CLOSE 0x804u
#define MCI_PLAY 0x806u
#define MCI_SEEK 0x807u
#define MCI_STOP 0x808u
#define MCI_PAUSE 0x809u
#define MCI_SET 0x80Du
#define MCI_STATUS 0x814u
#define MCI_RESUME 0x855u
#define MCI_FROM 0x4u
#define MCI_TRACK 0x10u
#define MCI_SET_TIME_FORMAT 0x400u
#define MCI_MODE_STOP 525u
#define MCI_MODE_PLAY 526u
#define MCI_MODE_PAUSE 529u
#define MCI_FORMAT_TMSF 10u
#define MCIERR_INVALID_DEVICE_ID 257u
#define MCIERR_UNSUPPORTED_FUNCTION 274u

#define MUSIC_TRACKS 32
enum { MUSIC_STOP = 0, MUSIC_PLAY = 1, MUSIC_PAUSE = 2, MUSIC_RESUME = 3 };
/* the block the page reads (host kind 11); web-w2/src/music.ts has the same layout, all u32 */
typedef struct {
    uint32_t magic, version;          /* 'W2MU', 1 */
    uint32_t seq;                     /* game: one more at each command below */
    uint32_t cmd, track;              /* game: MUSIC_*, the CD track (1 is the first) */
    uint32_t page;                    /* page: 1 once it listens */
    uint32_t done_seq;                /* page: the seq of the play command whose track has ended or cannot be played */
    uint32_t ntracks;                 /* page: how many tracks the game folder has (0: not known) */
    uint32_t len_ms[MUSIC_TRACKS];    /* page: the tracks' lengths as it learns them (0: not known), [track - 1] */
} MusicCtl;
static MusicCtl g_mu = { 0x554D3257u /* 'W2MU' */, 1 };
__attribute__((weak)) void w2_music_publish(void *ctl, unsigned size){ (void)ctl; (void)size; }   /* runtime/w2_web/music_web.c */

static int g_open, g_log = -1;
static uint32_t g_timefmt = MCI_FORMAT_TMSF, g_track, g_plays;
static int g_state = MUSIC_STOP;      /* MUSIC_STOP, MUSIC_PLAY or MUSIC_PAUSE */
static double g_t0, g_paused_at;      /* when the track started (seconds), when it was paused */
#define NOMINAL_MS 210000u            /* a track whose length nobody knows: 3:30 */

static double now_s(void){ struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (double)t.tv_sec + t.tv_nsec * 1e-9; }
static uint32_t ld(const uint32_t *p){ return __atomic_load_n(p, __ATOMIC_ACQUIRE); }
static uint32_t track_ms(uint32_t track){
    uint32_t v = track >= 1 && track <= MUSIC_TRACKS ? ld(&g_mu.len_ms[track - 1]) : 0u;
    return v ? v : NOMINAL_MS;
}
static void tell_page(int cmd, uint32_t track){
    g_mu.cmd = (uint32_t)cmd; g_mu.track = track;
    __atomic_add_fetch(&g_mu.seq, 1u, __ATOMIC_RELEASE);
}
/* is the track asked for still playing?  The page says when it ended; without a page the clock does. */
static int playing(void){
    if (g_state != MUSIC_PLAY) return 0;
    if (ld(&g_mu.page)){ if (ld(&g_mu.done_seq) == ld(&g_mu.seq)) g_state = MUSIC_STOP; }
    else if ((now_s() - g_t0) * 1000.0 >= track_ms(g_track)) g_state = MUSIC_STOP;
    return g_state == MUSIC_PLAY;
}
static uint32_t msf(uint32_t ms){ uint32_t s = ms / 1000u; return (s / 60u) | (s % 60u) << 8 | ((ms % 1000u) * 75u / 1000u) << 16; }

/* mciSendCommandA(device, message, flags, parameters) */
uint32_t w2_mci_command(uint32_t dev, uint32_t msg, uint32_t flags, uint32_t p){
    if (g_log < 0){ const char *e = getenv("W2_MCI_LOG"); g_log = e && *e == '1'; }
    if (g_log) fprintf(stderr, "[mci] device %u message 0x%x flags 0x%x: %08x %08x %08x %08x\n", dev, msg, flags,
                       p ? MR32(p) : 0u, p ? MR32(p + 4u) : 0u, p ? MR32(p + 8u) : 0u, p ? MR32(p + 12u) : 0u);
    if (msg == MCI_OPEN){                       /* MCI_OPEN_PARMS: callback, wDeviceID, type, element, alias */
        if (!g_open){ g_open = 1; w2_music_publish(&g_mu, sizeof g_mu);
                      fprintf(stderr, "[mci] the CD player is open (music: the page's, from the game folder's music\\TrackNN)\n"); }
        if (p) MR32(p + 4u) = 1u;
        return 0;
    }
    if (!g_open || dev != 1u) return MCIERR_INVALID_DEVICE_ID;
    switch (msg){
    case MCI_CLOSE:
        if (g_state != MUSIC_STOP){ g_state = MUSIC_STOP; tell_page(MUSIC_STOP, 0); }
        return 0;
    case MCI_SET:                               /* MCI_SET_PARMS: callback, dwTimeFormat, dwAudio */
        if ((flags & MCI_SET_TIME_FORMAT) && p) g_timefmt = MR32(p + 4u);
        if (g_timefmt != MCI_FORMAT_TMSF) fprintf(stderr, "[mci] time format %u asked: only tracks/minutes/seconds (10) is answered rightly\n", g_timefmt);
        return 0;
    case MCI_PLAY: {                            /* MCI_PLAY_PARMS: callback, dwFrom, dwTo (TMSF: track, then minute, second, frame) */
        uint32_t track = (flags & MCI_FROM) && p ? (MR32(p + 4u) & 0xffu) : (g_track ? g_track : 1u);
        g_track = track; g_state = MUSIC_PLAY; g_t0 = now_s();
        tell_page(MUSIC_PLAY, track);
        if (g_plays++ < 4 || g_log) fprintf(stderr, "[mci] play track %u\n", track);
        return 0; }
    case MCI_STOP:
        if (g_state != MUSIC_STOP){ g_state = MUSIC_STOP; tell_page(MUSIC_STOP, g_track); }
        return 0;
    case MCI_PAUSE:
        if (playing()){ g_state = MUSIC_PAUSE; g_paused_at = now_s(); tell_page(MUSIC_PAUSE, g_track); }
        return 0;
    case MCI_RESUME:
        if (g_state == MUSIC_PAUSE){ g_state = MUSIC_PLAY; g_t0 += now_s() - g_paused_at; tell_page(MUSIC_RESUME, g_track); }
        return 0;
    case MCI_STATUS: {                          /* MCI_STATUS_PARMS: callback, dwReturn, dwItem, dwTrack */
        if (!p) return 0;
        uint32_t item = MR32(p + 8u), track = MR32(p + 12u), v = 0, n = ld(&g_mu.ntracks);
        switch (item){
        case 1: v = msf((flags & MCI_TRACK) ? track_ms(track) : track_ms(g_track ? g_track : 1u)); break;   /* length */
        case 2: { uint32_t ms = g_state == MUSIC_STOP ? 0u : (uint32_t)(((g_state == MUSIC_PAUSE ? g_paused_at : now_s()) - g_t0) * 1000.0);
                  v = (g_track ? g_track : 1u) | msf(ms) << 8; break; }                                      /* position, TMSF */
        case 3: v = n ? n : 13u; break;                                                                     /* number of tracks */
        case 4: v = playing() ? MCI_MODE_PLAY : g_state == MUSIC_PAUSE ? MCI_MODE_PAUSE : MCI_MODE_STOP; break;
        case 5: v = 1u; break;                                                                              /* a disc is in */
        case 6: v = g_timefmt; break;
        case 7: v = 1u; break;                                                                              /* ready */
        case 8: v = g_track ? g_track : 1u; break;                                                          /* current track */
        default: fprintf(stderr, "[mci] status item %u is not known: 0\n", item); break;
        }
        MR32(p + 4u) = v;
        return 0; }
    case MCI_SEEK: return 0;
    default:
        fprintf(stderr, "[mci] message 0x%x is not handled\n", msg);
        return MCIERR_UNSUPPORTED_FUNCTION;
    }
}
