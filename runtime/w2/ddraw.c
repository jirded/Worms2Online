/* DirectDraw for worms2.exe: IDirectDraw / IDirectDraw2, IDirectDrawSurface
 * (1 to 3), IDirectDrawPalette and IDirectDrawClipper as guest COM objects
 * (w2com.h), drawn in software.
 *
 * A surface's pixels live in guest memory (the game locks a surface and writes
 * it directly).  The primary surface is the screen: a Flip, an Unlock of it,
 * a Blt onto it or a change of its palette "presents" it:
 *   - w2_fb_present() gets the frame (the browser build shows it; nothing natively),
 *   - the virtual clock and the watchdog are told (vclock_tick, watchdog_on_present),
 *   - W2_DUMP=N writes every N-th frame as PNG into W2_DUMP_DIR (default ./frames).
 * A Flip waits for the next 60 Hz tick as a display would (W2_FPS=0: no wait).
 *
 * Platform independent: native Linux and the browser build. */
#include "w2com.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/stat.h>

/* ---- DirectDraw constants */
#define DDSD_CAPS 0x1u
#define DDSD_HEIGHT 0x2u
#define DDSD_WIDTH 0x4u
#define DDSD_PITCH 0x8u
#define DDSD_BACKBUFFERCOUNT 0x20u
#define DDSD_LPSURFACE 0x800u
#define DDSD_PIXELFORMAT 0x1000u
#define DDSD_CKSRCBLT 0x10000u
#define DDSD_REFRESHRATE 0x40000u
#define DDSCAPS_BACKBUFFER 0x4u
#define DDSCAPS_COMPLEX 0x8u
#define DDSCAPS_FLIP 0x10u
#define DDSCAPS_FRONTBUFFER 0x20u
#define DDSCAPS_OFFSCREENPLAIN 0x40u
#define DDSCAPS_PRIMARYSURFACE 0x200u
#define DDSCAPS_SYSTEMMEMORY 0x800u
#define DDSCAPS_VIDEOMEMORY 0x4000u
#define DDSCAPS_VISIBLE 0x8000u
#define DDPF_PALETTEINDEXED8 0x20u
#define DDPF_RGB 0x40u
#define DDBLT_COLORFILL 0x400u
#define DDBLT_DDFX 0x800u
#define DDBLT_KEYSRC 0x8000u
#define DDBLT_KEYSRCOVERRIDE 0x10000u
#define DDBLT_ROP 0x20000u
#define DDBLTFX_MIRRORLEFTRIGHT 0x2u
#define DDBLTFX_MIRRORUPDOWN 0x4u
#define DDBLTFAST_SRCCOLORKEY 0x1u
#define DDCKEY_SRCBLT 0x8u
#define DESC_SIZE 108u
#define DESC_PF 72u          /* DDPIXELFORMAT inside DDSURFACEDESC */
#define DESC_CAPS 104u
#define FX_DDFX 4u
#define FX_ROP 8u
#define FX_FILL 80u
#define FX_CKSRC 92u

/* ---- state */
typedef struct {
    int used, ref;
    uint32_t obj;                 /* the guest object */
    uint32_t w, h, bpp, pitch;
    uint32_t pix;                 /* guest address of the pixels */
    uint32_t caps;
    int has_ck; uint32_t ck;
    uint32_t pal, clip;           /* guest objects, 0 = none */
    int back;                     /* a primary's back buffer (index), -1 = none */
    int owner;                    /* a back buffer's primary (index), -1 = a surface of its own */
    int locks;
} Surf;
typedef struct { int used, ref; uint32_t obj; uint8_t rgbx[256][4]; } Pal;
#define MAXSURF 1024
#define MAXPAL 64
static Surf g_s[MAXSURF];
static Pal  g_p[MAXPAL];
static int g_if_dd, g_if_dd2, g_if_surf, g_if_pal, g_if_clip;
static uint32_t g_dd, g_dd2;                 /* the one DirectDraw object, in both versions */
static uint32_t g_mode_w = 640, g_mode_h = 480, g_mode_bpp = 8;
static int g_primary = -1;
static uint64_t g_frames, g_presents, g_blts, g_locks, g_unknown_rop;
static int g_vblank_waited;

/* an object's extra word is its index + 1 into g_s / g_p (0 = dead) */
static Surf *surf_of(uint32_t obj){
    if (w2com_iface(obj) != g_if_surf) return 0;
    uint32_t i = MR32(obj + 4u);
    return i && i <= MAXSURF && g_s[i - 1].used ? &g_s[i - 1] : 0;
}
static Pal *pal_of(uint32_t obj){
    if (w2com_iface(obj) != g_if_pal) return 0;
    uint32_t i = MR32(obj + 4u);
    return i && i <= MAXPAL && g_p[i - 1].used ? &g_p[i - 1] : 0;
}
static uint32_t bytes_pp(uint32_t bpp){ return (bpp + 7u) / 8u; }

/* ---- presenting the primary surface */
__attribute__((weak)) void w2_fb_present(const uint8_t *pix, int w, int h, int pitch, int bpp, const uint8_t (*pal)[4]){
    (void)pix; (void)w; (void)h; (void)pitch; (void)bpp; (void)pal; }
void vclock_tick(void); void watchdog_on_present(void);
void w2_touch_frame(void);                             /* w2_touch.c: the game's view for the page */
long metal_frames(void){ return (long)g_frames; }     /* the runtime's frame count (keyboard.c, the logs) */
/* win32.c's clock moves with the frames, and without frames only creeps.  Before the first frame there is
 * nothing to pace: a network game waits there for its connection and its players in loops that count the
 * clock's 20 ms (0x4339c0: the network object's tick, which looks for the players every 100 ticks), and with
 * the creeping clock those 2 s took 16 in the browser.  So until the first frame the clock is the real one.
 * And in a network game throughout: after loading, a machine waits for the others in a loop that shows no
 * frame either, its messages paced by the same 20 ms; with the creeping clock it sent each one ten times in a
 * burst now and then, and the page that had loaded first never got out of its loading picture. */
int w2_dplay_open(void);                              /* dplay.c */
int vclock_stall_runs_real(void){ return g_frames == 0 || w2_dplay_open(); }
/* In a network game the machine whose player's turn it is deals the game's ticks out, and the others run them
 * by their own clocks.  The time of a frame that took seconds (the browser stopped by the phone for a moment) is
 * lost to such a machine, and the game then plays behind the others until the turn changes (and they then wait
 * that long for it): win32.c's clock then runs fast for as long as the dealer's messages come faster than it
 * makes them (vclock_tick).  Never on the machine that deals: the others could not follow it. */
int w2_dplay_role(void); uint32_t w2_dplay_news(void), w2_dplay_dealt(void);   /* dplay.c */
int vclock_owes_stalls(void){ return w2_dplay_role(); }
uint32_t vclock_supply(void){ return w2_dplay_news(); }
uint32_t vclock_dealt(void){ return w2_dplay_dealt(); }
/* the screen's size for GetSystemMetrics and the page's mouse mapping (runtime/web/input_web.c) */
void metal_game_size(unsigned *w, unsigned *h){ if (w) *w = g_mode_w; if (h) *h = g_mode_h; }

static const uint8_t (*screen_pal(const Surf *s))[4]{
    static uint8_t grey[256][4];
    Pal *p = s->pal ? pal_of(s->pal) : 0;
    if (p) return (const uint8_t (*)[4])p->rgbx;
    if (!grey[255][0]) for (int i = 0; i < 256; i++) grey[i][0] = grey[i][1] = grey[i][2] = (uint8_t)i;
    return (const uint8_t (*)[4])grey;
}

/* PNG (stored deflate blocks, no compression) */
static uint32_t crc_tab[256];
static uint32_t crc32_(uint32_t c, const uint8_t *p, size_t n){
    if (!crc_tab[1]) for (uint32_t i = 0; i < 256; i++){ uint32_t x = i; for (int k = 0; k < 8; k++) x = x & 1 ? 0xedb88320u ^ (x >> 1) : x >> 1; crc_tab[i] = x; }
    c = ~c; while (n--) c = crc_tab[(c ^ *p++) & 0xff] ^ (c >> 8); return ~c;
}
static void be32(uint8_t *p, uint32_t v){ p[0] = (uint8_t)(v >> 24); p[1] = (uint8_t)(v >> 16); p[2] = (uint8_t)(v >> 8); p[3] = (uint8_t)v; }
static void chunk(FILE *f, const char *type, const uint8_t *d, uint32_t n){
    uint8_t h[8]; be32(h, n); memcpy(h + 4, type, 4); fwrite(h, 1, 8, f);
    if (n) fwrite(d, 1, n, f);
    uint32_t c = crc32_(0, (const uint8_t *)type, 4); c = crc32_(c, d, n);
    uint8_t t[4]; be32(t, c); fwrite(t, 1, 4, f);
}
static void surf_rgb(const Surf *s, uint8_t *rgb, const uint8_t (*pal)[4]){
    for (uint32_t y = 0; y < s->h; y++){
        const uint8_t *row = g_mem + s->pix + y * s->pitch;
        uint8_t *q = rgb + (size_t)y * s->w * 3;
        for (uint32_t x = 0; x < s->w; x++, q += 3){
            if (s->bpp == 8){ const uint8_t *e = pal[row[x]]; q[0] = e[0]; q[1] = e[1]; q[2] = e[2]; }
            else if (s->bpp == 16){ uint32_t v = (uint32_t)row[2 * x] | (uint32_t)row[2 * x + 1] << 8;
                q[0] = (uint8_t)((v >> 11) * 255 / 31); q[1] = (uint8_t)(((v >> 5) & 63) * 255 / 63); q[2] = (uint8_t)((v & 31) * 255 / 31); }
            else { const uint8_t *e = row + x * bytes_pp(s->bpp); q[0] = e[2]; q[1] = e[1]; q[2] = e[0]; }
        }
    }
}
static void write_png(const char *path, const Surf *s, const uint8_t (*pal)[4]){
    size_t line = 1 + 3 * (size_t)s->w, raw_n = (size_t)s->h * line;
    uint8_t *rgb = malloc((size_t)s->w * s->h * 3), *raw = malloc(raw_n);
    size_t nblk = (raw_n + 65534) / 65535, z_n = 2 + raw_n + nblk * 5 + 4;
    uint8_t *z = malloc(z_n), *o = z;
    if (!rgb || !raw || !z){ free(rgb); free(raw); free(z); return; }
    surf_rgb(s, rgb, pal);
    for (uint32_t y = 0; y < s->h; y++){ raw[y * line] = 0; memcpy(raw + y * line + 1, rgb + (size_t)y * s->w * 3, 3 * (size_t)s->w); }
    *o++ = 0x78; *o++ = 0x01;
    uint32_t a1 = 1, a2 = 0;
    for (size_t i = 0; i < raw_n; i++){ a1 = (a1 + raw[i]) % 65521; a2 = (a2 + a1) % 65521; }
    for (size_t off = 0; off < raw_n; off += 65535){
        uint32_t len = (uint32_t)(raw_n - off < 65535 ? raw_n - off : 65535);
        *o++ = off + len >= raw_n ? 1 : 0;
        *o++ = (uint8_t)len; *o++ = (uint8_t)(len >> 8); *o++ = (uint8_t)~len; *o++ = (uint8_t)(~len >> 8);
        memcpy(o, raw + off, len); o += len;
    }
    be32(o, a2 << 16 | a1); o += 4;
    FILE *f = fopen(path, "wb");
    if (f){
        static const uint8_t sig[8] = { 0x89, 'P', 'N', 'G', 13, 10, 26, 10 };
        fwrite(sig, 1, 8, f);
        uint8_t ih[13]; be32(ih, s->w); be32(ih + 4, s->h); ih[8] = 8; ih[9] = 2; ih[10] = ih[11] = ih[12] = 0;
        chunk(f, "IHDR", ih, 13); chunk(f, "IDAT", z, (uint32_t)(o - z)); chunk(f, "IEND", 0, 0);
        fclose(f);
    }
    free(rgb); free(raw); free(z);
}
static void dump_frame(const char *tag){
    if (g_primary < 0 || !g_s[g_primary].used) return;
    const Surf *s = &g_s[g_primary];
    const char *dir = getenv("W2_DUMP_DIR"); if (!dir || !*dir) dir = "frames";
    mkdir(dir, 0755);
    char path[512]; snprintf(path, sizeof path, "%s/%s%06llu.png", dir, tag, (unsigned long long)g_presents);
    write_png(path, s, screen_pal(s));
    fprintf(stderr, "[ddraw] wrote %s\n", path);
}
static void at_exit_dump(void){ if (getenv("W2_DUMP")) dump_frame("last_"); }

static void wait_vsync(void){
    static double hz = -1, next;
    if (hz < 0){ const char *e = getenv("W2_FPS"); hz = e && *e ? atof(e) : 60.0; }
    if (hz <= 0) return;
    struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
    double now = (double)t.tv_sec + t.tv_nsec * 1e-9;
    if (next == 0 || now > next + 0.1) next = now;
    next += 1.0 / hz;
    if (next > now){ struct timespec ts = { 0, (long)((next - now) * 1e9) }; nanosleep(&ts, 0); }
}

/* the primary has a new picture: flip = 1 for a Flip (a display frame), 0 for a
 * direct change (Unlock, Blt, palette) */
static void present(int flip){
    if (g_primary < 0 || !g_s[g_primary].used) return;
    Surf *s = &g_s[g_primary];
    static int reg;
    if (!reg){ reg = 1; atexit(at_exit_dump); }
    g_presents++;
    w2_fb_present(g_mem + s->pix, (int)s->w, (int)s->h, (int)s->pitch, (int)s->bpp, screen_pal(s));
    { const char *d = getenv("W2_DUMP");
      if (d && *d){ long n = atol(d); if (n > 0 && g_presents % (unsigned long)n == 0) dump_frame("f"); } }
    if (flip){
        if (!g_vblank_waited) wait_vsync();
        g_vblank_waited = 0;
    }
    g_frames++;
    /* W2_STALL=<frame>:<ms>: the thread that shows the frames stands still for that long (4 s when no time is
     * given) at that frame, reading no clock, as a machine does whose system stopped the program for a moment (a
     * test's: what a machine of a network game does afterwards, win32.c vclock_tick) */
    { static long at = -1, ms;
      if (at < 0){ const char *e = getenv("W2_STALL"); at = 0;
                   if (e && *e){ at = atol(e); if (at < 0) at = 0; const char *c = strchr(e, ':'); ms = c ? atol(c + 1) : 4000; if (ms < 0) ms = 0; } }
      if (at > 0 && (long)g_frames == at){ fprintf(stderr, "[ddraw] W2_STALL: standing still for %ld ms at frame %ld\n", ms, at);
          struct timespec ts = { ms / 1000, (ms % 1000) * 1000000L }; nanosleep(&ts, 0); } }
    w2_touch_frame();
    watchdog_on_present();
    vclock_tick();
    if ((g_frames % 600) == 1) fprintf(stderr, "[ddraw] frame %llu (%ux%u, %u bits)\n", (unsigned long long)g_frames, s->w, s->h, s->bpp);
}

/* ---- surfaces */
static void put_pixfmt(uint32_t pf, uint32_t bpp){
    for (uint32_t k = 0; k < 32u; k += 4u) MR32(pf + k) = 0;
    MR32(pf) = 32u;
    MR32(pf + 12u) = bpp;
    if (bpp == 8){ MR32(pf + 4u) = DDPF_RGB | DDPF_PALETTEINDEXED8; }
    else if (bpp == 16){ MR32(pf + 4u) = DDPF_RGB; MR32(pf + 16u) = 0xF800u; MR32(pf + 20u) = 0x07E0u; MR32(pf + 24u) = 0x001Fu; }
    else { MR32(pf + 4u) = DDPF_RGB; MR32(pf + 16u) = 0xFF0000u; MR32(pf + 20u) = 0x00FF00u; MR32(pf + 24u) = 0x0000FFu; }
}
static void put_desc(uint32_t d, const Surf *s, uint32_t lpsurface, int with_ptr){
    uint32_t size = MR32(d);
    if (size < DESC_SIZE || size > 256u) size = DESC_SIZE;
    for (uint32_t k = 4u; k < size; k += 4u) MR32(d + k) = 0;
    MR32(d + 4u)  = DDSD_CAPS | DDSD_HEIGHT | DDSD_WIDTH | DDSD_PITCH | DDSD_PIXELFORMAT | (with_ptr ? DDSD_LPSURFACE : 0u)
                  | (s->has_ck ? DDSD_CKSRCBLT : 0u);
    MR32(d + 8u)  = s->h;
    MR32(d + 12u) = s->w;
    MR32(d + 16u) = s->pitch;
    MR32(d + 20u) = s->back >= 0 ? 1u : 0u;
    MR32(d + 36u) = with_ptr ? lpsurface : 0u;
    if (s->has_ck){ MR32(d + 64u) = s->ck; MR32(d + 68u) = s->ck; }
    put_pixfmt(d + DESC_PF, s->bpp);
    MR32(d + DESC_CAPS) = s->caps;
}
static int surf_new(uint32_t w, uint32_t h, uint32_t bpp, uint32_t caps){
    int i; for (i = 0; i < MAXSURF && g_s[i].used; i++){}
    if (i == MAXSURF || !w || !h || w > 16384u || h > 16384u) return -1;
    Surf *s = &g_s[i];
    memset(s, 0, sizeof *s);
    s->w = w; s->h = h; s->bpp = bpp; s->caps = caps; s->back = -1; s->owner = -1; s->ref = 1;
    s->pitch = (w * bytes_pp(bpp) + 3u) & ~3u;
    s->pix = w2com_alloc(s->pitch * h + 16u);
    s->obj = w2com_new(g_if_surf, 4u);
    if (!s->pix || !s->obj){ w2com_free(s->pix); return -1; }
    MR32(s->obj + 4u) = (uint32_t)i + 1u;
    s->used = 1;
    return i;
}
static void surf_free(int i){
    Surf *s = &g_s[i];
    if (!s->used) return;
    if (s->back >= 0) surf_free(s->back);
    if (g_primary == i) g_primary = -1;
    w2com_free(s->pix);
    MR32(s->obj + 4u) = 0;            /* the guest object stays (a late call on it finds no surface) */
    s->used = 0;
}

typedef struct { int32_t l, t, r, b; } Rect;
static Rect rect_at(uint32_t p, const Surf *s){
    Rect q = { 0, 0, (int32_t)s->w, (int32_t)s->h };
    if (p){ q.l = (int32_t)MR32(p); q.t = (int32_t)MR32(p + 4u); q.r = (int32_t)MR32(p + 8u); q.b = (int32_t)MR32(p + 12u); }
    return q;
}
static uint32_t rd_px(const uint8_t *p, uint32_t bytes){
    return bytes == 1 ? p[0] : bytes == 2 ? (uint32_t)(p[0] | p[1] << 8) : bytes == 3 ? (uint32_t)(p[0] | p[1] << 8 | p[2] << 16)
         : (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}
static void wr_px(uint8_t *p, uint32_t bytes, uint32_t v){
    p[0] = (uint8_t)v; if (bytes > 1) p[1] = (uint8_t)(v >> 8); if (bytes > 2) p[2] = (uint8_t)(v >> 16); if (bytes > 3) p[3] = (uint8_t)(v >> 24);
}
static void fill_rect(Surf *d, Rect r, uint32_t color){
    if (r.l < 0) r.l = 0; if (r.t < 0) r.t = 0;
    if (r.r > (int32_t)d->w) r.r = (int32_t)d->w; if (r.b > (int32_t)d->h) r.b = (int32_t)d->h;
    if (r.l >= r.r || r.t >= r.b) return;
    uint32_t bytes = bytes_pp(d->bpp);
    for (int32_t y = r.t; y < r.b; y++){
        uint8_t *row = g_mem + d->pix + (uint32_t)y * d->pitch + (uint32_t)r.l * bytes;
        if (bytes == 1) memset(row, (int)(color & 0xffu), (size_t)(r.r - r.l));
        else for (int32_t x = 0; x < r.r - r.l; x++) wr_px(row + (uint32_t)x * bytes, bytes, color);
    }
}
/* dr of d <- sr of s; stretched when the sizes differ, clipped to both surfaces, optionally colour keyed
 * and mirrored.  Surfaces of different depths are not converted (the game has one depth). */
static void blit(Surf *d, Rect dr, Surf *s, Rect sr, int keyed, uint32_t key, int mirror_x, int mirror_y){
    int32_t dw = dr.r - dr.l, dh = dr.b - dr.t, sw = sr.r - sr.l, sh = sr.b - sr.t;
    if (dw <= 0 || dh <= 0 || sw <= 0 || sh <= 0 || d->bpp != s->bpp) return;
    uint32_t bytes = bytes_pp(d->bpp);
    int32_t x0 = dr.l < 0 ? 0 : dr.l, y0 = dr.t < 0 ? 0 : dr.t;
    int32_t x1 = dr.r > (int32_t)d->w ? (int32_t)d->w : dr.r, y1 = dr.b > (int32_t)d->h ? (int32_t)d->h : dr.b;
    if (x0 >= x1 || y0 >= y1) return;
    int same = dw == sw && dh == sh;
    if (same && !keyed && !mirror_x && !mirror_y){
        /* plain copy: rows with memmove, in the order that survives an overlap within one surface */
        int32_t sx = sr.l + (x0 - dr.l), sy = sr.t + (y0 - dr.t), n = x1 - x0, rows = y1 - y0;
        if (sx < 0){ x0 -= sx; n += sx; sx = 0; }
        if (sy < 0){ y0 -= sy; rows += sy; sy = 0; }
        if (sx + n > (int32_t)s->w) n = (int32_t)s->w - sx;
        if (sy + rows > (int32_t)s->h) rows = (int32_t)s->h - sy;
        if (n <= 0 || rows <= 0) return;
        int down = d == s && y0 > sy;
        for (int32_t k = 0; k < rows; k++){
            int32_t y = down ? rows - 1 - k : k;
            memmove(g_mem + d->pix + (uint32_t)(y0 + y) * d->pitch + (uint32_t)x0 * bytes,
                    g_mem + s->pix + (uint32_t)(sy + y) * s->pitch + (uint32_t)sx * bytes, (size_t)n * bytes);
        }
        return;
    }
    for (int32_t y = y0; y < y1; y++){
        int32_t ry = y - dr.t; if (mirror_y) ry = dh - 1 - ry;
        int32_t sy = sr.t + (same ? ry : (int32_t)((int64_t)ry * sh / dh));
        if (sy < 0 || sy >= (int32_t)s->h) continue;
        const uint8_t *srow = g_mem + s->pix + (uint32_t)sy * s->pitch;
        uint8_t *drow = g_mem + d->pix + (uint32_t)y * d->pitch;
        for (int32_t x = x0; x < x1; x++){
            int32_t rx = x - dr.l; if (mirror_x) rx = dw - 1 - rx;
            int32_t sx = sr.l + (same ? rx : (int32_t)((int64_t)rx * sw / dw));
            if (sx < 0 || sx >= (int32_t)s->w) continue;
            if (bytes == 1){ uint8_t v = srow[sx]; if (!keyed || v != (uint8_t)key) drow[x] = v; }
            else { uint32_t v = rd_px(srow + (uint32_t)sx * bytes, bytes); if (!keyed || v != key) wr_px(drow + (uint32_t)x * bytes, bytes, v); }
        }
    }
}

enum { S_QueryInterface, S_AddRef, S_Release, S_AddAttachedSurface, S_AddOverlayDirtyRect, S_Blt, S_BltBatch, S_BltFast,
       S_DeleteAttachedSurface, S_EnumAttachedSurfaces, S_EnumOverlayZOrders, S_Flip, S_GetAttachedSurface, S_GetBltStatus,
       S_GetCaps, S_GetClipper, S_GetColorKey, S_GetDC, S_GetFlipStatus, S_GetOverlayPosition, S_GetPalette, S_GetPixelFormat,
       S_GetSurfaceDesc, S_Initialize, S_IsLost, S_Lock, S_ReleaseDC, S_Restore, S_SetClipper, S_SetColorKey,
       S_SetOverlayPosition, S_SetPalette, S_Unlock, S_UpdateOverlay, S_UpdateOverlayDisplay, S_UpdateOverlayZOrder,
       S_GetDDInterface, S_PageLock, S_PageUnlock, S_SetSurfaceDesc };
static const W2Method M_SURF[] = {
    {"QueryInterface",3},{"AddRef",1},{"Release",1},{"AddAttachedSurface",2},{"AddOverlayDirtyRect",2},{"Blt",6},{"BltBatch",4},
    {"BltFast",6},{"DeleteAttachedSurface",3},{"EnumAttachedSurfaces",3},{"EnumOverlayZOrders",4},{"Flip",3},
    {"GetAttachedSurface",3},{"GetBltStatus",2},{"GetCaps",2},{"GetClipper",2},{"GetColorKey",3},{"GetDC",2},{"GetFlipStatus",2},
    {"GetOverlayPosition",3},{"GetPalette",2},{"GetPixelFormat",2},{"GetSurfaceDesc",2},{"Initialize",3},{"IsLost",1},{"Lock",5},
    {"ReleaseDC",2},{"Restore",1},{"SetClipper",2},{"SetColorKey",3},{"SetOverlayPosition",3},{"SetPalette",2},{"Unlock",2},
    {"UpdateOverlay",6},{"UpdateOverlayDisplay",2},{"UpdateOverlayZOrder",3},{"GetDDInterface",2},{"PageLock",2},{"PageUnlock",2},
    {"SetSurfaceDesc",3},
};
uint32_t w2_gdi_surface_dc(uint32_t surface_obj);   /* w2_win32.c: a device context that draws on a surface */

static uint32_t surf_call(CPU *c, int m, const uint32_t *a, int *impl){
    (void)c;
    Surf *s = surf_of(a[0]);
    if (!s){
        if (m == S_Release || m == S_AddRef) return 0;
        fprintf(stderr, "[ddraw] %s on a released surface 0x%08x\n", M_SURF[m].name, a[0]);
        return DDERR_GENERIC;
    }
    int idx = (int)(s - g_s);
    /* a back buffer lives and dies with its primary */
    Surf *life = s->owner >= 0 ? &g_s[s->owner] : s;
    switch (m){
    case S_QueryInterface:           /* IDirectDrawSurface 1 to 3 share the slots: the same object */
        if (!a[2]) return DDERR_INVALIDPARAMS;
        MR32(a[2]) = a[0]; life->ref++; return DD_OK;
    case S_AddRef: return (uint32_t)++life->ref;
    case S_Release:
        if (life->ref > 0) life->ref--;
        if (!life->ref){ surf_free((int)(life - g_s)); return 0; }
        return (uint32_t)life->ref;
    case S_Blt: {
        g_blts++;
        Rect dr = rect_at(a[1], s);
        uint32_t flags = a[4], fx = a[5];
        if (flags & DDBLT_COLORFILL){ fill_rect(s, dr, fx ? MR32(fx + FX_FILL) : 0u); }
        else if (a[2]){
            Surf *src = surf_of(a[2]);
            if (!src) return DDERR_INVALIDPARAMS;
            uint32_t rop = (flags & DDBLT_ROP) && fx ? MR32(fx + FX_ROP) : 0x00CC0020u;
            if (rop == 0x00000042u) fill_rect(s, dr, 0u);                             /* BLACKNESS */
            else {
                if (rop != 0x00CC0020u && !g_unknown_rop++) fprintf(stderr, "[ddraw] Blt raster operation 0x%08x drawn as a copy\n", rop);
                int keyed = 0; uint32_t key = 0;
                if ((flags & DDBLT_KEYSRCOVERRIDE) && fx){ keyed = 1; key = MR32(fx + FX_CKSRC); }
                else if ((flags & DDBLT_KEYSRC) && src->has_ck){ keyed = 1; key = src->ck; }
                uint32_t ddfx = (flags & DDBLT_DDFX) && fx ? MR32(fx + FX_DDFX) : 0u;
                blit(s, dr, src, rect_at(a[3], src), keyed, key, (ddfx & DDBLTFX_MIRRORLEFTRIGHT) != 0, (ddfx & DDBLTFX_MIRRORUPDOWN) != 0);
            }
        }
        else if ((flags & DDBLT_ROP) && fx){
            uint32_t rop = MR32(fx + FX_ROP);
            if (rop == 0x00000042u) fill_rect(s, dr, 0u);
            else if (rop == 0x00FF0062u) fill_rect(s, dr, 0xFFFFFFFFu);               /* WHITENESS */
            else { *impl = 0; return DDERR_UNSUPPORTED; }
        }
        else return DDERR_INVALIDPARAMS;
        if (idx == g_primary) present(0);
        return DD_OK; }
    case S_BltFast: {
        g_blts++;
        Surf *src = surf_of(a[3]);
        if (!src) return DDERR_INVALIDPARAMS;
        Rect sr = rect_at(a[4], src);
        int32_t x = (int32_t)a[1], y = (int32_t)a[2];
        Rect dr = { x, y, x + (sr.r - sr.l), y + (sr.b - sr.t) };
        blit(s, dr, src, sr, (a[5] & DDBLTFAST_SRCCOLORKEY) && src->has_ck, src->ck, 0, 0);
        if (idx == g_primary) present(0);
        return DD_OK; }
    case S_Flip: {
        if (s->back < 0) return DDERR_GENERIC;          /* DDERR_NOTFLIPPABLE in spirit */
        Surf *b = &g_s[s->back];
        uint32_t t = s->pix; s->pix = b->pix; b->pix = t;
        present(1);
        return DD_OK; }
    case S_GetAttachedSurface: {
        if (!a[2]) return DDERR_INVALIDPARAMS;
        uint32_t want = a[1] ? MR32(a[1]) : 0u;
        if (s->back >= 0 && (!want || (want & (DDSCAPS_BACKBUFFER | DDSCAPS_FLIP)))){
            MR32(a[2]) = g_s[s->back].obj; s->ref++; return DD_OK; }
        MR32(a[2]) = 0; return DDERR_NOTFOUND; }
    case S_EnumAttachedSurfaces:
        if (s->back >= 0 && a[2]){
            uint32_t d = w2com_alloc(DESC_SIZE); MR32(d) = DESC_SIZE; put_desc(d, &g_s[s->back], 0, 0);
            uint32_t args[3] = { g_s[s->back].obj, d, a[1] };
            s->ref++;
            call_guest(c, a[2], 3, args);
            w2com_free(d);
        }
        return DD_OK;
    case S_AddAttachedSurface: case S_DeleteAttachedSurface: return DD_OK;
    case S_GetBltStatus: case S_GetFlipStatus: case S_IsLost: case S_Restore: case S_PageLock: case S_PageUnlock: return DD_OK;
    case S_GetCaps: if (a[1]) MR32(a[1]) = s->caps; return DD_OK;
    case S_GetPixelFormat: if (!a[1]) return DDERR_INVALIDPARAMS; put_pixfmt(a[1], s->bpp); return DD_OK;
    case S_GetSurfaceDesc: if (!a[1]) return DDERR_INVALIDPARAMS; put_desc(a[1], s, 0, 0); return DD_OK;
    case S_Lock: {
        if (!a[2]) return DDERR_INVALIDPARAMS;
        g_locks++;
        uint32_t p = s->pix;
        if (a[1]){ Rect r = rect_at(a[1], s);
            if (r.l < 0 || r.t < 0 || r.l > (int32_t)s->w || r.t > (int32_t)s->h) return DDERR_INVALIDPARAMS;
            p += (uint32_t)r.t * s->pitch + (uint32_t)r.l * bytes_pp(s->bpp); }
        put_desc(a[2], s, p, 1);
        s->locks++;
        return DD_OK; }
    case S_Unlock:
        if (s->locks > 0) s->locks--;
        if (idx == g_primary) present(0);
        return DD_OK;
    case S_SetColorKey:
        if (!(a[1] & DDCKEY_SRCBLT)){ fprintf(stderr, "[ddraw] SetColorKey flags 0x%x: only the source key is kept\n", a[1]); return DD_OK; }
        if (a[2]){ s->has_ck = 1; s->ck = MR32(a[2]); } else s->has_ck = 0;
        return DD_OK;
    case S_GetColorKey:
        if (!s->has_ck || !a[2]) return DDERR_NOCOLORKEY;
        MR32(a[2]) = s->ck; MR32(a[2] + 4u) = s->ck; return DD_OK;
    case S_SetPalette: {
        Pal *np = a[1] ? pal_of(a[1]) : 0, *op = s->pal ? pal_of(s->pal) : 0;
        if (np) np->ref++;
        if (op && op->ref > 0) op->ref--;
        s->pal = np ? a[1] : 0u;
        if (s->back >= 0) g_s[s->back].pal = s->pal;
        if (idx == g_primary) present(0);
        return DD_OK; }
    case S_GetPalette:
        if (!a[1]) return DDERR_INVALIDPARAMS;
        if (!s->pal || !pal_of(s->pal)){ MR32(a[1]) = 0; return DDERR_NOPALETTEATTACHED; }
        MR32(a[1]) = s->pal; pal_of(s->pal)->ref++; return DD_OK;
    case S_SetClipper: s->clip = a[1]; return DD_OK;
    case S_GetClipper:
        if (!a[1]) return DDERR_INVALIDPARAMS;
        MR32(a[1]) = s->clip; return s->clip ? DD_OK : DDERR_NOCLIPPERATTACHED;
    case S_GetDC:
        if (!a[1]) return DDERR_INVALIDPARAMS;
        MR32(a[1]) = w2_gdi_surface_dc(a[0]); s->locks++; return DD_OK;
    case S_ReleaseDC:
        if (s->locks > 0) s->locks--;
        if (idx == g_primary) present(0);
        return DD_OK;
    case S_GetDDInterface: if (a[1]) MR32(a[1]) = g_dd; return DD_OK;
    default: *impl = 0; return DDERR_UNSUPPORTED;
    }
}
/* for the GDI calls on a surface's device context (w2_win32.c) */
int w2_dd_surface_info(uint32_t obj, uint32_t *pix, uint32_t *w, uint32_t *h, uint32_t *pitch, uint32_t *bpp){
    Surf *s = surf_of(obj);
    if (!s) return 0;
    *pix = s->pix; *w = s->w; *h = s->h; *pitch = s->pitch; *bpp = s->bpp;
    return 1;
}

/* ---- palettes */
enum { P_QueryInterface, P_AddRef, P_Release, P_GetCaps, P_GetEntries, P_Initialize, P_SetEntries };
static const W2Method M_PAL[] = { {"QueryInterface",3},{"AddRef",1},{"Release",1},{"GetCaps",2},{"GetEntries",5},{"Initialize",4},{"SetEntries",5} };
static int pal_on_screen(uint32_t obj){ return g_primary >= 0 && g_s[g_primary].used && g_s[g_primary].pal == obj; }
static uint32_t pal_call(CPU *c, int m, const uint32_t *a, int *impl){
    (void)c;
    Pal *p = pal_of(a[0]);
    if (!p) return m == P_Release || m == P_AddRef ? 0u : DDERR_GENERIC;
    switch (m){
    case P_QueryInterface: if (!a[2]) return DDERR_INVALIDPARAMS; MR32(a[2]) = a[0]; p->ref++; return DD_OK;
    case P_AddRef: return (uint32_t)++p->ref;
    case P_Release:
        if (p->ref > 0) p->ref--;
        if (!p->ref && !pal_on_screen(a[0])){ p->used = 0; MR32(a[0] + 4u) = 0; return 0; }
        return (uint32_t)p->ref;
    case P_GetCaps: if (a[1]) MR32(a[1]) = 0x44u; return DD_OK;       /* DDPCAPS_8BIT | DDPCAPS_ALLOW256 */
    case P_GetEntries: case P_SetEntries: {
        uint32_t start = a[2], n = a[3], e = a[4];
        if (!e || start > 256u || n > 256u - start) return DDERR_INVALIDPARAMS;
        if (m == P_GetEntries) memcpy(g_mem + e, p->rgbx[start], 4u * n);
        else { memcpy(p->rgbx[start], g_mem + e, 4u * n); if (pal_on_screen(a[0])) present(0); }
        return DD_OK; }
    case P_Initialize: return DD_OK;
    default: *impl = 0; return DDERR_UNSUPPORTED;
    }
}

/* ---- clippers: the window is the whole screen, nothing to clip to */
enum { C_QueryInterface, C_AddRef, C_Release, C_GetClipList, C_GetHWnd, C_Initialize, C_IsClipListChanged, C_SetClipList, C_SetHWnd };
static const W2Method M_CLIP[] = { {"QueryInterface",3},{"AddRef",1},{"Release",1},{"GetClipList",4},{"GetHWnd",2},{"Initialize",3},
                                   {"IsClipListChanged",2},{"SetClipList",3},{"SetHWnd",3} };
static uint32_t clip_call(CPU *c, int m, const uint32_t *a, int *impl){
    (void)c;
    switch (m){
    case C_QueryInterface: if (!a[2]) return DDERR_INVALIDPARAMS; MR32(a[2]) = a[0]; MR32(a[0] + 8u)++; return DD_OK;
    case C_AddRef: return ++MR32(a[0] + 8u);
    case C_Release: if (MR32(a[0] + 8u)) MR32(a[0] + 8u)--; return MR32(a[0] + 8u);
    case C_SetHWnd: MR32(a[0] + 4u) = a[2]; return DD_OK;
    case C_GetHWnd: if (a[1]) MR32(a[1]) = MR32(a[0] + 4u); return DD_OK;
    case C_IsClipListChanged: if (a[1]) MR32(a[1]) = 0; return DD_OK;
    case C_Initialize: case C_SetClipList: return DD_OK;
    default: *impl = 0; return DDERR_UNSUPPORTED;
    }
}

/* ---- IDirectDraw / IDirectDraw2: the same methods; SetDisplayMode has two more arguments in 2 */
enum { D_QueryInterface, D_AddRef, D_Release, D_Compact, D_CreateClipper, D_CreatePalette, D_CreateSurface, D_DuplicateSurface,
       D_EnumDisplayModes, D_EnumSurfaces, D_FlipToGDISurface, D_GetCaps, D_GetDisplayMode, D_GetFourCCCodes, D_GetGDISurface,
       D_GetMonitorFrequency, D_GetScanLine, D_GetVerticalBlankStatus, D_Initialize, D_RestoreDisplayMode, D_SetCooperativeLevel,
       D_SetDisplayMode, D_WaitForVerticalBlank, D_GetAvailableVidMem };
static const W2Method M_DD[] = {
    {"QueryInterface",3},{"AddRef",1},{"Release",1},{"Compact",1},{"CreateClipper",4},{"CreatePalette",5},{"CreateSurface",4},
    {"DuplicateSurface",3},{"EnumDisplayModes",5},{"EnumSurfaces",5},{"FlipToGDISurface",1},{"GetCaps",3},{"GetDisplayMode",2},
    {"GetFourCCCodes",3},{"GetGDISurface",2},{"GetMonitorFrequency",2},{"GetScanLine",2},{"GetVerticalBlankStatus",2},
    {"Initialize",2},{"RestoreDisplayMode",1},{"SetCooperativeLevel",3},{"SetDisplayMode",4},{"WaitForVerticalBlank",3},
};
static const W2Method M_DD2[] = {
    {"QueryInterface",3},{"AddRef",1},{"Release",1},{"Compact",1},{"CreateClipper",4},{"CreatePalette",5},{"CreateSurface",4},
    {"DuplicateSurface",3},{"EnumDisplayModes",5},{"EnumSurfaces",5},{"FlipToGDISurface",1},{"GetCaps",3},{"GetDisplayMode",2},
    {"GetFourCCCodes",3},{"GetGDISurface",2},{"GetMonitorFrequency",2},{"GetScanLine",2},{"GetVerticalBlankStatus",2},
    {"Initialize",2},{"RestoreDisplayMode",1},{"SetCooperativeLevel",3},{"SetDisplayMode",6},{"WaitForVerticalBlank",3},
    {"GetAvailableVidMem",4},
};
static void mode_desc(uint32_t d, uint32_t w, uint32_t h, uint32_t bpp){
    for (uint32_t k = 0; k < DESC_SIZE; k += 4u) MR32(d + k) = 0;
    MR32(d) = DESC_SIZE;
    MR32(d + 4u) = DDSD_HEIGHT | DDSD_WIDTH | DDSD_PITCH | DDSD_PIXELFORMAT | DDSD_REFRESHRATE;
    MR32(d + 8u) = h; MR32(d + 12u) = w; MR32(d + 16u) = (w * bytes_pp(bpp) + 3u) & ~3u; MR32(d + 24u) = 60u;
    put_pixfmt(d + DESC_PF, bpp);
}
static void put_guid(char *out, size_t n, uint32_t p){
    if (!p){ snprintf(out, n, "(null)"); return; }
    snprintf(out, n, "{%08X-%04X-%04X-%02X%02X-%02X%02X%02X%02X%02X%02X}", MR32(p), MR16(p + 4u), MR16(p + 6u), MR8(p + 8u), MR8(p + 9u),
             MR8(p + 10u), MR8(p + 11u), MR8(p + 12u), MR8(p + 13u), MR8(p + 14u), MR8(p + 15u));
}
static uint32_t dd_call(CPU *c, int m, const uint32_t *a, int *impl){
    switch (m){
    case D_QueryInterface: {
        if (!a[2]) return DDERR_INVALIDPARAMS;
        char g[64]; put_guid(g, sizeof g, a[1]);
        uint32_t d1 = a[1] ? MR32(a[1]) : 0u;
        /* IID_IDirectDraw 6C14DB80-A733-11CE-A521-0020AF0BE560, IID_IDirectDraw2 B3A6F3E0-2B43-11CF-A2DE-00AA00B93356 */
        if (d1 == 0xB3A6F3E0u){ if (!g_dd2) g_dd2 = w2com_new(g_if_dd2, 4u); MR32(a[2]) = g_dd2; return g_dd2 ? DD_OK : DDERR_GENERIC; }
        if (d1 == 0x6C14DB80u || d1 == 0u){ MR32(a[2]) = g_dd; return DD_OK; }
        fprintf(stderr, "[ddraw] IDirectDraw::QueryInterface %s: no such interface\n", g);
        MR32(a[2]) = 0; return E_NOINTERFACE_; }
    case D_AddRef: return 2;
    case D_Release: return 1;                       /* the one object stays */
    case D_Compact: case D_FlipToGDISurface: case D_Initialize: case D_RestoreDisplayMode: return DD_OK;
    case D_SetCooperativeLevel:
        fprintf(stderr, "[ddraw] SetCooperativeLevel(hwnd 0x%x, flags 0x%x)\n", a[1], a[2]);
        return DD_OK;
    case D_SetDisplayMode:
        if (!a[1] || !a[2] || (a[3] != 8u && a[3] != 16u && a[3] != 24u && a[3] != 32u)) return DDERR_INVALIDPARAMS;
        g_mode_w = a[1]; g_mode_h = a[2]; g_mode_bpp = a[3];
        fprintf(stderr, "[ddraw] SetDisplayMode %ux%u, %u bits\n", g_mode_w, g_mode_h, g_mode_bpp);
        return DD_OK;
    case D_GetDisplayMode: if (!a[1]) return DDERR_INVALIDPARAMS; mode_desc(a[1], g_mode_w, g_mode_h, g_mode_bpp); return DD_OK;
    case D_EnumDisplayModes: {
        static const uint16_t modes[][2] = { {640,480}, {800,600}, {1024,768} };
        if (!a[4]) return DDERR_INVALIDPARAMS;
        uint32_t d = w2com_alloc(DESC_SIZE);
        for (unsigned k = 0; k < sizeof modes / sizeof modes[0]; k++){
            mode_desc(d, modes[k][0], modes[k][1], 8u);
            uint32_t args[2] = { d, a[3] };
            if (!call_guest(c, a[4], 2, args)) break;      /* DDENUMRET_CANCEL */
        }
        w2com_free(d);
        return DD_OK; }
    case D_GetCaps:
        for (int k = 1; k <= 2; k++) if (a[k]){
            uint32_t size = MR32(a[k]);
            if (size < 8u || size > 1024u) return DDERR_INVALIDPARAMS;
            for (uint32_t q = 4u; q < size; q += 4u) MR32(a[k] + q) = 0;
            /* DDCAPS_BLT | BLTCOLORFILL | BLTSTRETCH | COLORKEY | PALETTE; DDCAPS2 none; DDCKEYCAPS_SRCBLT */
            MR32(a[k] + 4u) = 0x40u | 0x4000000u | 0x200u | 0x400000u | 0x8000u;
            if (size >= 16u) MR32(a[k] + 12u) = 0x200u;
            if (size >= 64u){ MR32(a[k] + 56u) = 8u << 20; MR32(a[k] + 60u) = 8u << 20; }   /* dwVidMemTotal / Free */
        }
        return DD_OK;
    case D_GetAvailableVidMem: if (a[2]) MR32(a[2]) = 8u << 20; if (a[3]) MR32(a[3]) = 8u << 20; return DD_OK;
    case D_GetMonitorFrequency: if (a[1]) MR32(a[1]) = 60u; return DD_OK;
    case D_GetVerticalBlankStatus: if (a[1]) MR32(a[1]) = 1u; return DD_OK;
    case D_GetScanLine: { static uint32_t line; if (a[1]){ line = (line + 37u) % g_mode_h; MR32(a[1]) = line; } return DD_OK; }
    case D_WaitForVerticalBlank: wait_vsync(); g_vblank_waited = 1; return DD_OK;
    case D_GetFourCCCodes: if (a[1]) MR32(a[1]) = 0; return DD_OK;
    case D_GetGDISurface:
        if (!a[1]) return DDERR_INVALIDPARAMS;
        if (g_primary < 0){ MR32(a[1]) = 0; return DDERR_NOTFOUND; }
        MR32(a[1]) = g_s[g_primary].obj; g_s[g_primary].ref++; return DD_OK;
    case D_CreateClipper:
        if (!a[2]) return DDERR_INVALIDPARAMS;
        MR32(a[2]) = w2com_new(g_if_clip, 8u);
        if (!MR32(a[2])) return DDERR_GENERIC;
        MR32(MR32(a[2]) + 8u) = 1; return DD_OK;
    case D_CreatePalette: {
        if (!a[3]) return DDERR_INVALIDPARAMS;
        int i; for (i = 0; i < MAXPAL && g_p[i].used; i++){}
        uint32_t obj = i < MAXPAL ? w2com_new(g_if_pal, 4u) : 0u;
        if (!obj){ MR32(a[3]) = 0; fprintf(stderr, "[ddraw] CreatePalette: out of palettes\n"); return DDERR_GENERIC; }
        Pal *p = &g_p[i]; memset(p, 0, sizeof *p); p->used = 1; p->ref = 1; p->obj = obj;
        MR32(obj + 4u) = (uint32_t)i + 1u;
        if (a[2]) memcpy(p->rgbx, g_mem + a[2], sizeof p->rgbx);
        MR32(a[3]) = obj; return DD_OK; }
    case D_CreateSurface: {
        uint32_t d = a[1];
        if (!d || !a[2]) return DDERR_INVALIDPARAMS;
        uint32_t flags = MR32(d + 4u), caps = (flags & DDSD_CAPS) ? MR32(d + DESC_CAPS) : 0u;
        int i;
        if (caps & DDSCAPS_PRIMARYSURFACE){
            i = surf_new(g_mode_w, g_mode_h, g_mode_bpp, caps | DDSCAPS_VISIBLE | DDSCAPS_FRONTBUFFER);
            if (i >= 0 && (flags & DDSD_BACKBUFFERCOUNT) && MR32(d + 20u)){
                int b = surf_new(g_mode_w, g_mode_h, g_mode_bpp, DDSCAPS_BACKBUFFER | DDSCAPS_FLIP | DDSCAPS_COMPLEX | (caps & (DDSCAPS_VIDEOMEMORY | DDSCAPS_SYSTEMMEMORY)));
                if (b < 0){ surf_free(i); i = -1; }
                else { g_s[i].back = b; g_s[b].owner = i;
                       if (MR32(d + 20u) > 1u) fprintf(stderr, "[ddraw] %u back buffers asked, one made\n", MR32(d + 20u)); }
            }
            if (i >= 0){
                if (g_primary >= 0) fprintf(stderr, "[ddraw] a second primary surface replaces the first as the screen\n");
                g_primary = i;
            }
        } else {
            uint32_t bpp = g_mode_bpp;
            if (flags & DDSD_PIXELFORMAT){ uint32_t b = MR32(d + DESC_PF + 12u); if (b == 8u || b == 16u || b == 24u || b == 32u) bpp = b; }
            if ((flags & (DDSD_WIDTH | DDSD_HEIGHT)) != (DDSD_WIDTH | DDSD_HEIGHT)) return DDERR_INVALIDPARAMS;
            i = surf_new(MR32(d + 12u), MR32(d + 8u), bpp, caps ? caps : DDSCAPS_OFFSCREENPLAIN);
        }
        if (i < 0){ MR32(a[2]) = 0; fprintf(stderr, "[ddraw] CreateSurface failed (flags 0x%x, caps 0x%x, %ux%u)\n", flags, caps, MR32(d + 12u), MR32(d + 8u)); return DDERR_GENERIC; }
        if (flags & DDSD_CKSRCBLT){ g_s[i].has_ck = 1; g_s[i].ck = MR32(d + 64u); }
        if (g_w2com_trace) fprintf(stderr, "[ddraw] surface %d: %ux%u, %u bits, caps 0x%x%s\n", i, g_s[i].w, g_s[i].h, g_s[i].bpp, g_s[i].caps,
                                   g_s[i].back >= 0 ? ", with a back buffer" : "");
        MR32(a[2]) = g_s[i].obj; return DD_OK; }
    default: *impl = 0; return DDERR_UNSUPPORTED;
    }
}

/* DirectDrawCreate(lpGUID, lplpDD, pUnkOuter) */
uint32_t w2_directdraw_create(uint32_t ppdd){
    if (!g_dd){
        g_if_dd   = w2com_register("IDirectDraw", M_DD, sizeof M_DD / sizeof M_DD[0], dd_call);
        g_if_dd2  = w2com_register("IDirectDraw2", M_DD2, sizeof M_DD2 / sizeof M_DD2[0], dd_call);
        g_if_surf = w2com_register("IDirectDrawSurface", M_SURF, sizeof M_SURF / sizeof M_SURF[0], surf_call);
        g_if_pal  = w2com_register("IDirectDrawPalette", M_PAL, sizeof M_PAL / sizeof M_PAL[0], pal_call);
        g_if_clip = w2com_register("IDirectDrawClipper", M_CLIP, sizeof M_CLIP / sizeof M_CLIP[0], clip_call);
        g_dd = w2com_new(g_if_dd, 4u);
    }
    if (!ppdd || !g_dd) return DDERR_GENERIC;
    MR32(ppdd) = g_dd;
    return DD_OK;
}

void w2_dd_report(void){
    int live = 0; uint64_t bytes = 0;
    for (int i = 0; i < MAXSURF; i++) if (g_s[i].used){ live++; bytes += (uint64_t)g_s[i].pitch * g_s[i].h; }
    fprintf(stderr, "\n=== DirectDraw ===\n  mode %ux%u, %u bits; %llu frames (%llu presents), %llu blits, %llu locks; %d surfaces live (%.1f MB)\n",
            g_mode_w, g_mode_h, g_mode_bpp, (unsigned long long)g_frames, (unsigned long long)g_presents,
            (unsigned long long)g_blts, (unsigned long long)g_locks, live, (double)bytes / 1048576.0);
    w2com_report();
}
