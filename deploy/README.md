# Putting the site on a server

One small VPS serves everything: the page, the game module, the game's data, the lobby and the relay of network
matches. Caddy in front does HTTPS; the Node server (`web-w2/server.mjs --public`) listens on the machine only.

The game is Team17's and is not part of this repository: neither the game folder nor anything made from it
(`gen/`, `out/`, the module). The server serves the game folder it is given.

HTTPS is not optional: the game shares memory between its threads, and a browser allows that only on a secure
page. Caddy gets the certificate by itself once the name points at the server.

The way described first: **the repository is cloned on the server, the game is copied to the server, and the
server builds the rest itself** (`deploy/vps_build.sh`). Two other ways, where another machine builds, are at the
end.

## What is needed

- a VPS with Ubuntu 24.04, 2 vCPU / 4 GB and about 6 GB of free disk (the game twice while it is being set up,
  the build's tools, the build), reached as root by an SSH key;
- a domain whose `A` (and `AAAA`) record points at it;
- the game: **GOG's Worms 2 v1.05 with the W2-Plus patch** (the build checks the two files it reads and refuses
  another version: the translation is made for those very bytes);
- an address rights holders can write to, shown on the page (`W2_CONTACT`). Set the mailbox up before the site's
  address is given to anyone, and check that mail arrives.

## Once, on the server

```sh
# the firewall: SSH and the web, nothing else (also in the provider's own firewall, if it has one)
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443 && ufw enable

# Node 22, Caddy, and what the build needs
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl rsync git python3-venv
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
apt-get update && apt-get install -y caddy

# the service's user, the folder, the repository, and the site's two lines
useradd --system --home /srv/worms2 --shell /usr/sbin/nologin worms2
mkdir -p /srv/worms2 && cd /srv/worms2
git clone <the repository's address> app
printf 'W2_SITE=worms.example\nW2_CONTACT=legal@worms.example\n' > /srv/worms2/env     # your own name and address
```

## The game, from the machine that has it

On that machine (any Linux; the folder is the game's install, with `worms2.exe` in it):

```sh
rsync -a --info=progress2 "/path/to/Worms 2/" root@<server>:/srv/worms2/game-src/
```

The whole install can be sent as it is: the site will not serve it. The build makes a clean copy of it in
`/srv/worms2/game` (only what the game and the page read: its pictures, sounds, voices, terrain themes, the
ready-made terrains, the schemes, the music, W2-Plus's language files, the movies as GOG's `.mp4` files; none of
the install's other programs and none of its owner's own files: the last match's `game.dat`, saves, teams), and
that copy is what the site serves. The page offers the movies only when the copy has them; to add them to a
copy made before, put the install's `*.mp4` into `/srv/worms2/game`.

The original front end's own scheme, "Default", is no file of an install: `frontend.exe` carries it. The copy
gets it as `Options/Default.opt` and `Weapons/Default.wep`, read out of the front end when the copy is made. To
add it to a copy made before (which has no `frontend.exe`), give the front end from anywhere:
`node web-w2/fescheme.mjs /path/to/frontend.exe /srv/worms2/game`.

## Building, on the server

```sh
cd /srv/worms2/app
deploy/vps_build.sh /srv/worms2/game-src
```

It checks the game, gets the build's tools (two Python packages; wasi-sdk 34, a 190 MB download, once),
translates the game to C, compiles the module (some minutes the first time), builds the page and makes the
clean copy. When it has finished once, `/srv/worms2/game-src` can go (`rm -rf /srv/worms2/game-src`): the clean
copy holds the two files a later build reads, so from then on it is `deploy/vps_build.sh /srv/worms2/game`.

## The service and Caddy, the first time

```sh
cp /srv/worms2/app/deploy/worms2-web.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now worms2-web
cp /srv/worms2/app/deploy/Caddyfile /etc/caddy/Caddyfile
nano /etc/caddy/Caddyfile            # the site's name in place of worms.example
systemctl reload caddy
```

## Each update

```sh
cd /srv/worms2/app && git pull
deploy/vps_build.sh /srv/worms2/game     # (or game-src, while it is still there); only what changed is rebuilt
systemctl restart worms2-web
```

Update when nobody plays. A restart ends the rooms and the matches being played: the players' pages say that the
connection was lost. And from this version on the page and the game module go together: the page's input refuses a
module of another version. A page loaded before the update must be loaded again before its next game. Pages from this
version on say so themselves ("This page and the game are of different versions: load the page again."); an
older one starts the game, which then takes no key and no click.

A player whose page shows no sign of life for 20 seconds (a phone freezes a page that is put away) is dropped from
the match, and the others play on. The relay in the server decides that, so a change of it (`web-w2/relay.mjs`)
works only after the server is restarted. Pages older than this rule never send a sign of life, and the relay leaves
them alone: it never drops them for their silence.

## Rooms announced on a Discord server (if the site has one)

A room without a password that still waits for players a quarter of a minute after it was made is announced in a
Discord channel, with its name, who made it and the link to join; when the room is gone, so is the message
(`web-w2/announce.mjs`). At most one room a minute, and one of an address in ten minutes.

In Discord: the channel's settings, Integrations, Webhooks, New Webhook, Copy Webhook URL. That address is a
secret (whoever has it can post to the channel): it goes into the service's environment and nowhere else.

```sh
echo 'W2_DISCORD_WEBHOOK=https://discord.com/api/webhooks/...' >> /srv/worms2/env
chmod 600 /srv/worms2/env
systemctl restart worms2-web
```

The server's log then says `rooms that wait for players are announced on Discord`.

## Checking it

- `https://<the site>/` shows the choice of a local or an online game; the browser's console has no errors;
- `https://<the site>/server.json` says `{"log":false,"contact":"...","alive":true}`;
- a local game starts and plays;
- two people on two machines: one makes a room, the other joins from the list, both say Ready, the round plays
  on both;
- after `reboot` the site is back by itself;
- a mail to the contact address arrives.

On the server: `systemctl status worms2-web`, `journalctl -u worms2-web -f` (rooms made and left, rounds started,
clients dropped for too many connections), `journalctl -u caddy`.

## What the public server does differently from the local one

`--public`: the pages' log lines are not taken (`POST /log` is refused; a player's log stays in their browser);
one address holds at most 12 WebSockets and the server 800; the relay makes only the rooms the lobby's pages name;
a member that sends more than 200 frames a second is dropped; the module is sent compressed (6.9 MB as 1.25 MB) and,
like the page's files, answered with "the same" to a browser that has it; dot files of the game folder and the
page's source maps are not served. `--site` answers only for that name. `--behind-proxy` takes the client's
address from Caddy.

Not there: accounts, moderation of room names and chat, a limit of requests a second for plain downloads (Caddy
has none built in; a provider's or Cloudflare's protection can stand in front), statistics.

## Other ways: another machine builds

The server then needs neither the repository nor the build's tools, only Node and Caddy.

**From the machine that builds** (the repository with its build tools and the game beside it as
`../games/worms2`), plain bash, rsync and ssh:

```sh
tools/w2_web_build.sh && node web-w2/build.mjs                 # the module and the page
node --test web-w2/test/*.test.mjs                             # the page's tests
deploy/game_copy.sh                                            # the clean copy of the game, beside the repository
deploy/release.sh root@<server> --game     # the first time, and when the game's copy changed (about 800 MB)
deploy/release.sh root@<server>            # every other time: the server's files, the page, the module
```

**With a release folder**, when the machine that builds is not the one that reaches the server:
`deploy/release.sh /some/folder --game` makes a folder that holds everything, laid out as on the server, with the
script in it. Carried to any Linux (no repository, no build tools, no game install there),
`/some/folder/deploy/release.sh root@<server> [--game]` sends it.

Either way the service file and the Caddyfile are then in `/srv/worms2/deploy/` on the server.

## Trying it on one's own machine first

A release folder is also the server's layout, so it can be run where it is:

```sh
deploy/game_copy.sh
deploy/release.sh /tmp/w2rel --game
node /tmp/w2rel/app/web-w2/server.mjs --data /tmp/w2rel/game --port 8097 --public --site localhost --contact you@example.org
```

then `http://localhost:8097/` (a local address counts as secure without HTTPS).
