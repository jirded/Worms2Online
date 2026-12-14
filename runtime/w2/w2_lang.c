/* The game's sentences in another language: what W2-Plus's wkDLang.dll does with a language file of the game
 * folder, done here by hand because that module is not lifted (it draws with Windows' own fonts).
 *
 *   W2_LANG=<code>   use the game folder's <code>.dw2lang (cs.dw2lang: Czech).  Not set, or no such file: the
 *                    game speaks as it was made (English).
 *
 * A language file (worked out from the file; dev/dw2lang.py prints one):
 *   "DW2Lang"  u32 version (1)  u32 code page (1250)  u32 n, char name[n] ("Czech")  u32 records
 *   a record:  u32 number  u32 places  { u32 address, u32 (0 in every file seen) } x places  u32 n, char text[n]
 * An address is a place in the game's DATA that holds a pointer to an English sentence (the weapons' names, what
 * the game says when a worm dies, the Escape menu ...): the pointer is made to point at the file's sentence.  No
 * code is touched, so the lifted game needs nothing for it.
 *
 * The file's sentences are in its own code page, one byte a letter.  The game's letters are pictures of the game
 * folder's Gfx.dir: a folder W2-Plus set up for a language has that code page's letters in them (seen: a Czech
 * folder draws all of code page 1250's Czech letters, in names too), so nothing is done about letters here.
 * The page writes names in the same code page (web-w2/src/gamedat.ts setNameCodePage). */
#include "cpu.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int      fileio_resolve_save(const char *win, char *out, size_t outsz);
uint32_t com_scratch(uint32_t n);

/* the game's initialised data (worms2.exe v1.05): where a pointer to a sentence, and the sentence, can be */
#define DATA_LO 0x00470000u
#define DATA_HI 0x00499c80u
#define FILE_MAX (1u << 20)

static unsigned g_records, g_places, g_skipped, g_codepage;
static char g_name[32];

static uint32_t rd32(const uint8_t *d){ return (uint32_t)d[0] | (uint32_t)d[1] << 8 | (uint32_t)d[2] << 16 | (uint32_t)d[3] << 24; }

/* the code page of the language in use, 0 when the game speaks English */
unsigned w2_lang_codepage(void){ return g_codepage; }

void w2_language_load(void){
    const char *code = getenv("W2_LANG");
    if (!code || !*code || !strcmp(code, "en")) return;
    for (const char *p = code; *p; p++)
        if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') || (*p >= '0' && *p <= '9') || *p == '-' || *p == '_') || p - code >= 16){
            fprintf(stderr, "[lang] W2_LANG is not a language's code: the game speaks English\n"); return; }
    char file[40], host[1024];
    snprintf(file, sizeof file, "%s.dw2lang", code);
    FILE *f = fileio_resolve_save(file, host, sizeof host) ? fopen(host, "rb") : 0;
    if (!f){ fprintf(stderr, "[lang] the game folder has no %s: the game speaks English\n", file); return; }
    uint8_t *d = malloc(FILE_MAX);
    const size_t len = d ? fread(d, 1, FILE_MAX, f) : 0;
    fclose(f);
    if (!d) return;
    if (len < 23 || len >= FILE_MAX || memcmp(d, "DW2Lang", 7) || rd32(d + 7) != 1u){
        fprintf(stderr, "[lang] %s is not a language file this build reads (version 1): the game speaks English\n", file); free(d); return; }
    size_t o = 15;
    uint32_t n = rd32(d + o); o += 4;
    if (n > 256 || o + n + 4 > len){ fprintf(stderr, "[lang] %s: its head is cut short\n", file); free(d); return; }
    snprintf(g_name, sizeof g_name, "%.*s", (int)(n < sizeof g_name - 1 ? n : sizeof g_name - 1), (const char *)d + o); o += n;
    const uint32_t records = rd32(d + o); o += 4;
    /* all the sentences go into one piece of guest memory: never more than the file */
    const uint32_t pool = com_scratch((uint32_t)len);
    if (!pool){ fprintf(stderr, "[lang] no memory for %s\n", file); free(d); return; }
    uint32_t at = pool;
    for (uint32_t r = 0; r < records; r++){
        if (o + 8 > len) goto cut;
        const uint32_t places = rd32(d + o + 4); o += 8;
        if (places > 64 || o + 8u * places + 4 > len) goto cut;
        const size_t where = o; o += 8u * places;
        n = rd32(d + o); o += 4;
        if (n > len - o) goto cut;
        memcpy(g_mem + at, d + o, n); g_mem[at + n] = 0;
        int used = 0;
        for (uint32_t k = 0; k < places; k++){
            const uint32_t a = rd32(d + where + 8u * k), kind = rd32(d + where + 8u * k + 4);
            /* only what is understood: a pointer in the game's data to a sentence in the game's data */
            if (kind != 0 || a < DATA_LO || a > DATA_HI - 4u || (a & 3u) || MR32(a) < DATA_LO || MR32(a) >= DATA_HI){ g_skipped++; continue; }
            MR32(a) = at; g_places++; used = 1;
        }
        if (used){ at += n + 1u; g_records++; }
        o += n;
    }
    g_codepage = rd32(d + 11);
    fprintf(stderr, "[lang] %s (%s, code page %u): %u sentences at %u places%s\n", file, g_name, g_codepage, g_records, g_places,
            g_skipped ? "; some places were not understood and are left in English" : "");
    free(d);
    return;
cut:
    fprintf(stderr, "[lang] %s is cut short after %u sentences\n", file, g_records);
    g_codepage = rd32(d + 11);
    free(d);
}

void w2_lang_report(void){
    if (g_codepage) fprintf(stderr, "  language: %s, %u sentences at %u places (%u places not understood)\n", g_name, g_records, g_places, g_skipped);
}
