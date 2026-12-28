/* DirectPlay as worms2.exe uses it, over a relay's room instead of a service provider.
 *
 * What the game does (its classes at 0x409830.., 0x40e950.., 0x45dbc0.. and the network object 0x429820):
 *   DirectPlayLobbyCreateA -> GetConnectionSettings: here always DPERR_NOTLOBBIED (nobody started the game from
 *   a lobby), QueryInterface for IDirectPlayLobby2A.  Then DirectPlayCreate + QueryInterface IDirectPlay3A, and
 *   by game.dat (byte 0xc5c: which of the network players this machine is) either
 *     the host   CreateAddress(the string of its own player record) InitializeConnection Open(DPOPEN_CREATE)
 *     a joiner   CreateAddress(the host's string) InitializeConnection EnumSessions (it looks for the session
 *                named as game.dat's 0x0c says) Open(DPOPEN_JOIN)
 *   then CreatePlayer(its name), GetPlayerCaps, and every 100 ticks EnumPlayers until each player of game.dat
 *   has been seen BY NAME (the DPNAME's long name).  In play: Send(from, to one player, flags 0), and per tick
 *   GetMessageCount + Receive(DPRECEIVE_ALL) into a 10000-byte buffer.  System messages it acts on:
 *   DPSYS_DESTROYPLAYERORGROUP (it reads dpId and the long name) and DPSYS_HOST.
 *
 * Here: the session is the relay's room, named by the address string (CreateAddress); it is there whoever
 * comes first, so EnumSessions always finds it, under the name the caller looks for.  A member's number in the
 * room is its player's DPID.  Nothing waits but w2net_open. */
#include "w2com.h"
#include "w2net.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define DP_OK                 0u
#define DPERR(n)              (0x88770000u + (n))
#define DPERR_BUFFERTOOSMALL  DPERR(30)
#define DPERR_CANTCREATEPLAYER DPERR(60)
#define DPERR_INVALIDOBJECT   DPERR(130)
#define DPERR_INVALIDPLAYER   DPERR(150)
#define DPERR_NOCONNECTION    DPERR(180)
#define DPERR_NOMESSAGES      DPERR(190)
#define DPERR_NOTLOBBIED      DPERR(1070)
#define DPERR_INVALIDPARAMS_  0x80070057u
#define DPSYS_DESTROYPLAYERORGROUP 0x0005u
#define DPSYS_HOST            0x0101u
#define DPRECEIVE_TOPLAYER    2u
#define DPRECEIVE_FROMPLAYER  4u
#define DPRECEIVE_PEEK        8u

uint32_t com_scratch(uint32_t n);
long metal_frames(void);                                  /* ddraw.c */

/* no link in this build until one is linked in (runtime/linux/w2net_tcp.c, the page's) */
__attribute__((weak)) int      w2net_open(const char *room, int host){ (void)room; (void)host; return -1; }
__attribute__((weak)) uint32_t w2net_id(void){ return 0; }
__attribute__((weak)) int      w2net_send(const uint8_t *f, uint32_t n){ (void)f; (void)n; return -1; }
__attribute__((weak)) int      w2net_poll(uint8_t *b, uint32_t max){ (void)b; (void)max; return -1; }
__attribute__((weak)) void     w2net_close(void){}

#define NAME_MAX_ 63
typedef struct { uint32_t id; char name[NAME_MAX_ + 1]; } Player;
typedef struct Msg { struct Msg *next; uint32_t from, to, n; int names; uint8_t d[]; } Msg;

static int g_if_lobby, g_if_dp1, g_if_dp3;
static uint32_t g_lobby, g_dp1, g_dp3;
static char g_room[64];
static int g_open, g_log = -1;
static uint32_t g_me;                       /* our player's DPID, 0 before CreatePlayer */
static Player g_pl[32]; static int g_npl;
static Msg *g_head, *g_tail;
static uint64_t g_sent, g_sent_bytes, g_got, g_got_bytes;

/* W2_DPLOG=1: the first 80 messages and then every 500th (a page's log loses lines when it is flooded);
 * W2_DPLOG=2: every message */
static int dpon(void){ if (g_log < 0){ const char *e = getenv("W2_DPLOG"); g_log = e ? (atoi(e) > 1 ? 2 : 1) : 0; } return g_log; }
static int dplog(void){
    static uint32_t n;
    if (dpon() != 1) return g_log;
    n++;
    return n <= 80 || n % 500 == 0;
}
/* W2_DPLOG=1: a message's first bytes (the game's: u32 its number, u32 a mask of players, then what it carries;
 * 4 bytes alone acknowledge the message of that number) */
static const char *hex(const uint8_t *d, uint32_t n){
    static char s[3 * 24 + 4];
    uint32_t k = 0;
    for (uint32_t i = 0; i < n && i < 24; i++) k += (uint32_t)snprintf(s + k, sizeof s - k, "%02x%s", d[i], (i & 3) == 3 ? " " : "");
    if (n > 24) snprintf(s + k, sizeof s - k, "..");
    else if (!n) s[0] = 0;
    return s;
}
static const char *gstr(uint32_t p){ return p ? (const char *)(g_mem + p) : ""; }
static uint32_t rd32(const uint8_t *p){ return p[0] | p[1] << 8 | p[2] << 16 | (uint32_t)p[3] << 24; }
/* The game's numbered messages that came NEW (not one sent again), counted for win32.c's clock (ddraw.c
 * vclock_supply): the game sends a player its next message only when the last one is acknowledged, so how fast
 * new ones come says whether the sender has more waiting than it makes.
 * And WHO DEALS THE GAME'S TICKS OUT: the machine whose player's turn it is (not the session's host: seen, the
 * joiner sends the numbered messages in its own turn and the host only acknowledges).  It sends numbered
 * messages and gets acknowledgements; the others get numbered ones and acknowledge.  `g_dealing` follows that:
 * two numbered messages sent with none got between them, and this machine deals; two new ones got with none
 * sent between, and it does not. */
static int g_dealing, g_out_run, g_in_run;
static uint32_t g_outs;                               /* numbered messages sent so far */
static uint32_t g_news;
static struct { uint32_t id, no; } g_last[16];
static void count_new(uint32_t from, const uint8_t *d, uint32_t n){
    if (n <= 4u) return;                                /* 4 bytes alone acknowledge */
    uint32_t no = rd32(d); int k = -1;
    for (int i = 0; i < 16; i++){ if (g_last[i].id == from){ k = i; break; } if (k < 0 && !g_last[i].id) k = i; }
    if (k < 0) k = (int)(from & 15u);
    if (g_last[k].id == from && g_last[k].no == no) return;
    g_last[k].id = from; g_last[k].no = no; g_news++;
    g_out_run = 0; if (++g_in_run >= 2) g_dealing = 0;
}
static void wr32(uint8_t *p, uint32_t v){ p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); p[2] = (uint8_t)(v >> 16); p[3] = (uint8_t)(v >> 24); }

static Msg *enqueue(uint32_t from, uint32_t to, const uint8_t *d, uint32_t n){
    Msg *m = malloc(sizeof *m + n);
    if (!m) return 0;
    m->next = 0; m->from = from; m->to = to; m->n = n; m->names = 0;
    if (n) memcpy(m->d, d, n);
    if (g_tail) g_tail->next = m; else g_head = m;
    g_tail = m;
    return m;
}
static Player *player(uint32_t id){
    for (int i = 0; i < g_npl; i++) if (g_pl[i].id == id) return &g_pl[i];
    return 0;
}
static void player_add(uint32_t id, const char *name){
    Player *p = player(id);
    if (!p){ if (g_npl >= (int)(sizeof g_pl / sizeof g_pl[0])) return; p = &g_pl[g_npl++]; p->id = id; }
    snprintf(p->name, sizeof p->name, "%s", name);
}
/* A player is gone: DPMSG_DESTROYPLAYERORGROUP for ours.  The two names follow the structure; their
 * addresses are written when the message is handed over (Receive knows where the buffer is). */
static void player_gone(uint32_t id){
    Player *p = player(id);
    if (!p) return;
    uint32_t nl = (uint32_t)strlen(p->name) + 1u;
    uint8_t b[0x34 + 2 * (NAME_MAX_ + 1)];
    memset(b, 0, sizeof b);
    wr32(b, DPSYS_DESTROYPLAYERORGROUP); wr32(b + 4, 1u /* DPPLAYERTYPE_PLAYER */); wr32(b + 8, id);
    wr32(b + 0x1c, 0x10u);                                    /* dpnName.dwSize */
    memcpy(b + 0x34, p->name, nl); memcpy(b + 0x34 + nl, p->name, nl);
    Msg *m = enqueue(0, g_me, b, 0x34u + 2u * nl);
    if (m) m->names = (int)nl;
    fprintf(stderr, "[dplay] player %u \"%s\" is gone\n", id, p->name);
    *p = g_pl[--g_npl];
}
static void link_lost(void){
    if (!g_open) return;
    g_open = 0;
    fprintf(stderr, "[dplay] the link to the relay is gone: every other player counts as gone\n");
    for (int i = g_npl - 1; i >= 0; i--) if (g_pl[i].id != g_me) player_gone(g_pl[i].id);
    w2net_close();
}
static void pump(void){
    static uint8_t f[W2NET_MAXFRAME];
    int n;
    while (g_open && (n = w2net_poll(f, sizeof f)) != 0){
        if (n < 0){ link_lost(); break; }
        switch (f[0]){
        case 'R': if (n >= 6){ f[n < (int)sizeof f ? n : n - 1] = 0; player_add(rd32(f + 1), (const char *)f + 5);
                      fprintf(stderr, "[dplay] player %u \"%s\"\n", rd32(f + 1), (const char *)f + 5); } break;
        case 'L': if (n >= 5) player_gone(rd32(f + 1)); break;
        case 'D': if (n >= 9){ enqueue(rd32(f + 1), rd32(f + 5), f + 9, (uint32_t)n - 9u); count_new(rd32(f + 1), f + 9, (uint32_t)n - 9u); g_got++; g_got_bytes += (uint64_t)n - 9u;
                      if (dplog()) fprintf(stderr, "[dplay] <- %u to %u: %d bytes: %s\n", rd32(f + 1), rd32(f + 5), n - 9, hex(f + 9, (uint32_t)n - 9u)); } break;
        case 'H': { uint8_t b[4]; wr32(b, DPSYS_HOST); enqueue(0, g_me, b, 4); fprintf(stderr, "[dplay] this machine is the host now\n"); } break;
        default: fprintf(stderr, "[dplay] a frame of unknown kind 0x%02x (%d bytes)\n", f[0], n);
        }
    }
}
static void dp_close(void){
    if (g_open){ w2net_close(); g_open = 0; fprintf(stderr, "[dplay] closed\n"); }
    while (g_head){ Msg *m = g_head; g_head = m->next; free(m); }
    g_tail = 0; g_npl = 0; g_me = 0;
}

/* ---- IDirectPlayLobby2A */
static const W2Method M_LOBBY[] = {
    {"QueryInterface",3},{"AddRef",1},{"Release",1},{"Connect",4},{"CreateAddress",7},{"EnumAddress",5},{"EnumAddressTypes",5},
    {"EnumLocalApplications",4},{"GetConnectionSettings",4},{"ReceiveLobbyMessage",6},{"RunApplication",6},{"SendLobbyMessage",5},
    {"SetConnectionSettings",4},{"SetLobbyMessageEvent",4},{"CreateCompoundAddress",5} };
static uint32_t lobby_call(CPU *c, int m, const uint32_t *a, int *impl){
    switch (m){
    case 0: if (!a[2]) return DPERR_INVALIDPARAMS_; MR32(a[2]) = a[0]; return DP_OK;
    case 1: return 2;
    case 2: return 0;
    case 3: return DPERR_NOTLOBBIED;                              /* Connect */
    case 4: {                                                     /* CreateAddress(sp, type, data, size, address, &size) */
        uint32_t n = a[4], need = 20u + n + 1u;
        if (!a[6]) return DPERR_INVALIDPARAMS_;
        if (!a[5] || MR32(a[6]) < need){ MR32(a[6]) = need; return DPERR_BUFFERTOOSMALL; }
        if (a[2]) memcpy(g_mem + a[5], g_mem + a[2], 16); else memset(g_mem + a[5], 0, 16);
        MR32(a[5] + 16) = n + 1u;
        if (n) memcpy(g_mem + a[5] + 20, g_mem + a[3], n);
        MR8(a[5] + 20 + n) = 0;
        MR32(a[6]) = need;
        return DP_OK;
    }
    case 6: {                                                     /* EnumAddressTypes(callback, sp, context, flags) */
        static const uint8_t inet[16] = { 0xa0,0x4d,0xa5,0xc4, 0xaf,0xe0, 0xcf,0x11, 0x9c,0x4e,0x00,0xa0,0xc9,0x05,0x42,0x5e };   /* DPAID_INet */
        static uint32_t g;
        if (!g){ g = com_scratch(16); memcpy(g_mem + g, inet, 16); }
        const uint32_t args[3] = { g, a[3], 0 };
        if (a[1]) call_guest(c, a[1], 3, args);
        return DP_OK;
    }
    case 8: return DPERR_NOTLOBBIED;                              /* GetConnectionSettings */
    default: *impl = 0; return E_NOTIMPL_;
    }
}

/* ---- IDirectPlay (what DirectPlayCreate gives: the game only asks it for IDirectPlay3A) */
static const W2Method M_DP1[] = { {"QueryInterface",3},{"AddRef",1},{"Release",1} };
static uint32_t dp1_call(CPU *c, int m, const uint32_t *a, int *impl){
    (void)c; (void)impl;
    if (m == 0){
        if (!a[2]) return DPERR_INVALIDPARAMS_;
        if (!g_dp3) g_dp3 = w2com_new(g_if_dp3, 4u);
        MR32(a[2]) = g_dp3;
        return g_dp3 ? DP_OK : E_NOINTERFACE_;
    }
    return m == 1 ? 2u : 0u;
}

/* ---- IDirectPlay3A */
static const W2Method M_DP3[] = {
    {"QueryInterface",3},{"AddRef",1},{"Release",1},{"AddPlayerToGroup",3},{"Close",1},{"CreateGroup",6},{"CreatePlayer",7},
    {"DeletePlayerFromGroup",3},{"DestroyGroup",2},{"DestroyPlayer",2},{"EnumGroupPlayers",6},{"EnumGroups",5},{"EnumPlayers",5},
    {"EnumSessions",6},{"GetCaps",3},{"GetGroupData",5},{"GetGroupName",4},{"GetMessageCount",3},{"GetPlayerAddress",4},
    {"GetPlayerCaps",4},{"GetPlayerData",5},{"GetPlayerName",4},{"GetSessionDesc",3},{"Initialize",2},{"Open",3},{"Receive",6},
    {"Send",6},{"SetGroupData",5},{"SetGroupName",4},{"SetPlayerData",5},{"SetPlayerName",4},{"SetSessionDesc",3},
    {"AddGroupToGroup",3},{"CreateGroupInGroup",7},{"DeleteGroupFromGroup",3},{"EnumConnections",5},{"EnumGroupsInGroup",6},
    {"GetGroupConnectionSettings",5},{"InitializeConnection",3},{"SecureOpen",5},{"SendChatMessage",5},
    {"SetGroupConnectionSettings",4},{"StartSession",3},{"GetGroupFlags",3},{"GetGroupParent",3},{"GetPlayerAccount",5},
    {"GetPlayerFlags",3} };
static void fill_caps(uint32_t p){
    if (!p) return;
    memset(g_mem + p, 0, 0x28);
    MR32(p) = 0x28; MR32(p + 8) = W2NET_MAXFRAME - 16u; MR32(p + 0x10) = 32; MR32(p + 0x18) = 50;   /* size, largest message, players, latency ms */
    MR32(p + 0x1c) = 1; MR32(p + 0x20) = 9; MR32(p + 0x24) = 5000;                                  /* local players, header, timeout ms */
}
static int wanted(const Msg *m, uint32_t flags, uint32_t from, uint32_t to){
    if ((flags & DPRECEIVE_TOPLAYER) && m->to != to && m->to != 0) return 0;
    if ((flags & DPRECEIVE_FROMPLAYER) && m->from != from) return 0;
    return 1;
}
static uint32_t dp3_call(CPU *c, int m, const uint32_t *a, int *impl){
    switch (m){
    case 0: if (!a[2]) return DPERR_INVALIDPARAMS_; MR32(a[2]) = a[0]; return DP_OK;
    case 1: return 2;
    case 2: dp_close(); return 0;                                 /* Release: the game's only one is its last */
    case 4: dp_close(); return DP_OK;                             /* Close */
    case 6: {                                                     /* CreatePlayer(&id, name, event, data, size, flags) */
        if (!g_open) return DPERR_NOCONNECTION;
        if (g_me) return DPERR_CANTCREATEPLAYER;                  /* one player per machine: the game makes one */
        if (!a[1]) return DPERR_INVALIDPARAMS_;
        const char *nm = a[2] ? gstr(MR32(a[2] + 12)) : "";
        if (!*nm && a[2]) nm = gstr(MR32(a[2] + 8));
        uint8_t f[2 + NAME_MAX_];
        g_me = w2net_id();
        player_add(g_me, nm);
        f[0] = 'P'; snprintf((char *)f + 1, NAME_MAX_ + 1, "%s", nm);
        if (w2net_send(f, 2u + (uint32_t)strlen((char *)f + 1)) < 0){ link_lost(); return DPERR_NOCONNECTION; }
        MR32(a[1]) = g_me;
        fprintf(stderr, "[dplay] CreatePlayer \"%s\" -> %u\n", nm, g_me);
        return DP_OK;
    }
    case 12: {                                                    /* EnumPlayers(instance, callback, context, flags) */
        static uint32_t s;
        if (!s) s = com_scratch(16 + NAME_MAX_ + 1);
        pump();
        Player snap[sizeof g_pl / sizeof g_pl[0]]; int n = g_npl;
        memcpy(snap, g_pl, sizeof snap);
        for (int i = 0; i < n && a[2]; i++){
            MR32(s) = 0x10; MR32(s + 4) = 0; MR32(s + 8) = s + 16; MR32(s + 12) = s + 16;
            memcpy(g_mem + s + 16, snap[i].name, NAME_MAX_ + 1);
            const uint32_t args[5] = { snap[i].id, 1u, s, snap[i].id == g_me ? 8u : 0x10u, a[3] };   /* DPENUMPLAYERS_LOCAL / _REMOTE */
            if (!call_guest(c, a[2], 5, args)) break;
        }
        return DP_OK;
    }
    case 13: {                                                    /* EnumSessions(desc, timeout, callback, context, flags) */
        static uint32_t s;
        if (!s) s = com_scratch(0x50 + 8 + 64);
        if (!a[3]) return DPERR_INVALIDPARAMS_;
        memset(g_mem + s, 0, 0x50 + 8 + 64);
        MR32(s) = 0x50; MR32(s + 4) = 0x44;                       /* DPSESSION_MIGRATEHOST | KEEPALIVE, as the game makes it */
        MR32(s + 8) = 0x57324e45u;                                /* the instance: any GUID but the null one */
        for (unsigned i = 0, h = 2166136261u; i < 12; i++){ for (const char *r = g_room; *r; r++) h = (h ^ (uint8_t)*r) * 16777619u; h += i; MR8(s + 12 + i) = (uint8_t)(h >> 13); }
        if (a[1]) memcpy(g_mem + s + 0x18, g_mem + a[1] + 0x18, 16);
        MR32(s + 0x28) = 8; MR32(s + 0x2c) = 1;
        MR32(s + 0x30) = s + 0x58;                                /* its name: the one looked for (the context) */
        if (a[4]) snprintf((char *)g_mem + s + 0x58, 64, "%s", gstr(a[4]));
        MR32(s + 0x50) = a[2];
        const uint32_t args[4] = { s, s + 0x50, 0, a[4] };
        call_guest(c, a[3], 4, args);
        return DP_OK;
    }
    case 14: fill_caps(a[1]); return DP_OK;                       /* GetCaps */
    case 17: {                                                    /* GetMessageCount(player, &count) */
        uint32_t n = 0;
        pump();
        if (dpon()){                                              /* the game asks once in each of its network ticks */
            static uint32_t ticks, sec; uint32_t host_ms(void), now = host_ms() / 1000u;
            ticks++;
            if (now != sec){ fprintf(stderr, "[dplay] %u network ticks in the game's second %u (frame %ld)\n", ticks, sec, metal_frames()); sec = now; ticks = 0; }
        }
        for (const Msg *q = g_head; q; q = q->next) n += !a[1] || q->to == a[1] || q->to == 0;
        if (a[2]) MR32(a[2]) = n;
        return DP_OK;
    }
    case 19: if (!player(a[1])) return DPERR_INVALIDPLAYER; fill_caps(a[2]); return DP_OK;   /* GetPlayerCaps */
    case 24: {                                                    /* Open(desc, flags): DPOPEN_JOIN 1, DPOPEN_CREATE 2 */
        if (g_open) return DPERR(5);                              /* DPERR_ALREADYINITIALIZED */
        if (w2net_open(g_room[0] ? g_room : "worms2", (a[2] & 2u) != 0) < 0){
            fprintf(stderr, "[dplay] Open: no relay for the room \"%s\"\n", g_room);
            return DPERR_NOCONNECTION;
        }
        g_open = 1; memset(g_last, 0, sizeof g_last); g_dealing = g_out_run = g_in_run = 0;
        fprintf(stderr, "[dplay] Open: %s the room \"%s\" as member %u (session \"%s\")\n", (a[2] & 2u) ? "made" : "joined", g_room, w2net_id(),
                a[1] ? gstr(MR32(a[1] + 0x30)) : "");
        return DP_OK;
    }
    case 25: {                                                    /* Receive(&from, &to, flags, data, &size) */
        if (!a[5]) return DPERR_INVALIDPARAMS_;
        pump();
        uint32_t from = a[1] ? MR32(a[1]) : 0, to = a[2] ? MR32(a[2]) : 0;
        Msg *q = g_head, *prev = 0;
        while (q && !wanted(q, a[3], from, to)){ prev = q; q = q->next; }
        if (!q) return DPERR_NOMESSAGES;
        if (!a[4] || MR32(a[5]) < q->n){ MR32(a[5]) = q->n; return DPERR_BUFFERTOOSMALL; }
        if (q->n) memcpy(g_mem + a[4], q->d, q->n);
        if (q->names){ MR32(a[4] + 0x24) = a[4] + 0x34; MR32(a[4] + 0x28) = a[4] + 0x34 + (uint32_t)q->names; }
        MR32(a[5]) = q->n;
        if (a[1]) MR32(a[1]) = q->from;
        if (a[2]) MR32(a[2]) = q->to ? q->to : g_me;
        if (!(a[3] & DPRECEIVE_PEEK)){
            if (prev) prev->next = q->next; else g_head = q->next;
            if (g_tail == q) g_tail = prev;
            free(q);
        }
        return DP_OK;
    }
    case 26: {                                                    /* Send(from, to, flags, data, size) */
        static uint8_t f[W2NET_MAXFRAME];
        if (!g_open) return DPERR_NOCONNECTION;
        if (!a[4] || a[5] > sizeof f - 5u) return DPERR_INVALIDPARAMS_;
        if (a[1] != g_me) return DPERR_INVALIDPLAYER;
        f[0] = 'D'; wr32(f + 1, a[2]); memcpy(f + 5, g_mem + a[4], a[5]);
        if (dplog()) fprintf(stderr, "[dplay] -> %u: %u bytes: %s\n", a[2], a[5], hex(f + 5, a[5]));
        if (w2net_send(f, 5u + a[5]) < 0){ link_lost(); return DPERR_NOCONNECTION; }
        g_sent++; g_sent_bytes += a[5];
        if (a[5] > 4u){ g_outs++; g_in_run = 0; if (++g_out_run >= 2) g_dealing = 1; }    /* a numbered message: see g_dealing */
        return DP_OK;
    }
    case 38: {                                                    /* InitializeConnection(address, flags): the room's name */
        uint32_t n = a[1] ? MR32(a[1] + 16) : 0;
        g_room[0] = 0;
        if (n && n < 4096u) snprintf(g_room, sizeof g_room, "%s", gstr(a[1] + 20));
        return DP_OK;
    }
    default: *impl = 0; return E_NOTIMPL_;
    }
}

static void dp_register(void){
    if (g_if_lobby) return;
    g_if_lobby = w2com_register("IDirectPlayLobby2A", M_LOBBY, sizeof M_LOBBY / sizeof M_LOBBY[0], lobby_call);
    g_if_dp1   = w2com_register("IDirectPlay", M_DP1, sizeof M_DP1 / sizeof M_DP1[0], dp1_call);
    g_if_dp3   = w2com_register("IDirectPlay3A", M_DP3, sizeof M_DP3 / sizeof M_DP3[0], dp3_call);
}
uint32_t w2_dplay_lobby_create(uint32_t pp){      /* DirectPlayLobbyCreateA(provider, out, outer, data, size) */
    dp_register();
    if (!g_lobby) g_lobby = w2com_new(g_if_lobby, 4u);
    if (!pp || !g_lobby) return DPERR_INVALIDPARAMS_;
    MR32(pp) = g_lobby;
    return DP_OK;
}
uint32_t w2_dplay_create(uint32_t pp){            /* DirectPlayCreate(provider, out, outer) */
    dp_register();
    if (!g_dp1) g_dp1 = w2com_new(g_if_dp1, 4u);
    if (!pp || !g_dp1) return DPERR_INVALIDPARAMS_;
    MR32(pp) = g_dp1;
    return DP_OK;
}
int w2_dplay_open(void){ return g_open; }             /* a network game is on (ddraw.c: the clock in a stall) */
int w2_dplay_role(void){ return !g_open ? 0 : g_dealing ? 2 : 1; }   /* ... 1: another machine deals its ticks out now, 2: this one (ddraw.c: the clock after a stall) */
uint32_t w2_dplay_dealt(void){ return g_outs; }       /* numbered messages sent so far (ddraw.c: the same) */
uint32_t w2_dplay_news(void){ return g_news; }        /* new numbered messages so far (ddraw.c: the same) */
void w2_dplay_report(void){
    if (!g_sent && !g_got) return;
    fprintf(stderr, "=== DirectPlay ===\n  sent %llu messages (%llu bytes), received %llu (%llu bytes)\n",
            (unsigned long long)g_sent, (unsigned long long)g_sent_bytes, (unsigned long long)g_got, (unsigned long long)g_got_bytes);
}
