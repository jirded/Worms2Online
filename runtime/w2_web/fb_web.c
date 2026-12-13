/* Worms 2 in the browser: the screen for the page (web-w2/src/game.ts draws
 * it on a canvas).
 *
 * ddraw.c calls w2_fb_present() whenever the primary surface has a new
 * picture, with its pixels (8 bits and a palette, or 16/24/32 bits).  The
 * frame is converted to RGBA bytes into one of two buffers and the control
 * block, published with nfsu2_register(W2_HOST_KIND_FB), says which one is
 * complete:
 *
 *   u32 magic 'PFB1', version 1, width, height, frame (count), buf[2] (wasm
 *   addresses), cur (index of the latest complete buffer)
 *
 * The page reads `cur` then the pixels; the next frame goes into the other
 * buffer, so a frame being copied is never written at the same time unless
 * the page is a whole frame late. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "host_abi.h"

#define W2_HOST_KIND_FB 8

typedef struct { uint32_t magic, version, w, h, frame, buf[2], cur; } FbCtl;
static FbCtl g_fb = { 0x31424650u /* 'PFB1' */, 1, 0, 0, 0, { 0, 0 }, 0 };
static uint32_t *g_px[2];
static int g_pw, g_ph, g_registered;

void w2_fb_present(const uint8_t *pix, int w, int h, int pitch, int bpp, const uint8_t (*pal)[4]){
    if (w <= 0 || h <= 0) return;
    if (w != g_pw || h != g_ph){
        for (int i = 0; i < 2; i++){ free(g_px[i]); g_px[i] = calloc((size_t)w * h, 4); }
        g_pw = w; g_ph = h;
    }
    if (!g_px[0] || !g_px[1]) return;
    unsigned nxt = __atomic_load_n(&g_fb.cur, __ATOMIC_ACQUIRE) ^ 1u;
    uint32_t *d = g_px[nxt];
    if (bpp == 8){
        uint32_t lut[256];                 /* bytes R, G, B, 255 */
        for (int i = 0; i < 256; i++) lut[i] = 0xff000000u | (uint32_t)pal[i][2] << 16 | (uint32_t)pal[i][1] << 8 | pal[i][0];
        for (int y = 0; y < h; y++){
            const uint8_t *row = pix + (size_t)y * pitch;
            uint32_t *o = d + (size_t)y * w;
            for (int x = 0; x < w; x++) o[x] = lut[row[x]];
        }
    } else if (bpp == 16){
        for (int y = 0; y < h; y++){
            const uint8_t *row = pix + (size_t)y * pitch;
            uint32_t *o = d + (size_t)y * w;
            for (int x = 0; x < w; x++){
                uint32_t v = (uint32_t)row[2 * x] | (uint32_t)row[2 * x + 1] << 8;
                uint32_t r = (v >> 11) * 255u / 31u, g = ((v >> 5) & 63u) * 255u / 63u, b = (v & 31u) * 255u / 31u;
                o[x] = 0xff000000u | b << 16 | g << 8 | r;
            }
        }
    } else {
        int bytes = bpp / 8;
        for (int y = 0; y < h; y++){
            const uint8_t *row = pix + (size_t)y * pitch;
            uint32_t *o = d + (size_t)y * w;
            for (int x = 0; x < w; x++){ const uint8_t *e = row + x * bytes; o[x] = 0xff000000u | (uint32_t)e[0] << 16 | (uint32_t)e[1] << 8 | e[2]; }
        }
    }
    g_fb.buf[0] = (uint32_t)(uintptr_t)g_px[0];
    g_fb.buf[1] = (uint32_t)(uintptr_t)g_px[1];
    __atomic_store_n(&g_fb.w, (uint32_t)w, __ATOMIC_RELAXED);
    __atomic_store_n(&g_fb.h, (uint32_t)h, __ATOMIC_RELAXED);
    __atomic_store_n(&g_fb.cur, nxt, __ATOMIC_RELEASE);
    __atomic_add_fetch(&g_fb.frame, 1u, __ATOMIC_RELEASE);
    if (!g_registered){ g_registered = 1; nfsu2_register(W2_HOST_KIND_FB, &g_fb, sizeof g_fb); }
}
