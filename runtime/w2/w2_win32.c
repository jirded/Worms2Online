/* worms2.exe: Win32 calls the shared runtime does not implement.
 * runtime/win32.c asks here after its own layers (fileio, win32_ext) and
 * before it reports a call as a stub.  Platform independent: native Linux
 * and the browser build.
 *
 * Arguments: the return address has been popped, so argument i is at
 * esp + 4*i (as ARG() in win32.c); win32.c pops the stdcall arguments. */
#include "cpu.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <ctype.h>

static uint32_t A(CPU *c, int i){ return MR32(c->esp + 4u * (uint32_t)i); }

#define W2_HDC  0x00D0DC01u   /* the one device context there is */

/* ---- extra imports: entry points a guest module gets with GetProcAddress
 * from libraries that do not exist here.
 * GameHandlesClose is an export of cnc-ddraw, the DirectDraw replacement W2-Plus installs: wkReSolution.dll only
 * asks whether it is there, and allows zooming on Windows before Vista (what GetVersionExA says here) only with
 * it.  It is never called. */
typedef struct { uint32_t iat; const char *dll; const char *name; int nargs; } ImpEnt;
const ImpEnt *w2_extra_imports(uint32_t *n){
    /* W2FastCpu: not an import of anything, the runtime's own function behind a guest address (w2_fastcpu.c);
     * its place in this list is W2_EXTRA_FASTCPU */
    static const ImpEnt x[] = { { 0, "ddraw.dll", "GameHandlesClose", 0 }, { 0, "w2-runtime", "W2FastCpu", 0 } };
    *n = sizeof x / sizeof x[0];
    return x;
}

/* ---- GetAsyncKeyState / GetKeyState.  Keys come from keyboard.c's state
 * (DIK codes), the buttons from the page's input (runtime/web/input_web.c;
 * natively there is no input). */
int kbd_key_down(unsigned dik);   /* keyboard.c */
__attribute__((weak)) unsigned w2_mouse_buttons(void){ return 0; }   /* bit 0 left, 1 right, 2 middle */
static unsigned vk_dik(unsigned vk){
    static const unsigned char letters[26] = { 0x1E,0x30,0x2E,0x20,0x12,0x21,0x22,0x23,0x17,0x24,0x25,0x26,0x32,
                                               0x31,0x18,0x19,0x10,0x13,0x1F,0x14,0x16,0x2F,0x11,0x2D,0x15,0x2C };
    static const unsigned char digits[10] = { 0x0B,0x02,0x03,0x04,0x05,0x06,0x07,0x08,0x09,0x0A };
    static const unsigned char numpad[10] = { 0x52,0x4F,0x50,0x51,0x4B,0x4C,0x4D,0x47,0x48,0x49 };
    if (vk >= 'A' && vk <= 'Z') return letters[vk - 'A'];
    if (vk >= '0' && vk <= '9') return digits[vk - '0'];
    if (vk >= 0x60 && vk <= 0x69) return numpad[vk - 0x60];
    if (vk >= 0x70 && vk <= 0x79) return 0x3B + (vk - 0x70);   /* F1..F10 */
    switch (vk){
    case 0x08: return 0x0E; case 0x09: return 0x0F; case 0x0D: return 0x1C; case 0x13: return 0xC5; case 0x14: return 0x3A;
    case 0x1B: return 0x01; case 0x20: return 0x39; case 0x21: return 0xC9; case 0x22: return 0xD1; case 0x23: return 0xCF;
    case 0x24: return 0xC7; case 0x25: return 0xCB; case 0x26: return 0xC8; case 0x27: return 0xCD; case 0x28: return 0xD0;
    case 0x2D: return 0xD2; case 0x2E: return 0xD3; case 0x6A: return 0x37; case 0x6B: return 0x4E; case 0x6D: return 0x4A;
    case 0x6E: return 0x53; case 0x6F: return 0xB5; case 0x7A: return 0x57; case 0x7B: return 0x58;
    case 0xA0: return 0x2A; case 0xA1: return 0x36; case 0xA2: return 0x1D; case 0xA3: return 0x9D; case 0xA4: return 0x38; case 0xA5: return 0xB8;
    case 0xBA: return 0x27; case 0xBB: return 0x0D; case 0xBC: return 0x33; case 0xBD: return 0x0C; case 0xBE: return 0x34;
    case 0xBF: return 0x35; case 0xC0: return 0x29; case 0xDB: return 0x1A; case 0xDC: return 0x2B; case 0xDD: return 0x1B; case 0xDE: return 0x28;
    default: return 0;
    }
}
static int vk_down(unsigned vk){
    switch (vk){
    case 0x01: return (w2_mouse_buttons() & 1u) != 0;                      /* VK_LBUTTON */
    case 0x02: return (w2_mouse_buttons() & 2u) != 0;                      /* VK_RBUTTON */
    case 0x04: return (w2_mouse_buttons() & 4u) != 0;                      /* VK_MBUTTON */
    case 0x10: return kbd_key_down(0x2A) || kbd_key_down(0x36);            /* VK_SHIFT */
    case 0x11: return kbd_key_down(0x1D) || kbd_key_down(0x9D);            /* VK_CONTROL */
    case 0x12: return kbd_key_down(0x38) || kbd_key_down(0xB8);            /* VK_MENU */
    case 0x0D: return kbd_key_down(0x1C) || kbd_key_down(0x9C);            /* VK_RETURN, the keypad's too */
    default: { unsigned d = vk_dik(vk); return d ? kbd_key_down(d) : 0; }
    }
}
int w2_key_state(uint32_t vk, int async){
    static uint8_t was[256];
    vk &= 0xffu;
    int down = vk_down(vk);
    /* SHORT results, sign-extended as Windows leaves them in eax: callers test ah or the sign */
    if (!async) return down ? (int)0xffffff80u : 0;         /* GetKeyState: high bit = down */
    int r = down ? (int)0xffff8000u : 0;
    if (down && !was[vk]) r |= 1;                           /* pressed since the last call */
    was[vk] = (uint8_t)down;
    return r;
}

/* win32.c asks this before its chain of names: calls made very often are known
 * by the import's number and done at once.  1: done, *out is the result. */
void win32_cs_enter(CPU *c); void win32_cs_leave(CPU *c);        /* win32_ext.c */
int w2_fast_call(CPU *c, uint32_t idx, const char *dll, const char *name, uint32_t *out){
    enum { NONE = 1, CS_ENTER, CS_LEAVE, NO_FEATURE };           /* 0: not looked at yet */
    static uint8_t kind[4096];
    (void)dll;
    if (idx >= sizeof kind) return 0;
    uint8_t k = kind[idx];
    if (!k){
        k = !strcmp(name, "EnterCriticalSection") ? CS_ENTER : !strcmp(name, "LeaveCriticalSection") ? CS_LEAVE
          : !strcmp(name, "IsProcessorFeaturePresent") ? NO_FEATURE : NONE;
        kind[idx] = k;
    }
    if (k == NONE) return 0;
    /* IsProcessorFeaturePresent: no to everything.  The game (1997) never asks; the C runtime of a W2-Plus
     * module does, and with SSE2 "there" its strrchr and memcpy take paths (pshuflw, palignr, pcmpistri) the
     * lifter has no translation for.  Without it the same functions use plain 386 code. */
    if (k == NO_FEATURE){ *out = 0; return 1; }
    if (k == CS_ENTER) win32_cs_enter(c); else win32_cs_leave(c);
    *out = 1;
    return 1;
}

/* ---- a lift made with CHECKSAVED=1 (tools/lift.py) calls this when a guest function returned with ebx, esi,
 * edi or ebp changed: each function once, with the frame, so the ones that first show up at the moment
 * something breaks stand out from those that do it from the start (pieces of a switch). */
long metal_frames(void);
void saved_changed(CPU *c, uint32_t fn, uint32_t b, uint32_t s, uint32_t d, uint32_t p){
    static uint32_t seen[512]; static int n;
    for (int i = 0; i < n; i++) if (seen[i] == fn) return;
    if (n < 512) seen[n++] = fn;
    fprintf(stderr, "[saved] frame %ld: sub_%08x returned with%s%s%s%s changed (ebx %08x->%08x esi %08x->%08x edi %08x->%08x ebp %08x->%08x), to 0x%08x\n",
            metal_frames(), fn, c->ebx != b ? " ebx" : "", c->esi != s ? " esi" : "", c->edi != d ? " edi" : "", c->ebp != p ? " ebp" : "",
            b, c->ebx, s, c->esi, d, c->edi, p, c->ebp, c->eip);
}

uint32_t w2_directdraw_create(uint32_t ppdd);   /* ddraw.c */
void w2_dd_report(void);
void w2_fastcpu_report(void);
uint32_t w2_dplay_create(uint32_t pp);          /* dplay.c */
uint32_t w2_dplay_lobby_create(uint32_t pp);
void w2_dplay_report(void);
void w2_lang_report(void);
void w2_report(void){ w2_dd_report(); w2_dplay_report(); w2_fastcpu_report(); w2_lang_report(); }

/* ---- GDI on a DirectDraw surface (IDirectDrawSurface::GetDC).  The device
 * context is a number that names the surface; the drawing calls are not
 * written yet (they report themselves once as stubs). */
static uint32_t g_dc_surface;
uint32_t w2_gdi_surface_dc(uint32_t surface_obj){ g_dc_surface = surface_obj; return W2_HDC + 1u; }

/* ---- GetPrivateProfileIntA: `key = number` of `[section]` in an .ini (names without regard to case), or the
 * default.  The file is looked up as the game reads files: the save folder first, then the game folder. */
int fileio_call(CPU *, const char *, uint32_t *);
int fileio_resolve_save(const char *win, char *out, size_t outsz);
uint32_t com_scratch(uint32_t n);
int w2_ini_int(const char *file, const char *sec, const char *key, int def){
    char host[1024], line[512];
    int in = 0, val = def, found = 0;
    FILE *f = fileio_resolve_save(file, host, sizeof host) ? fopen(host, "r") : 0;
    if (f){
        size_t sl = strlen(sec), kl = strlen(key);
        while (!found && fgets(line, sizeof line, f)){
            char *p = line;
            while (*p == ' ' || *p == '\t') p++;
            if (*p == '['){ in = !strncasecmp(p + 1, sec, sl) && p[1 + sl] == ']'; continue; }
            if (!in || strncasecmp(p, key, kl)) continue;
            p += kl;
            while (*p == ' ' || *p == '\t') p++;
            if (*p != '=') continue;
            val = (int)strtol(p + 1, 0, 10); found = 1;
        }
        fclose(f);
    }
    fprintf(stderr, "[ini] %s [%s] %s = %d%s\n", file, sec, key, val, found ? "" : f ? " (not in the file: the default)" : " (no such file: the default)");
    return val;
}

/* ---- SetWindowsHookExA.  wkReSolution.dll hooks the keyboard (WH_KEYBOARD: its zoom keys), the mouse
 * (WH_MOUSE: the wheel, the middle button) and the window procedure (WH_CALLWNDPROC: the window's size, for
 * its resizing, which there is none of here).  The message pump (win32_ext.c, a message taken off the queue)
 * shows each key and mouse message to the hook before the game gets it. */
#define W2_HOOKS 16
static uint32_t g_hookproc[W2_HOOKS];
uint32_t call_guest(CPU *c, uint32_t fn, int nargs, const uint32_t *args);
int w2_msg_hooks(CPU *c, uint32_t m, uint32_t wp, uint32_t lp){
    if ((m == 0x100u || m == 0x101u || m == 0x104u || m == 0x105u) && g_hookproc[2]){        /* WM_(SYS)KEYDOWN/UP */
        const uint32_t a[3] = { 0, wp, lp };                                                 /* HC_ACTION, key, flags */
        return call_guest(c, g_hookproc[2], 3, a) != 0;
    }
    if (m >= 0x200u && m <= 0x20Au && g_hookproc[7]){                                        /* WM_MOUSEMOVE..WM_MOUSEWHEEL */
        static uint32_t s;
        if (!s) s = com_scratch(32);
        /* MOUSEHOOKSTRUCTEX: the point, the window, the hit test (client area), extra, the wheel's turn */
        MR32(s) = lp & 0xffffu; MR32(s + 4) = lp >> 16; MR32(s + 8) = 0; MR32(s + 12) = 1; MR32(s + 16) = 0;
        MR32(s + 20) = m == 0x20Au ? (wp & 0xffff0000u) : 0;
        const uint32_t a[3] = { 0, m, s };
        return call_guest(c, g_hookproc[7], 3, a) != 0;
    }
    return 0;
}

int w2_win32_call(CPU *c, const char *dll, const char *n, uint32_t *out){
    uint32_t r = 0;
    if (!strcmp(n, "GetKeyState")) r = (uint32_t)w2_key_state(A(c, 0), 0);
    else if (!strcmp(n, "DirectDrawCreate")) r = w2_directdraw_create(A(c, 1));   /* (guid, out, outer) */
    /* DPLAYX.dll by number: 1 DirectPlayCreate(provider, out, outer), 4 DirectPlayLobbyCreateA(provider, out, outer, data, size) */
    else if (!strcmp(n, "#1") && dll && !strcasecmp(dll, "DPLAYX.dll")) r = w2_dplay_create(A(c, 1));
    else if (!strcmp(n, "#4") && dll && !strcasecmp(dll, "DPLAYX.dll")) r = w2_dplay_lobby_create(A(c, 1));
    else if (!strcmp(n, "W2FastCpu")){ uint32_t w2_fastcpu_hook(CPU *); r = w2_fastcpu_hook(c); }
    else if (!strcmp(n, "mciSendCommandA")){ uint32_t w2_mci_command(uint32_t, uint32_t, uint32_t, uint32_t); r = w2_mci_command(A(c, 0), A(c, 1), A(c, 2), A(c, 3)); }
    else if (!strcmp(n, "GetWindowDC") || !strcmp(n, "GetDC")) r = W2_HDC;
    else if (!strcmp(n, "ReleaseDC")) r = 1;
    else if (!strcmp(n, "SetWindowsHookExA")){          /* (kind, procedure, module, thread) */
        uint32_t id = A(c, 0);
        if (id < W2_HOOKS){ g_hookproc[id] = A(c, 1); r = 0x00480000u + id; }
        fprintf(stderr, "[hook] SetWindowsHookExA(%u, 0x%08x)%s\n", id, A(c, 1), id == 2 || id == 7 ? "" : " (never called here)");
    }
    else if (!strcmp(n, "UnhookWindowsHookEx")){ uint32_t id = A(c, 0) - 0x00480000u; if (id < W2_HOOKS) g_hookproc[id] = 0; r = 1; }
    else if (!strcmp(n, "CallNextHookEx")) r = 0;
    else if (!strcmp(n, "IsWindow")) r = A(c, 0) != 0;
    else if (!strcmp(n, "FlushInstructionCache")) r = 1;
    /* ---- what the C runtime of a W2-Plus module (Visual Studio 2015+, linked in) asks when it starts */
    else if (!strcmp(n, "GetStartupInfoW")){ uint32_t p = A(c, 0); if (p){ memset(g_mem + p, 0, 68); MR32(p) = 68; } }
    else if (!strcmp(n, "LoadLibraryExW")) r = 0;      /* api-ms-win-*: none here; the runtime falls back to the old calls */
    else if (!strcmp(n, "InitializeSListHead")){ uint32_t p = A(c, 0); if (p){ MR32(p) = 0; MR32(p + 4) = 0; } }
    else if (!strcmp(n, "GetCommandLineW")){
        static uint32_t w;
        if (!w){ w = com_scratch(32); const char *s = "worms2.exe"; for (int i = 0; i <= 10; i++) MR16(w + 2u * (uint32_t)i) = (uint8_t)s[i]; }
        r = w;
    }
    /* ---- files through the wide calls (the module's fopen): the names are ASCII */
    else if (!strcmp(n, "CreateFileW")){
        static uint32_t nm;
        if (!nm) nm = com_scratch(512);
        uint32_t w = A(c, 0), k = 0;
        for (; k < 511 && MR16(w + 2 * k); k++) MR8(nm + k) = (uint8_t)MR16(w + 2 * k);
        MR8(nm + k) = 0;
        MR32(c->esp) = nm;
        if (!fileio_call(c, "CreateFileA", &r)) r = 0xFFFFFFFFu;
        MR32(c->esp) = w;
    }
    else if (!strcmp(n, "SetFilePointerEx")){          /* (file, distance low, high, new position, method) */
        uint32_t hi = A(c, 2), out64 = A(c, 3), method = A(c, 4), pos = 0xFFFFFFFFu;
        MR32(c->esp + 8) = 0; MR32(c->esp + 12) = method;
        fileio_call(c, "SetFilePointer", &pos);
        MR32(c->esp + 8) = hi; MR32(c->esp + 12) = out64;
        if (pos != 0xFFFFFFFFu && out64){ MR32(out64) = pos; MR32(out64 + 4) = 0; }
        r = pos != 0xFFFFFFFFu;
    }
    /* ---- a module's settings: <name>.ini of the game folder, or the page's own in the save folder */
    else if (!strcmp(n, "GetPrivateProfileIntA")){
        int def = (int)A(c, 2);
        r = (uint32_t)w2_ini_int((const char *)(g_mem + A(c, 3)), (const char *)(g_mem + A(c, 0)), (const char *)(g_mem + A(c, 1)), def);
    }
    else if (!strcmp(n, "WritePrivateProfileStringA")){   /* a module fills in what its file lacks: not kept */
        fprintf(stderr, "[ini] %s [%s] %s = %s (not written)\n", (const char *)(g_mem + A(c, 3)), (const char *)(g_mem + A(c, 0)),
                A(c, 1) ? (const char *)(g_mem + A(c, 1)) : "", A(c, 2) ? (const char *)(g_mem + A(c, 2)) : "");
        r = 1;
    }
    else return 0;
    *out = r;
    return 1;
}
