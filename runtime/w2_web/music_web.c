/* Worms 2 in the browser: the CD player's block for the page (runtime/w2/mci.c
 * has its layout; web-w2/src/music.ts plays the tracks). */
#include <stdint.h>
#include "host_abi.h"

#define W2_HOST_KIND_MUSIC 11

void w2_music_publish(void *ctl, unsigned size){ nfsu2_register(W2_HOST_KIND_MUSIC, ctl, size); }
