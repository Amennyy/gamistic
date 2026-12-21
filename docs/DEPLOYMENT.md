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

### Static hosting (GitHub Pages, Netlify, S3…)

A static host can serve the client, and the menu will load, but **multiplayer cannot work**: the game needs the
authoritative server for movement validation, damage and scoring, and `ws://` has no backend to talk to. The menu
will report `OFFLINE` and deploying will fail with a clear message. Use a Node host for anything playable.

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
5. If the page loads but stays on the menu with `OFFLINE`, WebSockets are being blocked or not proxied: check the
   upgrade headers (`101 Switching Protocols` in the browser network tab).
