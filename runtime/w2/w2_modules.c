/* The W2-Plus modules of the game folder that are lifted into this build (tools/w2_module_lift.sh): loaded
 * before the game's entry point runs, as W2-Plus loads them into the game's process.  A module's DllMain reads
 * its settings (an .ini of the game folder; the page writes its own into the save folder) and patches the
 * game's code and tables in memory.
 *
 * The game's code is lifted ahead of time, so a patch of CODE only takes effect where the lifter was told of
 * it (tools/w2_patches.txt: the instruction reads its constant from memory, or the function has a second
 * version for the patched bytes); a patch of data (a vtable entry) simply works.
 *
 *   W2_MODULES=0     load none (the game as Team17 shipped it, 640x480)
 *   W2_PATCHLOG=1    print what the modules changed in the game's code and constants, run by run (the format
 *                    of dev/memdiff.py, to compare with a dump of the original game) */
#include "cpu.h"
#include "module.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern const ModInfo g_srv_modinfo;

/* the game's sections that nothing writes after it is loaded: .text and .rdata (worms2.exe v1.05) */
#define RO_LO 0x00401000u
#define RO_HI 0x0046f118u

static void patch_log(const uint8_t *before){
    unsigned runs = 0;
    for (uint32_t a = RO_LO; a < RO_HI; ){
        if (g_mem[a] == before[a - RO_LO]){ a++; continue; }
        uint32_t b = a + 1, last = a;
        for (; b < RO_HI && b - last <= 3; b++) if (g_mem[b] != before[b - RO_LO]) last = b;
        b = last + 1;
        fprintf(stderr, "[modules] patch %08x %3u  ", a, b - a);
        for (uint32_t k = a; k < b && k < a + 16; k++) fprintf(stderr, "%02x", before[k - RO_LO]);
        fprintf(stderr, " -> ");
        for (uint32_t k = a; k < b && k < a + 16; k++) fprintf(stderr, "%02x", g_mem[k]);
        fprintf(stderr, "%s\n", b - a > 16 ? ".." : "");
        runs++; a = b;
    }
    fprintf(stderr, "[modules] %u patch runs in 0x%08x..0x%08x\n", runs, RO_LO, RO_HI);
}

/* wkExtendedOptions.dll is not lifted; the one setting of its ExtendedOptions.ini that is three bytes of the
 * game's code is done here as that module does it.  RedBlood = 1: `cmp ecx, 1` at 0x41a8f5 becomes
 * `cmp ecx, ecx; nop` (a live site of the lift, tools/w2_sites.txt), so the particles of a hit worm are always
 * drawn in the colour the game keeps for one case. */
int w2_ini_int(const char *file, const char *sec, const char *key, int def);   /* w2_win32.c */
static void red_blood(void){
    static const uint8_t was[3] = { 0x83, 0xf9, 0x01 }, now[3] = { 0x39, 0xc9, 0x90 };
    if (!w2_ini_int("ExtendedOptions.ini", "Settings", "RedBlood", 0)) return;
    if (memcmp(g_mem + 0x0041a8f5u, was, 3)){ fprintf(stderr, "[modules] RedBlood: the game's code at 0x41a8f5 is not what it was: left alone\n"); return; }
    memcpy(g_mem + 0x0041a8f5u, now, 3);
    fprintf(stderr, "[modules] RedBlood: on\n");
}

/* The list of what is drawn in a frame is four times its original size in the lifted game (tools/w2_sites.txt,
 * the `range ... const` lines: what wkHighMem.dll does).  The game's code BYTES must say the same, because
 * wkReSolution.dll reads the list's layout out of them (its +0x3b60: the displacements of four instructions of
 * the function that draws the list, 0x40f330) to take the list apart when it zooms.  With the original
 * 0x10004/0x10008 there while the lifted code used 0x40004/0x40008, a zoomed picture lost the timer and the
 * team bars (the module looked for the list's length in the middle of its data).  wkHighMem.dll patches the
 * same five places. */
static void big_draw_list(void){
    static const struct { uint32_t at, was, now; } p[] = {
        { 0x0040f337u, 0x00010004u, 0x00040004u }, { 0x0040f349u, 0x00010008u, 0x00040008u },
        { 0x0040f358u, 0x00010004u, 0x00040004u }, { 0x0040f36au, 0x00010008u, 0x00040008u },
        { 0x00440b17u, 0x00011008u, 0x00048008u },
    };
    for (unsigned i = 0; i < sizeof p / sizeof p[0]; i++){
        if (MR32(p[i].at) != p[i].was){ fprintf(stderr, "[modules] the draw list: 0x%08x holds 0x%x, not 0x%x: left alone\n", p[i].at, MR32(p[i].at), p[i].was); continue; }
        MR32(p[i].at) = p[i].now;
    }
}

/* FastCPU = 1: w2_fastcpu.c.  The hook's guest address: the runtime's own import number 1 of w2_win32.c's
 * w2_extra_imports, after the game's and the module's imports (win32.c: 0xF0000000 + index). */
extern const uint32_t g_imp_count, g_srv_imp_count;
static void fast_cpu(void){
    void w2_fastcpu_install(uint32_t hook);
    if (w2_ini_int("ExtendedOptions.ini", "Settings", "FastCPU", 0))
        w2_fastcpu_install(0xF0000000u + g_imp_count + g_srv_imp_count + 1u);
}

void w2_load_modules(CPU *c){
    { void w2_language_load(void); w2_language_load(); }     /* W2_LANG: the game's sentences in another language (w2_lang.c) */
    big_draw_list();
    red_blood();
    fast_cpu();
    const char *e = getenv("W2_MODULES");
    if (e && !strcmp(e, "0")){ fprintf(stderr, "[modules] W2_MODULES=0: none loaded\n"); return; }
    if (!g_srv_modinfo.sha256[0]) return;                    /* none lifted into this build */
    uint8_t *before = 0;
    if (getenv("W2_PATCHLOG") && (before = malloc(RO_HI - RO_LO))) memcpy(before, g_mem + RO_LO, RO_HI - RO_LO);
    uint32_t err = 0, h = module_load(c, g_srv_modinfo.name, &err);
    if (!h) fprintf(stderr, "[modules] %s is not loaded (error %u): the game runs without it\n", g_srv_modinfo.name, err);
    if (before){ patch_log(before); free(before); }
}
