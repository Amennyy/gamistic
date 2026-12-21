# Deployment

PROJECT FRONTLINE is one Node process that serves the client, the WebSocket endpoint and the simulation from a
single port. **It has zero runtime dependencies** — no `npm install` is required to run it.

| Requirement | Value |
| --- | --- |
| Runtime | Node.js ≥ 20 (tested on 22.22.3) |
| Dependencies | none (`three` is vendored, WebSocket server is built in) |
| Port | `PORT` (default 3000), bound to `HOST` (default `0.0.0.0`) |
| Start command | `node server/index.js` (or `npm start`) |
| Health check | `GET /health` → `{"ok":true,"players":0,"bots":0}` |
| Static files | `client/`, `shared/`, `vendor/` |
| WebSocket | same origin, path `/ws` |

There is no build step, no bundler, no transpiler and no CDN. If Node can read the repository, it can serve the
game.

## Why it previously showed "page not found"

The first deployment relied on two npm packages: `ws` (the WebSocket server) and `three` (loaded from
`node_modules` through the `/vendor/` route). A host that starts the process without installing dependencies
crashed on the missing import **before it ever listened on the port**, so the platform's proxy answered with its
own "page not found" instead of the game.

That class of failure is now impossible:

- `server/websocket.js` implements the WebSocket protocol directly (handshake, frames, ping/pong, close,
  payload limits) — no `ws` at runtime.
- `vendor/` contains `three.module.js`, `three.core.js` and the two addons the client uses — no `node_modules`
  at runtime.
- Routing tolerates a proxy path prefix (`/preview/js/main.js` resolves to the real file) and serves the client
  both at `/` and `/client/`.
- The page references assets relatively, so it works at the domain root, under a subpath, or on a static host.

Verified by `test/routing.test.js` and by booting a copy of the repo with `node_modules` deleted.

## Platforms

### Docker (any host)

```bash
docker build -t project-frontline .
docker run -p 3000:3000 -e PORT=3000 project-frontline
```

The image copies only `package.json`, `server/`, `shared/`, `client/` and `vendor/`, and has a `/health`
`HEALTHCHECK`.

### Render / Railway / Fly / Heroku-style

- Build command: anything (there is nothing to build) — e.g. `node --version`.
- Start command: `node server/index.js`.
- Health check path: `/health`.
- `render.yaml` and `Procfile` are included as templates.

### Bare VPS (systemd + Caddy example)

```ini
# /etc/systemd/system/frontline.service
[Unit]
Description=PROJECT FRONTLINE
After=network.target

[Service]
WorkingDirectory=/srv/frontline
ExecStart=/usr/bin/node server/index.js
Environment=PORT=3000 HOST=127.0.0.1
Restart=always
User=frontline

[Install]
WantedBy=multi-user.target
```

```
# Caddyfile - WebSockets are proxied automatically
frontline.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

Nginx needs the upgrade headers explicitly:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_read_timeout 3600s;
}
```

`proxy_read_timeout` matters: the simulation is mostly one-way (20 Hz snapshots), so an idle-looking connection
must not be cut.

## Two deployment shapes

| Shape | Hosts | Playable? | Multiplayer? |
| --- | --- | --- | --- |
| **Node server** (`node server/index.js`) | Docker, Render, Railway, Fly, VPS | yes | **yes** (shared authority, other devices join over `/ws`) |
| **Static build** (`dist/`) | Vercel, Netlify, GitHub Pages, S3 | yes, vs bots | no (each tab is its own authority) |

Pick by requirement: online matches need the Node server; "give me a link that plays today" can be static.

```bash
npm run build:static   # → dist/  (28 files, ~2.4 MB, no bundler, no install)
```

The build copies `client/`, `shared/`, `vendor/`, `server/game.js` and `server/bots.js` and adds `.nojekyll`.
Nothing is transformed — the browser loads the same ESM modules the server does.

### How a static deploy stays playable

`client/js/localnet.js` implements `LocalNet`, a drop-in replacement for the WebSocket client. It constructs the
**same** `Game` class the server uses, feeds it the same `join`/`input`/`fire`/`reload` messages, runs the same
60 Hz loop and delivers the same S2C messages back — through `JSON.parse(JSON.stringify(...))`, so the client
never holds a reference to authoritative state (that aliasing bug once made predicted fire spend server ammo
twice). Bots come from `server/bots.js`, so AI behaviour is identical to a hosted match.

Selection happens at boot in `client/js/main.js`:

1. `GET /health` — only a JSON body with `ok: true` counts as a server (static hosts often answer `200` with an
   SPA fallback page, which must not be mistaken for a live backend).
2. Server found → real WebSocket transport, normal online play.
3. No server (or a socket that fails to open) → `LocalNet`, menu shows `NO SERVER · OFFLINE PRACTICE AVAILABLE`,
   the deploy button reads `DEPLOY OFFLINE (VS AI)`, and in-match HUD shows `OFFLINE PRACTICE · AI OPPONENTS`.

### Vercel

`vercel.json` is committed and does everything:

```json
{
  "framework": null,
  "installCommand": "echo "no dependencies to install"",
  "buildCommand": "node scripts/build-static.mjs",
  "outputDirectory": "dist"
}
```

No environment variables, no output-directory guessing, no `npm install` (there is nothing to install). If the
Vercel project was created earlier with the wrong preset (e.g. "Other" with no build command, or a Next.js
preset), the dashboard settings override the file — set **Framework Preset: Other**, **Build Command**
`node scripts/build-static.mjs`, **Output Directory** `dist`, **Install Command** `echo skip`, then redeploy
with "Clear build cache".

Why Vercel previously answered with its own `404: NOT_FOUND`: the project had nothing built or published (no
build command, no output directory), so the request never reached the game. That is a Vercel-side 404, not the
game's. `/health` on a static deploy returns the SPA fallback or 404, which is exactly why the client requires a
JSON `ok: true` before it trusts a backend.

Vercel's serverless functions cannot host this server either: the match loop is stateful and long-lived, and the
protocol needs a WebSocket upgrade. Keep multiplayer on the Node host.

### GitHub Pages / Netlify / S3

Upload the contents of `dist/` (not the folder itself) to the branch/site root. The build rewrites the import map
from `../vendor/` to `./vendor/`, so everything is document-relative and a subpath such as
`user.github.io/gamistic/` works. `.nojekyll` is included so Underscore-style names are not filtered.
`npm run smoke:offline` proves this: it crawls the built module graph the way a browser resolves it, at `/` and
under a `/gamistic/` prefix, and fails if a single module 404s.

## Verifying a deployment

```bash
node scripts/doctor.mjs                 # checks http://127.0.0.1:3000
node scripts/doctor.mjs https://my.host # checks the live origin
```

It verifies the page, every asset the client imports, MIME types, prefix tolerance, traversal protection, the
health endpoint and a real WebSocket handshake + join — then exits non-zero if the deployment is not playable.

### Checklist when a page does not load

1. `curl -i "$URL/health"` → should be `200 {"ok":true,...}`. If it is not, the process is not running: check the
   platform's logs for a crash (missing runtime, wrong working directory, port already in use).
2. `curl -i "$URL/"` → should be `200 text/html` containing `PROJECT FRONTLINE`.
3. Run `node scripts/doctor.mjs "$URL"` and follow the first failing line.
4. If the platform shows "page not found" while `/health` works, the proxy is routing to the wrong port — set
   `PORT` to the port the platform expects (many set it for you; the server honours it).
5. If the page loads but stays on the menu with `NO SERVER`, you are on a static host (or WebSockets are blocked):
   check the upgrade headers (`101 Switching Protocols` in the browser network tab). Deploy the Node server, or
   accept offline practice vs bots.
6. Vercel answers `404: NOT_FOUND` with a Vercel-styled page → the project has no build output. Check
   **Build Command** `node scripts/build-static.mjs` and **Output Directory** `dist`, then redeploy with a cleared
   cache.
7. `npm run smoke:offline` reproduces a static deployment locally: it serves `dist/` with 404s on `/health` and
   `/ws`, boots the real client, starts the offline match, moves and fires. If that passes, a static host will
   work too.
