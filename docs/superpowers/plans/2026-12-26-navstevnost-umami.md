# Návštěvnost worms2.online (Umami) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vlastní Umami na stats.jiridedic.eu, které počítá návštěvy worms2.online a události `game-start` / `lobby-join`.

**Architecture:** Umami + Postgres v `~/umami` (Docker, síť `web-proxy`). Caddy vystaví `stats.jiridedic.eu` a na worms2.online přeposílá `/u/*` do Umami, takže stránka hry načítá tracker i posílá data na vlastní origin (CSP/COEP beze změny). Stránka volá `track()` z nového `web-w2/src/track.ts`.

**Tech Stack:** Umami v3 (ghcr.io/umami-software/umami, Postgres-only), postgres:16-alpine, Caddy 2, TypeScript + esbuild, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-26-navstevnost-umami-design.md`

## Global Constraints

- Hlavičky hry v `web-w2/server.mjs` (CSP, COOP/COEP/CORP) se NEMĚNÍ.
- Žádné cookies; žádný port publikovaný na hostitele.
- Výpadek Umami nesmí rozbít hru: `track()` nikdy nevyhazuje, skript má `defer`.
- Tajemství (APP_SECRET, heslo DB, heslo admina) jen v `~/umami/.env` (mode 600), nikdy v repozitáři ani v chatu, dokud je uživatel nechce.
- Před úpravou Caddyfile záloha; reload `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`.
- DNS A záznam `stats.jiridedic.eu → 178.105.97.203` zakládá uživatel.

## Review Focus

- Umami nedostupné (kontejner stojí, `/u/script.js` 502): hra se načte a hraje normálně, v konzoli nanejvýš chyba načtení skriptu — ověřeno v Task 3 krokem s zastaveným umami.
- Blokátor reklam zablokuje skript (`window.umami` neexistuje): `track()` nic neudělá a nevyhodí — test `track without umami`.
- `window.umami.track` sám vyhodí výjimku: `track()` ji spolkne — test `track swallows errors`.
- Cesta `/u/…` nesmí kolidovat s hrou: hra žádnou `/u/` cestu nemá; ověřit `curl -I https://worms2.online/` stále vrací CSP hry.
- IP návštěvníka: Umami za dvěma proxy musí vidět skutečnou IP (pro země) — ověřit v dashboardu, že země není jen DE/server.

---

### Task 1: Umami server na stats.jiridedic.eu

**Files:**
- Create: `~/umami/docker-compose.yml`, `~/umami/.env` (mode 600)
- Modify: `~/infra/caddy/Caddyfile` (záloha `~/infra/caddy/Caddyfile.bak-2026-12-26`)

- [ ] **Step 1:** Ověřit DNS: `getent hosts stats.jiridedic.eu` → `178.105.97.203`. Pokud ne, požádat uživatele o záznam a počkat.
- [ ] **Step 2:** `.env`: `APP_SECRET` a `POSTGRES_PASSWORD` z `openssl rand -hex 32`; `DATABASE_URL=postgresql://umami:<pw>@umami-db:5432/umami`.
- [ ] **Step 3:** compose: služba `umami` (image ghcr.io/umami-software/umami s tagem verze 3.5.1 — ověřit existující tag, `container_name: umami`, `expose: 3000`, sítě `web-proxy` + `umami-internal`, `restart: unless-stopped`, `depends_on` healthy db), služba `umami-db` (postgres:16-alpine, volume `./data:/var/lib/postgresql/data`, jen `umami-internal`, healthcheck `pg_isready`). Hlavička souboru česky jako v ~/worms2/docker-compose.yml.
- [ ] **Step 4:** `docker compose up -d`; `docker logs umami` bez chyb; `docker exec caddy wget -qO- http://umami:3000/api/heartbeat` → `{"ok":true}`.
- [ ] **Step 5:** Caddy: blok `stats.jiridedic.eu { encode zstd gzip; reverse_proxy umami:3000; log → /var/log/caddy/stats-access.log }`. Reload. `curl -s https://stats.jiridedic.eu/api/heartbeat` → ok.
- [ ] **Step 6:** Přihlásit se přes API výchozím admin/umami, změnit heslo na `openssl rand -base64 18` (uložit jako `UMAMI_ADMIN_PASSWORD` do `.env`), přidat web „worms2.online“ s doménou `worms2.online`, website-id uložit do `.env` jako `W2_UMAMI_ID`. Ověřit, že admin/umami už nefunguje (401).

### Task 2: Proxy `/u/*` na worms2.online

**Files:** Modify: `~/infra/caddy/Caddyfile` (blok `worms2.online`)

- [ ] **Step 1:** Do bloku `worms2.online` před `reverse_proxy worms2:8095` vložit `handle_path /u/* { reverse_proxy umami:3000 }` a hru obalit do `handle { … }`. Reload.
- [ ] **Step 2:** Ověřit: `curl -sI https://worms2.online/u/script.js` → 200 `application/javascript`; `curl -sI https://worms2.online/` → stále hlavička `Content-Security-Policy` hry a `Cross-Origin-Embedder-Policy: require-corp`; `curl -sI https://worms2.online/game.wasm` → 200.
- [ ] **Step 3:** Ověřit IP: Umami bere `X-Forwarded-For` od Caddy; pokud v Task 3 vyjde špatná země, nastavit v compose `CLIENT_IP_HEADER=X-Forwarded-For`.

### Task 3: Tracker a události ve stránce

**Files:**
- Create: `web-w2/src/track.ts`, `web-w2/test/track.test.mjs`
- Modify: `web-w2/index.html`, `web-w2/src/main.ts` (`run()`), `web-w2/src/online.ts` (`case 'joined'`)

**Interfaces:**
- Produces: `export function track(name: 'game-start' | 'lobby-join', data?: Record<string, string>): void` — volá `globalThis.umami?.track(name, data)`, výjimky polyká.

- [ ] **Step 1: Failing tests** v `track.test.mjs` (styl jako ostatní, `loadTs('web-w2/src/track.ts')`):
  - `track without umami`: `delete globalThis.umami`; `assert.doesNotThrow(() => T.track('game-start'))`.
  - `track passes name and data`: `globalThis.umami = { track: (n, d) => calls.push([n, d]) }`; `T.track('game-start', { mode: 'online' })`; `assert.deepEqual(calls, [['game-start', { mode: 'online' }]])`.
  - `track swallows errors`: `umami.track` vyhodí; `assert.doesNotThrow(...)`.
- [ ] **Step 2:** `node --test web-w2/test/track.test.mjs` → FAIL (soubor neexistuje).
- [ ] **Step 3:** Implementovat `track.ts` dle Interfaces.
- [ ] **Step 4:** Test → PASS; `node --test web-w2/test/*.test.mjs` → vše PASS.
- [ ] **Step 5:** `main.ts` `run()`: po úspěšném `startGame(...)` zavolat `track('game-start', { mode: network ? 'online' : 'local' })`. `online.ts` `case 'joined'`: `track('lobby-join', { host: isHost() ? 'yes' : 'no' })`.
- [ ] **Step 6:** `index.html` za `main.js`: `<script defer src="/u/script.js" data-website-id="<W2_UMAMI_ID>" data-host-url="https://worms2.online/u" data-domains="worms2.online"></script>` (`data-domains` zabrání počítání lokálního vývoje).
- [ ] **Step 7:** Build a nasazení: `cd ~/Worms2Online && deploy/vps_build.sh ~/worms2-game && docker restart worms2`.
- [ ] **Step 8:** Ověřit v prohlížeči (claude-in-chrome nebo uživatel): návštěva worms2.online se objeví v Umami realtime; spuštění lokální hry → událost `game-start` mode=local; konzole bez CSP chyb.
- [ ] **Step 9:** Výpadek: `docker stop umami`, načíst worms2.online, hra se spustí; `docker start umami`.
- [ ] **Step 10: Commit** (jen pokud uživatel chce): `git add web-w2/src/track.ts web-w2/test/track.test.mjs web-w2/index.html web-w2/src/main.ts web-w2/src/online.ts docs/superpowers` a commit.

### Task 4: Paměť a předání

- [ ] Uložit memory `umami-stats` (kde běží, kde je .env, jak přidat další web) a odkaz v MEMORY.md; doplnit `[[umami-stats]]` do server-infra.
- [ ] Uživateli: URL dashboardu, uživatel `admin`, heslo v `~/umami/.env` (`UMAMI_ADMIN_PASSWORD`).
