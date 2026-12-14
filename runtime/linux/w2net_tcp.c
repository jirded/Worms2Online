/* The native build's link to the relay (runtime/w2/w2net.h): a TCP connection to web-w2/relay.mjs, each frame
 * with its length (u32, little endian) before it.  W2_RELAY=host:port (default 127.0.0.1:8096).
 * Joining: 'J' u8 host, room -> 'W' u32 this member's number. */
#include "w2net.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>

static int g_fd = -1;
static uint32_t g_id;
static uint8_t g_in[4 * W2NET_MAXFRAME]; static uint32_t g_have;

static int send_all(const uint8_t *p, uint32_t n){
    while (n){
        ssize_t k = send(g_fd, p, n, MSG_NOSIGNAL);
        if (k > 0){ p += k; n -= (uint32_t)k; continue; }
        if (k < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)){
            struct pollfd pf = { g_fd, POLLOUT, 0 };
            if (poll(&pf, 1, 5000) <= 0) return -1;
            continue;
        }
        return -1;
    }
    return 0;
}
int w2net_send(const uint8_t *frame, uint32_t n){
    uint8_t h[4] = { (uint8_t)n, (uint8_t)(n >> 8), (uint8_t)(n >> 16), (uint8_t)(n >> 24) };
    if (g_fd < 0) return -1;
    if (send_all(h, 4) < 0 || send_all(frame, n) < 0){ w2net_close(); return -1; }
    return 0;
}
int w2net_poll(uint8_t *buf, uint32_t max){
    if (g_fd < 0) return -1;
    for (;;){
        if (g_have >= 4){
            uint32_t n = g_in[0] | g_in[1] << 8 | g_in[2] << 16 | (uint32_t)g_in[3] << 24;
            if (!n || n > W2NET_MAXFRAME || n > max){ fprintf(stderr, "[w2net] a frame of %u bytes: closing\n", n); w2net_close(); return -1; }
            if (g_have >= 4 + n){
                memcpy(buf, g_in + 4, n);
                g_have -= 4 + n;
                memmove(g_in, g_in + 4 + n, g_have);
                return (int)n;
            }
        }
        ssize_t k = recv(g_fd, g_in + g_have, sizeof g_in - g_have, 0);
        if (k > 0){ g_have += (uint32_t)k; continue; }
        if (k < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) return 0;
        w2net_close();                                            /* 0: the relay closed it */
        return -1;
    }
}
uint32_t w2net_id(void){ return g_id; }
void w2net_close(void){ if (g_fd >= 0){ close(g_fd); g_fd = -1; } g_have = 0; }

int w2net_open(const char *room, int host){
    char where[128]; uint8_t f[W2NET_MAXFRAME];
    snprintf(where, sizeof where, "%s", getenv("W2_RELAY") ? getenv("W2_RELAY") : "127.0.0.1:8096");
    char *colon = strrchr(where, ':');
    int port = colon ? atoi(colon + 1) : 8096;
    if (colon) *colon = 0;
    struct sockaddr_in sa; memset(&sa, 0, sizeof sa);
    sa.sin_family = AF_INET; sa.sin_port = htons((uint16_t)port);
    if (inet_pton(AF_INET, where, &sa.sin_addr) != 1){ fprintf(stderr, "[w2net] W2_RELAY: \"%s\" is not an IPv4 address\n", where); return -1; }
    w2net_close();
    g_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (g_fd < 0) return -1;
    if (connect(g_fd, (struct sockaddr *)&sa, sizeof sa) < 0){
        fprintf(stderr, "[w2net] no relay at %s:%d (%s)\n", where, port, strerror(errno));
        w2net_close(); return -1;
    }
    int one = 1; setsockopt(g_fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
    fcntl(g_fd, F_SETFL, fcntl(g_fd, F_GETFL, 0) | O_NONBLOCK);
    f[0] = 'J'; f[1] = host ? 1 : 0;
    snprintf((char *)f + 2, 64, "%s", room);
    if (w2net_send(f, 3u + (uint32_t)strlen((char *)f + 2)) < 0) return -1;
    for (int waited = 0; waited < 5000; waited += 20){            /* the relay's 'W' */
        int n = w2net_poll(f, sizeof f);
        if (n < 0) return -1;
        if (n >= 5 && f[0] == 'W'){ g_id = f[1] | f[2] << 8 | f[3] << 16 | (uint32_t)f[4] << 24; return 0; }
        if (n > 0){ fprintf(stderr, "[w2net] the relay answered the join with a frame 0x%02x\n", f[0]); w2net_close(); return -1; }
        struct pollfd pf = { g_fd, POLLIN, 0 };
        poll(&pf, 1, 20);
    }
    fprintf(stderr, "[w2net] the relay did not answer the join\n");
    w2net_close();
    return -1;
}
