/* The link DirectPlay (dplay.c) talks through: frames to and from the relay's room (web-w2/relay.mjs).
 * Natively a TCP connection (runtime/linux/w2net_tcp.c), in the browser the page's WebSocket.
 *
 * A frame is one byte of kind and its payload (numbers little endian, strings end in 0):
 *   to the relay    'P' name          this member's DirectPlay player exists, with this name
 *                   'D' u32 to, data  a game message for the member `to` (0: every other member)
 *   from the relay  'R' u32 id, name  a member's player (the others' when ours is made, each new one after)
 *                   'L' u32 id        that member is gone
 *                   'D' u32 from, u32 to, data
 *                   'H'               this member is the session's host now (the one before is gone)
 * Joining the room and learning this member's number is the link's own business (w2net_open). */
#ifndef W2NET_H
#define W2NET_H
#include <stdint.h>

#define W2NET_MAXFRAME 16384u    /* the game's messages are at most 10000 bytes (its Receive buffer) */

/* Joins the relay's room `room`, as the member who makes the session (host != 0) or one who joins it.
 * 0: done, w2net_id() is this member's number (never 0); -1: no relay. */
int      w2net_open(const char *room, int host);
uint32_t w2net_id(void);
int      w2net_send(const uint8_t *frame, uint32_t n);      /* 0, or -1: the link is gone */
/* One whole frame: its length; 0: none waiting; -1: the link is gone. */
int      w2net_poll(uint8_t *buf, uint32_t max);
void     w2net_close(void);
#endif
