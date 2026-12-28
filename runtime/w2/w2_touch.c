/* The game's view, for the page's touch controls (web/src/input/index.ts view()): once a frame six things about
 * the game that a page cannot see in the picture.
 *
 * Worms 2 reads the mouse as travel.  Its WM_MOUSEMOVE handler (0x42b851) adds the position's distance from the
 * screen's middle to [0x47948c], [0x479490]; 0x4342c0 hands that travel out each tick and 0x434310 clears it.
 * So there is no cursor to put somewhere, and a finger's position has to be worked out from the game's own
 * numbers: how far the cursor it draws now is from the finger is the travel to send.  Those numbers are in the
 * game's globals, G = [0x004799ac] (the struct that holds game.dat at +0x90e8):
 *   G+0x220           1 while the game's menu (Escape) is open
 *   G+0x8ed4, 0x8ed8  the view's width and height: the part of the world shown, in world pixels
 *   G+0x8ee0, 0x8ee4  the weapon panel's cursor, from the panel's top left corner
 *   G+0x8f08, 0x8f0c  the point aimed at (a teleport, an air strike), world pixels, 16.16; 0,0: nothing is aimed
 *   G+0x901c, 0x9020  the camera's centre, world pixels, 16.16
 * and the aiming cursor in the view is the point's distance from the centre, plus half the view.  Right after a
 * weapon that aims is picked the point is still 0,0, until the mouse has travelled once.
 *
 * The view is not the picture: W2-Plus's zoom makes it smaller or larger (1160x603 in a picture of 1280x666 after
 * a turn of the wheel).  The aiming cursor is in the view's pixels, and so is the travel that moves it: a page maps
 * a place in the picture to them by the view's width over the picture's.  The game's panels and its other furniture
 * on the screen are not zoomed (W2-Plus's SeparateUI): the weapon panel's cursor, and the travel that moves it, are
 * in the picture's own pixels.
 *
 * W2_VIEWLOG=1 prints the view when it has changed (at most ten times a second) and once a second besides:
 * "[view] <frame> menu m view WxH panel x y aiming a aim x y". */
#include "cpu.h"
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

#define G_GLOBALS  0x004799acu
#define G_MENU     0x220u
#define G_VIEW_W   0x8ed4u
#define G_VIEW_H   0x8ed8u
#define G_PANEL_X  0x8ee0u
#define G_PANEL_Y  0x8ee4u
#define G_AIM_X    0x8f08u
#define G_AIM_Y    0x8f0cu
#define G_CENTRE_X 0x901cu
#define G_CENTRE_Y 0x9020u          /* the last of them */
#define VIEW_MIN   16               /* only a sanity bound, for globals not filled in yet: the zoom sets the size */
#define VIEW_MAX   8192

long metal_frames(void);
/* runtime/web/input_web.c: the words IM_VIEW_FRAME .. IM_VIEW_AIM_Y; natively there is no page */
__attribute__((weak)) void input_publish_view(const int32_t v[9]){ (void)v; }

/* whether the game's globals are there: they are made on its heap, so not from the start */
static int globals_ok(uint32_t g){
    return g && (uint64_t)g + G_CENTRE_Y + 4u <= GSZ && mem_is_committed(g) && mem_is_committed(g + G_CENTRE_Y);
}
/* a 16.16 world point in the view; in 64 bits, as two points' distance may not fit 32 */
static int32_t in_view(uint32_t world, uint32_t centre, int32_t size){
    const int64_t d = (int64_t)(int32_t)world - (int32_t)centre;
    return (int32_t)((d + 0x8000) >> 16) + size / 2;
}

static double now_s(void){
    struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec + (double)t.tv_nsec * 1e-9;
}
static void view_log(const int32_t v[9]){
    static int on = -1;
    static int32_t shown[9];
    static double last;
    if (on < 0){ const char *e = getenv("W2_VIEWLOG"); on = e && *e && *e != '0'; }
    if (!on) return;
    const double t = now_s(), wait = memcmp(v + 1, shown + 1, 8 * sizeof *v) ? 0.1 : 1.0;   /* v[0] is the frame */
    if (t - last < wait) return;
    memcpy(shown, v, sizeof shown); last = t;
    fprintf(stderr, "[view] %d menu %d view %dx%d panel %d %d aiming %d aim %d %d\n",
            v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8]);
}

/* once a frame (ddraw.c present) */
void w2_touch_frame(void){
    int32_t v[9] = { (int32_t)metal_frames() };         /* frame, menu, w, h, panel x, y, aiming, aim x, y */
    const uint32_t g = MR32(G_GLOBALS);
    if (globals_ok(g)){
        const int32_t w = (int32_t)MR32(g + G_VIEW_W), h = (int32_t)MR32(g + G_VIEW_H);
        if (w >= VIEW_MIN && w <= VIEW_MAX && h >= VIEW_MIN && h <= VIEW_MAX){
            const uint32_t ax = MR32(g + G_AIM_X), ay = MR32(g + G_AIM_Y);
            v[1] = MR32(g + G_MENU) == 1u;
            v[2] = w; v[3] = h;
            v[4] = (int32_t)MR32(g + G_PANEL_X); v[5] = (int32_t)MR32(g + G_PANEL_Y);
            if (ax || ay){
                v[6] = 1;
                v[7] = in_view(ax, MR32(g + G_CENTRE_X), w); v[8] = in_view(ay, MR32(g + G_CENTRE_Y), h);
            }
        }
    }
    input_publish_view(v);
    view_log(v);
}
