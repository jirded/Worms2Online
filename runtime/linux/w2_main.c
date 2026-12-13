/* Native Linux, headless entry point for the recompiled worms2.exe (Worms 2
 * v1.05, the game proper: the front end is a separate program).  Memory, the
 * PE image, TEB/PEB, file root, dispatch, win32; then the guest's entry point
 * on its own thread.  No window, no GPU: the audio/input stand-ins are
 * runtime/web/null_platform.c, the picture is runtime/w2/ddraw.c's 8-bit
 * surface (W2_DUMP writes frames as PNG).
 *
 *   w2_boot /path/to/worms2.exe
 */
#include "cpu.h"
#include "decls.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <unistd.h>
#include <setjmp.h>
#include <pthread.h>

#define W2_ENTRY 0x0045fd10u

extern jmp_buf g_exit_jmp; extern int g_exit_code, g_exit_armed; extern int g_bt_on;
void dispatch_init(void); void dispatch_report(void);
void win32_init(void); void win32_report(void);
void com_report(void);
void fileio_set_root(const char*);
void fileio_set_write_root(const char*);
void guest_lock(CPU*); void guest_unlock(void);
int mem_load_pe(const char *path);
void win32_set_trace_max(uint32_t);
extern void (*g_report_fn)(void);

/* Native guest layout */
#define TEB_BASE   0x00C00000u
#define PEB_BASE   0x00C10000u
#define STACK_LO   0x7F000000u
#define STACK_HI   0x7FF00000u

static CPU cpu;

static void all_reports(void){
    static int done; if (done) return; done = 1;
    { void w2_report(void); w2_report(); }
    win32_report();
    dispatch_report();
}

/* W2_KEYS="8000:32:1,8700:32:0": keys for a headless run, as milliseconds after the start, the virtual-key
 * code and 1 (down) or 0 (up).  The game takes its keys as window messages. */
void kbd_post(uint32_t m, uint32_t wp, uint32_t lp);
static void *key_script_thread(void *arg){
    const char *p = arg;
    struct timespec t0; clock_gettime(CLOCK_MONOTONIC, &t0);
    while (*p){
        long ms = 0; unsigned vk = 0, down = 0; int used = 0;
        if (sscanf(p, "%ld:%u:%u%n", &ms, &vk, &down, &used) < 3) break;
        for (;;){
            struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
            long now = (t.tv_sec - t0.tv_sec) * 1000L + (t.tv_nsec - t0.tv_nsec) / 1000000L;
            if (now >= ms) break;
            struct timespec ts = { 0, 5000000L }; nanosleep(&ts, 0);
        }
        kbd_post(down ? 0x0100u : 0x0101u, vk, down ? 1u : 0xC0000001u);
        fprintf(stderr, "[keys] %ld ms: key 0x%02x %s\n", ms, vk, down ? "down" : "up");
        p += used; if (*p == ',') p++;
    }
    return 0;
}

static void *guest_main_thread(void *unused){
    (void)unused;
    CPU *const c = &cpu;
    if (setjmp(g_exit_jmp) == 0){
        g_exit_armed = 1;
        guest_lock(&cpu);
        { void w2_load_modules(CPU *); w2_load_modules(&cpu); }
        if (getenv("W2_MODULES_ONLY")){ guest_unlock(); return 0; }   /* W2_PATCHLOG: just the modules' patches */
        PUSH32(0xDEADC0DEu);
        sub_0045fd10(&cpu);
        guest_unlock();
        fprintf(stderr, "\n*** guest entry point returned (eip=0x%08x, eax=0x%08x)\n", cpu.eip, cpu.eax);
    } else {
        fprintf(stderr, "\n*** guest exited with code %d\n", g_exit_code);
        guest_unlock();
    }
    return 0;
}

int main(int argc, char **argv){
    const char *exe = argc > 1 ? argv[1] : "worms2.exe";
    CPU *const c = &cpu; (void)c;

    mem_init();
    if (mem_load_pe(exe)) return 1;
    mem_commit(TEB_BASE, 0x20000);
    mem_commit(STACK_LO, STACK_HI - STACK_LO);
    fileio_set_root(exe);
    { const char *sd = getenv("W2_SAVEDIR"); if (sd && *sd) fileio_set_write_root(sd); }
    dispatch_init(); win32_init();
    if (getenv("BT")) g_bt_on = 1;
    { void com_set_trace(int); com_set_trace(getenv("COMTRACE") ? 1 : 0); }
    g_report_fn = all_reports;
    if (getenv("TRACE_MAX")) win32_set_trace_max((uint32_t)atoi(getenv("TRACE_MAX")));
    else if (getenv("VERBOSE")) win32_set_trace_max(400u);

    /* TEB (fs:) */
    MR32(TEB_BASE+0x00) = 0xFFFFFFFFu;      /* end of the SEH chain */
    MR32(TEB_BASE+0x04) = STACK_HI;         /* StackBase  */
    MR32(TEB_BASE+0x08) = STACK_LO;         /* StackLimit */
    MR32(TEB_BASE+0x18) = TEB_BASE;         /* Self       */
    MR32(TEB_BASE+0x20) = 100;              /* ProcessId  */
    MR32(TEB_BASE+0x24) = 1;                /* ThreadId   */
    MR32(TEB_BASE+0x2C) = TEB_BASE+0x1000;  /* TLS array  */
    MR32(TEB_BASE+0x30) = PEB_BASE;         /* PEB        */
    mem_commit(PEB_BASE, 0x1000);
    MR32(PEB_BASE+0x08) = 0x00400000u;      /* ImageBaseAddress */
    MR32(PEB_BASE+0xA4) = 5; MR32(PEB_BASE+0xA8) = 1;

    { extern CPU *g_cur_cpu; g_cur_cpu = &cpu; }
    memset(&cpu, 0, sizeof cpu);
    cpu.esp = STACK_HI - 0x1000u;
    cpu.top = 0; cpu.fcw = 0x027f;   /* Windows default: PC=53, RC near, masked */
    cpu.fs_base = TEB_BASE;
    cpu.gs_base = TEB_BASE;

    fprintf(stderr, "\n=== worms2.exe: running the entry point 0x%08x ===\n", W2_ENTRY);
    fprintf(stderr, "    TEB=0x%08x  stack=0x%08x..0x%08x  esp=0x%08x\n\n", TEB_BASE, STACK_LO, STACK_HI, cpu.esp);
    {
        pthread_attr_t at; pthread_attr_init(&at);
        pthread_attr_setstacksize(&at, 64u * 1024u * 1024u);
        pthread_t th;
        { const char *ks = getenv("W2_KEYS"); pthread_t kt;
          if (ks && *ks && pthread_create(&kt, 0, key_script_thread, (void *)ks) == 0) pthread_detach(kt); }
        if (pthread_create(&th, &at, guest_main_thread, 0) != 0){
            fprintf(stderr, "could not start the guest main thread\n"); return 1; }
        pthread_join(th, 0);
    }
    all_reports();
    return g_exit_code;
}
