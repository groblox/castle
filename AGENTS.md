# Aberwen Castle & Las Aguzaderas

Procedural ink-and-watercolour 3D cutaway of Castillo de las Aguzaderas (c. 1410, default) and fictional Aberwen Castle (c. 1290, `?castle=aberwen`).
**Visibility:** Public (`groblox/castle`) — **never commit personal paths, LAN IPs, Tailscale hostnames, emails, tokens, `.env`, or local-only files.**

## Stack & Key Layout
- Three.js (`0.180.0`), Vite 7, plain ES modules (all geometry, textures, and audio are procedural), `playwright-core`.
- `src/main.js`, `src/app.js`, `src/site.js`, `src/sites.js`, `src/world.js` — loop, picking, tour, site switcher (`?castle=`, `?room=`, `?stats`).
- `src/geom/` (`builder.js` clipped convex solids, `shapes.js`, `props.js`, `nature.js`, `kinds.js`).
- `src/castle/` (Aberwen) & `src/aguzaderas/` (Las Aguzaderas) — layout, geometry, rooms, cast, mechs, shader hooks, notes/sources.
- `src/render/` (`material.js`, `shadow.js`, `blobs.js`, `post.js`, `fx.js`, `pipeline.js`, `paper.js`), `src/people/`, `src/mech/`, `src/data/`, `src/ui/`, `src/audio.js`.
- `scripts/` — `check.mjs`, `sources.mjs`, `makemusic.mjs`. Docs: `README.md`, `HANDOFF.md`, `SOURCES*.md`, `docs/research/aguzaderas.md`.

## Commands
- `npm run dev` — Vite dev server (`http://localhost:5173`; env `CASTLE_ALLOWED_HOSTS`).
- `npm run build` / `npm run preview` — static build in `dist/` (`base: './'`) / preview.
- `npm run sources` — regenerate `SOURCES.md` & `SOURCES-AGUZADERAS.md` (CI fails if stale!).
- `npm run check` — build + headless Chromium/SwiftShader render check (PNGs to `.shots/`). Flags: `-- --gpu`, `-- --all --gpu`, `-- --query "?castle=aberwen" --shots kitchen,hall`, `-- --no-build --out DIR`.
- CI (`.github/workflows/check.yml`, Node `24`): `npm ci`, `npm run build`, `npm run sources` diff check, smoke checks for both castles.

## Important Rules & Gotchas
- **Public repo hygiene:** Never commit personal paths, LAN IPs, Tailscale hostnames, `.shots/`, or `.playwright-mcp/`.
- **Regenerate sources:** Always run `npm run sources` after editing notes or citations.
- **Direct3D shaders:** Avoid derivatives (`fwidth`, `dFdx`, un-leveled `texture()`) in `material.js`'s kind chain; verify with `npm run check -- --gpu` when possible.
- **Geometry & IDs:** `GeoBuilder.solid()` needs convex solids (`addGeometry`/`lump` are unclipped). Define glossary keys before `lab()`. Keep `GROUP_COUNT = 32` and `G.people = 18`.
- **Debug hooks:** `window.__castle` and `window.__labels`.
