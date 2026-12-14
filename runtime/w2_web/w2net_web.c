/* The browser build's link to the relay (runtime/w2/w2net.h): a block shared with the page (host kind 12),
 * whose net worker (web-w2/src/net-worker.ts) holds the WebSocket.
 *
 * The block, u32 words: 0 magic 'W2NT', 1 version, 2 state, 3 host, 4 id, 5 out head, 6 out tail, 7 in head,
 * 8 in tail, 9 out size, 10 in size, 11 -; then room[64], the out ring (game -> page), the in ring.
 * state: 0 closed, 1 the game asks for the room (the worker connects, joins and writes id), 2 open,
 *        3 the link is gone (written by the worker).
 * A ring holds frames, each with its u32 length before it; head and tail count bytes and never wrap themselves
 * (the place in the ring is the count modulo its size).  The writer moves the head, the reader the tail. */
#include "w2net.h"
#include "host_abi.h"
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#define W2_HOST_KIND_NET 12
#define OUT_SIZE 65536u
#define IN_SIZE  262144u
typedef struct {
    uint32_t magic, version;
    int32_t  state;
    uint32_t host, id, out_head, out_tail, in_head, in_tail, out_size, in_size, pad;
    char     room[64];
    uint8_t  out[OUT_SIZE], in[IN_SIZE];
} NetBlock;
static NetBlock g_nb;
static int g_published;

static uint32_t ld(const uint32_t *p){ return __atomic_load_n(p, __ATOMIC_SEQ_CST); }
static int32_t state(void){ return __atomic_load_n(&g_nb.state, __ATOMIC_SEQ_CST); }
static void set_state(int32_t s){
    __atomic_store_n(&g_nb.state, s, __ATOMIC_SEQ_CST);
    __builtin_wasm_memory_atomic_notify((int *)&g_nb.state, 8u);
}
void guest_wait_begin(void); void guest_wait_end(void);      /* win32_ext.c: other guest threads run meanwhile */

int w2net_open(const char *room, int host){
    if (state() == 1 || state() == 2) return -1;
    g_nb.magic = 0x544e3257u; g_nb.version = 1; g_nb.out_size = OUT_SIZE; g_nb.in_size = IN_SIZE;
    g_nb.host = host ? 1u : 0u; g_nb.id = 0;
    __atomic_store_n(&g_nb.out_head, 0u, __ATOMIC_SEQ_CST); __atomic_store_n(&g_nb.out_tail, 0u, __ATOMIC_SEQ_CST);
    __atomic_store_n(&g_nb.in_head, 0u, __ATOMIC_SEQ_CST);  __atomic_store_n(&g_nb.in_tail, 0u, __ATOMIC_SEQ_CST);
    snprintf(g_nb.room, sizeof g_nb.room, "%s", room);
    set_state(1);
    if (!g_published){ g_published = 1; nfsu2_register(W2_HOST_KIND_NET, &g_nb, sizeof g_nb); }
    guest_wait_begin();
    for (int ms = 0; ms < 15000 && state() == 1; ms += 5) usleep(5000);
    guest_wait_end();
    if (state() == 2) return 0;
    fprintf(stderr, "[w2net] %s\n", state() == 1 ? "the page did not answer (no net worker?)" : "the page could not join the relay's room");
    set_state(0);
    return -1;
}
uint32_t w2net_id(void){ return ld(&g_nb.id); }
void w2net_close(void){ if (state() != 0) set_state(0); }

int w2net_send(const uint8_t *frame, uint32_t n){
    if (state() != 2 || n + 4u > OUT_SIZE) return -1;
    for (int ms = 0; OUT_SIZE - (ld(&g_nb.out_head) - ld(&g_nb.out_tail)) < n + 4u; ms++){   /* the page is behind: wait a little */
        if (ms >= 2000 || state() != 2) return -1;
        usleep(1000);
    }
    uint32_t h = g_nb.out_head;
    const uint8_t len[4] = { (uint8_t)n, (uint8_t)(n >> 8), (uint8_t)(n >> 16), (uint8_t)(n >> 24) };
    for (uint32_t i = 0; i < 4; i++) g_nb.out[(h + i) % OUT_SIZE] = len[i];
    for (uint32_t i = 0; i < n; i++) g_nb.out[(h + 4u + i) % OUT_SIZE] = frame[i];
    __atomic_store_n(&g_nb.out_head, h + 4u + n, __ATOMIC_SEQ_CST);
    __builtin_wasm_memory_atomic_notify((int *)&g_nb.out_head, 8u);
    return 0;
}
int w2net_poll(uint8_t *buf, uint32_t max){
    int32_t s = state();
    if (s != 2 && s != 3) return -1;
    uint32_t t = g_nb.in_tail, have = ld(&g_nb.in_head) - t;
    if (have < 4u) return s == 3 ? -1 : 0;                  /* what came before the link went is still read */
    uint32_t n = 0;
    for (uint32_t i = 0; i < 4; i++) n |= (uint32_t)g_nb.in[(t + i) % IN_SIZE] << (8 * i);
    if (!n || n > max || n + 4u > have){ fprintf(stderr, "[w2net] a frame of %u bytes with %u in the ring: closing\n", n, have); w2net_close(); return -1; }
    for (uint32_t i = 0; i < n; i++) buf[i] = g_nb.in[(t + 4u + i) % IN_SIZE];
    __atomic_store_n(&g_nb.in_tail, t + 4u + n, __ATOMIC_SEQ_CST);
    return (int)n;
}
