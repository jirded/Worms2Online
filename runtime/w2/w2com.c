/* Guest COM objects of the Worms 2 runtime: the interface table and the
 * dispatcher (see w2com.h). */
#include "w2com.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

uint32_t com_scratch(uint32_t n);                        /* com.c: zeroed guest memory */
int      gheap_bump(void);                               /* heap.c */
void     gheap_free_c(CPU *c, int heap, uint32_t p);
extern int g_gh_gbuf;

typedef struct { const char *name; const W2Method *m; unsigned n; W2Handler fn; uint32_t vtab;
                 uint64_t calls, missing; uint64_t *per; } W2Iface;
#define MAXIF 16
static W2Iface g_if[MAXIF];
static unsigned g_nif;
int g_w2com_trace = -1;

int w2com_register(const char *name, const W2Method *m, unsigned n, W2Handler fn){
    if (g_nif >= MAXIF){ fprintf(stderr, "[w2com] too many interfaces\n"); abort(); }
    g_if[g_nif] = (W2Iface){ name, m, n, fn, 0, 0, 0, calloc(n, sizeof(uint64_t)) };
    return (int)(W2COM_FIRST + g_nif++);
}

uint32_t w2com_alloc(uint32_t n){ return com_scratch(n ? n : 4u); }
void w2com_free(uint32_t p){ if (p && !gheap_bump()) gheap_free_c(0, g_gh_gbuf, p); }

uint32_t w2com_new(int iface, uint32_t extra){
    unsigned k = (unsigned)iface - W2COM_FIRST;
    if (k >= g_nif) return 0;
    W2Iface *I = &g_if[k];
    if (!I->vtab){
        I->vtab = w2com_alloc(I->n * 4u);
        if (!I->vtab) return 0;
        for (unsigned i = 0; i < I->n; i++) MR32(I->vtab + 4u * i) = W2COM_MAGIC | ((uint32_t)iface << 16) | i;
    }
    uint32_t obj = w2com_alloc(4u + extra);
    if (obj) MR32(obj) = I->vtab;
    return obj;
}

int w2com_iface(uint32_t obj){
    if (!obj || !mem_is_committed(obj) || !mem_is_committed(obj + 3u)) return 0;
    uint32_t vt = MR32(obj);
    for (unsigned k = 0; k < g_nif; k++) if (g_if[k].vtab && g_if[k].vtab == vt) return (int)(W2COM_FIRST + k);
    return 0;
}

/* com.c's com_call hands every interface number from W2COM_FIRST up to this */
int w2_com_call(CPU *c, uint32_t magic){
    unsigned k = ((magic >> 16) & 0x1FFFu) - W2COM_FIRST, m = magic & 0xFFFFu;
    if (g_w2com_trace < 0) g_w2com_trace = getenv("COMTRACE") != 0;
    POP32(c->eip);
    if (k >= g_nif || m >= g_if[k].n){
        fprintf(stderr, "  [w2com] invalid interface/method %u:%u (returns to 0x%08x)\n", k, m, c->eip);
        c->eax = E_NOTIMPL_; return 1;
    }
    W2Iface *I = &g_if[k];
    const W2Method *M = &I->m[m];
    uint32_t a[W2COM_MAXARGS];
    for (int i = 0; i < W2COM_MAXARGS; i++) a[i] = i < M->nargs ? MR32(c->esp + 4u * (uint32_t)i) : 0u;
    int impl = 1;
    uint32_t ret_to = c->eip;
    uint32_t r = I->fn(c, (int)m, a, &impl);
    I->calls++; I->per[m]++;
    if (!impl){
        if (!I->missing++ || g_w2com_trace)
            fprintf(stderr, "  [w2com] %s::%s is not implemented (called from 0x%08x)\n", I->name, M->name, ret_to);
    }
    if (g_w2com_trace)
        fprintf(stderr, "  [COM] %s::%-22s (%08x %08x %08x %08x %08x) -> 0x%08x%s\n", I->name, M->name,
                a[0], a[1], a[2], a[3], a[4], r, impl ? "" : " [MISSING]");
    c->eax = r;
    c->esp += 4u * (uint32_t)M->nargs;
    return 1;
}

void w2com_report(void){
    for (unsigned k = 0; k < g_nif; k++){
        W2Iface *I = &g_if[k];
        if (!I->calls) continue;
        fprintf(stderr, "  %-22s %llu calls:", I->name, (unsigned long long)I->calls);
        for (unsigned m = 0; m < I->n; m++) if (I->per[m]) fprintf(stderr, " %s=%llu", I->m[m].name, (unsigned long long)I->per[m]);
        fprintf(stderr, "\n");
    }
}
