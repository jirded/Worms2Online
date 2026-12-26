# Návštěvnost worms2.online přes Umami — krátký návrh

## Proč
Jiří chce vidět, kolik lidí na worms2.online chodí a kolik z nich se opravdu dostane ke hraní (hlavně online).

## Cíle
- Vlastní Umami na `https://stats.jiridedic.eu` (přihlašuje se jen Jiří), použitelné později i pro další weby.
- worms2.online: zobrazení stránek, unikátní návštěvníci, země, zdroje, prohlížeče, jazyk stránky.
- Události: `game-start` (hra spuštěna, s vlastností `mode`: local/online), `lobby-join` (připojení do místnosti online lobby).

## Mimo rozsah
- Import historie z access logu Caddy (statistiky začnou dnem nasazení).
- Napojení ostatních webů (jen připravené, jeden řádek později).
- Měření uvnitř herního serveru (lobby/relay).

## Anti-cíle
- Žádné cookies ani cookie lišta, žádná osobní data (Umami ukládá jen anonymizované, denně rotované ID).
- Nesmí rozbít hru: nezměnit izolaci stránky (COOP/COEP kvůli SharedArrayBuffer) ani zmírnit CSP vůči cizím doménám.
- Výpadek Umami nesmí ovlivnit načtení ani běh hry.

## Omezení
- Stránka hry posílá `Content-Security-Policy` s `script-src 'self'` a `connect-src 'self'` a `Cross-Origin-Embedder-Policy: require-corp` (web-w2/server.mjs). Skript z `stats.jiridedic.eu` by se nenačetl.
- Služby běží jako Docker kontejnery v síti `web-proxy` za sdíleným Caddy (~/infra/caddy/Caddyfile), porty se nepublikují.

## Přístupy
1. **Umami skript přes vlastní doménu hry (vybráno, rozhodnutí Claude).** Caddy na worms2.online přeposílá cestu `/u/*` do kontejneru Umami; stránka načte `/u/script.js` a posílá na `/u/api/send`. Vše je „self“, CSP ani COEP se nemění, a jako bonus to blokátory reklam méně často zablokují.
2. Rozvolnit CSP a přidat CORP hlavičky pro stats.jiridedic.eu. Zasahuje do bezpečnostních hlaviček hry a je křehčí.
3. Počítat jen z access logu Caddy (GoAccess). Bez událostí ze hry, nevidí, kdo hraje.

Jiří schválil Umami na stats.jiridedic.eu s událostmi; volba 1 je způsob, jak ho do stránky dostat.

## Jak (rozhodnuto)
- `~/umami/docker-compose.yml`: `umami` + vlastní `postgres` (oddělené od climbers-db), síť `web-proxy` (umami) + interní síť pro DB; tajemství v `~/umami/.env`.
- Caddy: blok `stats.jiridedic.eu` → `umami:3000`; v bloku `worms2.online` `handle_path /u/*` → `umami:3000` před proxy na hru.
- `web-w2/index.html`: `<script defer src="/u/script.js" data-website-id="…" data-host-url="https://worms2.online/u">`.
- `web-w2/src`: malá funkce `track(name, data)`, která volá `window.umami?.track` a nikdy nevyhodí chybu; volání v `run()` (main.ts) a při vstupu do místnosti (online.ts).
- Výchozí heslo admina Umami se hned změní, nové se uloží do `~/umami/.env` (jen pro Jiřího).
- Jiří musí založit DNS A záznam `stats.jiridedic.eu` → 178.105.97.203.

## Na stavebníkovi
- Přesná verze image Umami, názvy kontejnerů, místo volání `lobby-join` v online.ts.
