/* Faster turns of the computer: W2-Plus's FastCPU (wkExtendedOptions.dll, ExtendedOptions.ini [Settings]
 * FastCPU = 1), done here by hand because that module is not lifted.
 *
 * The computer's player is a task (0x455170 makes it); each frame the task's loop (0x457c10) calls 0x4577f0,
 * which runs the task's next command when its delay has run out.  The module hooks that one call (0x457c2d) with
 * its +0x21c0, and this is that function:
 *   - a delay longer than one frame becomes one frame;
 *   - then, up to 96 times in the same frame: a command 0x6f that is waiting is sent at once (the game's
 *     0x411fb0 with message 0x41e), and while the task is in one of its states 0x7b..0x7d the delay is cleared and
 *     the task is run again.
 * So the computer does in one frame what it spread over its "thinking" pauses.  The module also turns the
 * thinking bubble off: two `push 0x3fb` become `push 0x3fc` (0x455317, 0x455955).
 * (The module keeps a small record per task, flags and a time; nothing reads it, so it is not kept here.)
 *
 * The field offsets and the places are what the module finds by searching the game's code: dev/fastcpu_scan.py
 * does the same search.  The three places are live sites of the lift (tools/w2_sites.txt). */
#include "cpu.h"
#include <stdio.h>

#define T_STATE   0x84u      /* the task's state */
#define T_COMMAND 0x90u      /* its next command */
#define T_DELAY   0x28d8u    /* frames until it acts */
#define FN_STEP   0x004577f0u
#define FN_SEND   0x00411fb0u
#define AT_CALL   0x00457c2du
#define AT_BUBBLE1 0x00455317u
#define AT_BUBBLE2 0x00455955u

uint32_t call_guest(CPU *c, uint32_t fn, int nargs, const uint32_t *args);
uint32_t com_scratch(uint32_t n);

static unsigned long long g_calls, g_cut, g_sent, g_again;

/* in place of 0x4577f0 at 0x457c2d: ecx = the task, no arguments */
uint32_t w2_fastcpu_hook(CPU *c){
    static uint32_t local;
    const uint32_t task = c->ecx;
    g_calls++;
    if (task && (int32_t)MR32(task + T_DELAY) > 1){ MR32(task + T_DELAY) = 1; g_cut++; }
    uint32_t r = call_guest(c, FN_STEP, 0, 0);
    if (!task) return r;
    if (!local) local = com_scratch(4);
    for (int i = 0; i < 0x60; i++){
        if (MR32(task + T_COMMAND) == 0x6fu){
            MR32(task + T_COMMAND) = 0;
            const uint32_t n = MR32(task + 0x78u);
            if (n == 0 || n - 1u > 5u) break;
            MR32(local) = n;
            const uint32_t a[6] = { task, 1u, 0u, 0x41eu, 4u, local };
            if (!call_guest(c, FN_SEND, 6, a)) break;
            MR32(task + T_DELAY) = 0; g_sent++;
        } else {
            const uint32_t s = MR32(task + T_STATE);
            if (s != 0x7bu && s != 0x7cu && s != 0x7du) break;
            MR32(task + T_DELAY) = 0;
            r = call_guest(c, FN_STEP, 0, 0); g_again++;
        }
    }
    return r;
}

/* hook: the guest address that calls w2_fastcpu_hook (an import of the runtime's own, w2_win32.c) */
void w2_fastcpu_install(uint32_t hook){
    const uint32_t next = AT_CALL + 5u;
    if (MR8(AT_CALL) != 0xE8u || next + MR32(AT_CALL + 1u) != FN_STEP || MR32(AT_BUBBLE1 + 1u) != 0x3fbu || MR32(AT_BUBBLE2 + 1u) != 0x3fbu
        || MR8(AT_BUBBLE1) != 0x68u || MR8(AT_BUBBLE2) != 0x68u){
        fprintf(stderr, "[modules] FastCPU: the game's code is not what it was: left alone\n"); return; }
    MR32(AT_CALL + 1u) = hook - next;
    MR32(AT_BUBBLE1 + 1u) = 0x3fcu;
    MR32(AT_BUBBLE2 + 1u) = 0x3fcu;
    fprintf(stderr, "[modules] FastCPU: on\n");
}

void w2_fastcpu_report(void){
    if (g_calls) fprintf(stderr, "  FastCPU: %llu frames of the computer's task; %llu delays cut, %llu commands sent at once, %llu extra steps\n",
                         g_calls, g_cut, g_sent, g_again);
}
