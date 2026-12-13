/* Guest COM objects of the Worms 2 runtime (DirectDraw; DirectPlay later).
 *
 * The shared runtime's com.c is Direct3D 9, DirectInput and DirectSound in
 * one file with its own interface table.  This is a second, small table next
 * to it: interface numbers from W2COM_FIRST up, which com_call hands to
 * w2_com_call.  An object is [vtable][extra bytes] in guest memory; a vtable
 * slot holds COM_MAGIC | interface << 16 | method, an address no code lives
 * at, so a call through it comes to the runtime (dispatch.c). */
#ifndef W2COM_H
#define W2COM_H
#include "cpu.h"

#define W2COM_MAGIC 0xE0000000u
#define W2COM_FIRST 0x100u        /* com.c's own interfaces are below */
#define W2COM_MAXARGS 8

typedef struct { const char *name; uint8_t nargs; } W2Method;   /* nargs counts `this` */
/* a[0] is `this`.  Returns the HRESULT; *impl = 0 marks a method not written yet. */
typedef uint32_t (*W2Handler)(CPU *c, int m, const uint32_t *a, int *impl);

int      w2com_register(const char *name, const W2Method *m, unsigned n, W2Handler fn);   /* -> interface number */
uint32_t w2com_new(int iface, uint32_t extra);       /* a guest object, its extra bytes zero; 0 = no memory */
int      w2com_iface(uint32_t obj);                  /* the interface number of one of these objects, or 0 */
uint32_t w2com_alloc(uint32_t n);                    /* zeroed guest memory */
void     w2com_free(uint32_t p);
void     w2com_report(void);
extern int g_w2com_trace;                            /* COMTRACE=1 */

/* com.c */
uint32_t call_guest(CPU *c, uint32_t fn, int nargs, const uint32_t *args);

#define DD_OK                 0u
#define E_NOINTERFACE_        0x80004002u
#define E_NOTIMPL_            0x80004001u
#define DDERR_INVALIDPARAMS   0x80070057u
#define DDERR_UNSUPPORTED     0x80004001u
#define DDERR_GENERIC         0x80004005u
#define DDERR_NOTFOUND        0x887600FFu
#define DDERR_NOCLIPPERATTACHED 0x887600CDu
#define DDERR_NOPALETTEATTACHED 0x8876023Cu
#define DDERR_NOCOLORKEY      0x887600D7u
#endif
