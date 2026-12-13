# Handoff: castle cutaways (Las Aguzaderas and Aberwen)

This is the state of the project and what you need to know to carry it on. Read it alongside `README.md`, which describes the experience; this file is about the code.

## Status

- **Branches:** all work is on `main` and on `claude/compassionate-brahmagupta-u7beyj` (the same commit). Earlier work was on `claude/compassionate-turing-u8pv6k`, which is still the repository's **default branch** on GitHub; switch the default to `main` in the repository settings. No pull request has been opened.
- **Two castles.** The app opens on the **Castillo de las Aguzaderas** (El Coronil, Seville, c. 1410), a real castle modelled from research. The switch at the top of the room list, or `?castle=aberwen`, shows **Aberwen** (fictional, c. 1290). See *Two castles*.
- **Build:** `npm run build` passes, and both castles load, draw every room and work every mechanism with **no console errors** on Direct3D (Chrome on Windows, RTX 4070 Ti) and under SwiftShader. `npm run check` now runs on Windows as well as Linux; see *Running and verifying* for what it needs.
- **Scene size:**
  - Aberwen: about 174k static triangles in one mesh (drawn twice: a depth pre-pass, then the full shader), plus figures, animals, mechanisms, birds and banners, plus particle systems. That makes about 340 draw calls in the overview, down from 1,470 before the performance pass.
  - Las Aguzaderas: about 68k static triangles and 35 draw calls.
  - Under SwiftShader a frame can take over 30 s, so `check.mjs` allows 180 s per screenshot.
- **Performance has now been measured on a real GPU** (Chrome on Windows, Direct3D 11, RTX 4070 Ti, 1440 × 900): 60 fps in every view of both castles; Aberwen's overview costs about 3.7 ms of CPU a frame and under 2 ms of GPU. Before the November pass the page drew **nothing at all** on Direct3D: the surface shader took 14 s to compile and then failed (see *Direct3D*). Press **F** (or open with `?stats`) for a readout (see *Performance*).
- **Content:**
  - Aberwen: 18 rooms the camera can fly to, 7 working mechanisms, and 129 animated people and animals (birds not counted). 36 sources and 73 statements marked as conjecture, all listed in `SOURCES.md`.
  - Las Aguzaderas: 9 places to fly to, 1 working mechanism (the signal turret), 7 people and 7 animals (a horse, a dog and five cattle). 15 sources and 26 statements marked as conjecture, listed in `SOURCES-AGUZADERAS.md`; the research behind them is in `docs/research/aguzaderas.md`.

### History

| Commit | What it did |
|---|---|
| `39dc51e` … `c0f0a54` | Milestones 1–6: shell and cut, ink-and-wash look, service rooms, people, mechanisms, notes and sources |
| `4ebcbd4` | Rounder figures, a stocked larder, 360° orbit, the watch on the walls |
| `de6c684` | Weathering shader, landscape, ward and wall dressing, furnished interiors, more people and animals, banners, birds |
| `4ccadd6` | Darker default light, firelight, candles, lanterns, glow halos, Dusk ↔ Day slider |
| `f7d8100` | Sources for the newer notes; notes reworded where the evidence was weaker |
| `1431c5a` | README with screenshots in `docs/images/` |
| `b41cded` | Crowd avoidance, new walk cycle and pose blending; parapets stop at turrets; the two northern towers cut open (king's lodging, garrison and armoury); stable; home farm and butts; ~70 more people and animals; alarm bell and portcullises; archery; click to greet and follow |
| `ef18d8a` | Performance: figures merged to one mesh each, depth pre-pass for the static mesh, a uniform buffer for lights and fades, banners rippled on the GPU, shader trims, **F** for a frame-rate readout |
| `d1310dc` | Two castles: the app takes a site from `?castle=`; Aberwen's particulars gathered into `src/castle/site.js` |
| `b5fe203` | The Castillo de las Aguzaderas (c. 1410), built from research in `src/aguzaderas/` |
| `4d07f1d` | Las Aguzaderas opens first; the switch leads to Aberwen (`?castle=aberwen`) |
| (not committed; the folder is not a git repository at present) | October: music and a first sound bed (`audio.js`, `scripts/makemusic.mjs`), touch controls and the small-screen layout, the near-camera dissolve |
| (not committed) | November: the Direct3D fix and one shader program for everything, noise from a texture, cast shadows, contact shadows, clouds, richer surfaces, culled lights, figures worked out less often when small or out of view, the sound engine rewritten, the tour, sound controls, loading and error screens, recovery from a lost context |

## Running and verifying

```sh
npm install
npm run dev                             # Vite dev server
npm run check                           # build + headless render + screenshots; exits 1 on any console error
npm run check -- --all --gpu            # the full sweep: both castles, every room, every mechanism control
npm run check -- --shots keep,gate      # room ids from src/aguzaderas/rooms.js (Las Aguzaderas opens first)
npm run check -- --query "?castle=aberwen" --shots kitchen,hall   # Aberwen; room ids from src/castle/rooms.js
npm run check -- --no-build --out DIR   # reuse dist/; screenshots go to DIR (default .shots/, gitignored)
npm run check -- --gpu                  # draw with the machine's own graphics, not SwiftShader (on Windows: Direct3D)
npm run check -- --chrome PATH          # use the Chromium at PATH
npm run sources                         # regenerate SOURCES.md and SOURCES-AGUZADERAS.md; run it after editing notes or sources
```

### `scripts/check.mjs` details

- **Browser:** it looks for Playwright's own Chromium (`npx playwright-core install chromium`, once), then for an installed Chrome or Edge, and prints which it used. `playwright-core` is pinned (1.66): a browser much newer than it can drop the connection part way ("Target page, context or browser has been closed"), and an old one can hang while unpacking its Chromium on a newer Node (1.56 did on Node 26). Bring it up to date if either happens.
- **`--gpu`** matters on Windows: SwiftShader accepted the shader that Direct3D could not compile, so a check under SwiftShader alone did not catch a page that drew nothing (see *Direct3D*). Playwright's default headless browser draws only in software, so `--gpu` asks for the whole Chromium, and fails if the renderer still turns out to be SwiftShader. The scene line prints the renderer in use, the number of programs and the load times, and the check fails if the context was lost.
- **`--all`**, for each castle in `SITES` (`src/site.js`): the overview; every room in the site's `ROOMS`; then every mechanism, through its panel. It presses each control the panel shows (and again when its label changes, as "Open…"/"Close…" does), holds the hold buttons for 35 simulated seconds and lets go, and after each press runs the simulation on for 10. A greyed-out control is waited for, then reached by using others again; if it never comes free the sweep fails. New rooms and mechanisms are picked up without touching the script. It does not drive the gestures on the model itself (clicking a part, dragging a crank). It does not take `--shots`, `--query`, `--eval` or `--probe`.
- **Errors** are fatal at the step where they appear: the message names the castle, and the room, or the mechanism and control (an error thrown inside a mechanism's `act`, `update`, `status` or `controls` also carries its id, even if another mechanism was being worked at the time). A `FAILED-….png` of the page is saved beside the other screenshots.

- **Shots:**
  - `--shots` takes room ids, `overview`, or `js:<code>` (JavaScript run in the page before the screenshot).
  - If any shot contains commas, separate the shots with `@@` instead of commas.
  - `js:` shots are saved as `js<index>.png`.
- **`--query "<search>"`** is added to the page address, e.g. `--query "?castle=aberwen"` (or `"?castle=aberwen&stats"`).
- **`--eval "<expr>"`** runs once after load and prints its value. For example, `Object.keys(window.__castle.world.cast.actors).length`.
- **`--probe`** prints the hover label for a grid of screen points.
- **Debug hooks:** `window.__castle` is the `App` instance. Useful methods:
  - `overview({instant})` and `focusRoom(id, {instant})`;
  - `settle()` to finish the current flight and fade;
  - `simulate(seconds)` to advance the animation without rendering;
  - `controls.jumpTo({target, dist, az, el})` with angles in radians, and `pipeline.pickSync(x, y)`.

  `window.__labels` is the label table.
- **Free camera for a screenshot:** call `__castle.overview({instant:true})` first, then `controls.jumpTo`.
  - The camera sits at `target + dist·(cos el·sin az, sin el, cos el·cos az)`, so **az = 0 looks north from the south** and az = 90° puts the camera on the east.
  - `jumpTo` does not keep the camera out of walls, so a careless position renders the inside of a tower.

### CI

`.github/workflows/check.yml` runs on pull requests and pushes to `main`: `npm ci`, `npm run build`, `npm run sources` (fails if that changes the tree), Playwright's Chromium, then the default check once for each castle, in SwiftShader. `.shots/` is uploaded as the `screenshots` artifact whether it passed or not. A third castle needs its own smoke step in the workflow (`--all` finds it by itself). Running the workflow by hand with **all** ticked does the full sweep instead, at 800 × 500; GitHub offers that only once the workflow file is on the repository's default branch.

## Two castles (sites)

The app shows one castle per page load. `src/site.js` reads `?castle=` (Las Aguzaderas, the first in `SITES`, when none is given; `?castle=aberwen` for Aberwen) and lists the castles for the switch at the top of the room list (`ui/siteswitch.js`), which reloads the page. `?room=<id>` opens a room once the shaders are compiled; `focusRoom`, `overview` and `follow` keep it up to date with `history.replaceState` (`site.js` again), and switching castle drops it. `src/sites.js` exports `site`, the descriptor of the castle on show. Everything castle-specific is reached through it:

- `G`, `ROOMS`, `ROOM_BY_ID`, `roomGroups` (the headings in the room list);
- `overview` (camera) and `day` (the default daylight);
- `buildStatic(b)`, `setupEffects(fx)`, `buildCast(scene)`, `createMechanisms(app)`;
- `plan` (the minimap: bounds, clickable rooms, walls, the cut line, a turned north arrow);
- `glossary`, `notes`, `sources`, and `greet` (who salutes, curtseys or waves).

Two more pieces are chosen by `SITE_ID` directly, because modules read them at load: the glossary used by `lab()` (`data/labels.js`) and the shader functions that know the plan (`SITE_GLSL` in `material.js`). Each site supplies `roofed`, `groundAt`, `sectionSide`, `topsoil` and `soot` in its `shader.js`.

Aberwen's descriptor is `src/castle/site.js`; its modules are unchanged otherwise. Las Aguzaderas lives in `src/aguzaderas/`: `layout.js` (every dimension, with where it comes from), `build.js` (all its geometry), `rooms.js`, `terrain.js`, `effects.js`, `cast.js`, `mechs.js` (the signal turret), `plan.js`, `shader.js`, `glossary.js`, `notes.js`, `sources.js`. The research behind it is `docs/research/aguzaderas.md`.

**Adding a castle:** copy the shape of `src/aguzaderas/`, add it to `SITES` in `site.js` and to `sites.js`, add its glossary to `data/labels.js` and its GLSL to `material.js`, and give `scripts/sources.mjs` a `generate()` call for it. Fade groups share `GROUP_COUNT` (32), and `G.people` should stay 18 because `mech/base.js` uses it for mechanism parts.

## Architecture

```
src/
  main.js, app.js      App: renderer, loop, hover/click picking, room focus and fades, daylight slider, the tour;
                       main.js shows a message if WebGL 2 cannot be had
  audio.js             all sound, synthesised (see Sound); music/ holds the three scores (scripts/makemusic.mjs writes them)
  site.js, sites.js    which castle is on show (see Two castles)
  world.js             builds a site's static geometry into ONE mesh, then its effects and its cast
  geom/
    builder.js         GeoBuilder: convex solids clipped to cut planes, with real section caps
    shapes.js          wall (with openings), crenellations, stairs, beam, obox, decals
    props.js           lathe, cask, tub, sack, tables, benches, shelves, lump (unclipped sphere)
    nature.js          seeded rng, blob (convex hull), boulder, bush, gorse, tuft, fern, tree, mound
    kinds.js           surface kinds K.*, what each shows when cut (CAP_OF), palette P
  castle/              Aberwen
    site.js            its site descriptor; plan.js (minimap), shader.js (plan-aware shader functions)
    layout.js          all key dimensions (metres)
    rooms.js           fade groups G, ROOMS (fly-to targets, camera framing and limits)
    spots.js           shared anchor points (fires, spit, cauldron, doors...)
    shell.js           rock, curtains, gatehouse, ranges, roofs (OUTER_TURRETS: the outer curtain's turrets)
    towers.js          the two northern corner towers, cut open on z = TOWER_CUT, with all eight rooms; KING / GARRISON anchor points
    stable.js          lean-to stable in the north outer ward (STABLE)
    farm.js            byre, paddock, pigsty, goose pond, dovecote and butts beyond the ditch (FARM_AT, FARM_CLEAR)
    furnish.js         service rooms in detail (the original pass)
    interiors.js       hall, chamber, gatehouse, cellar, plus extras in the service rooms; lantern/cresset helpers
    wards.js           outer and inner ward dressing, weeds, spouts, shutters, wall-walk items
    landscape.js       outcrops, gorse, bracken, trees, ditch pools, track, sheepfold
    terrain.js         groundY(x, z): ground height matching the terrain solids
    ambient.js         fires, smoke, steam, light slots and glow halos
  render/
    material.js        THE surface shader (colour + normal/fade + label MRT), shared uniforms, the noise texture
    shadow.js          the sun's shadow map: one depth pass over the static mesh, drawn when the page opens
    blobs.js           a soft patch of shade under each person and beast (one instanced mesh)
    post.js            ink edges, wash, granulation, paper, sky and clouds, vignette
    fx.js              particle systems: smoke, steam, flame, spark, glow (additive)
    pipeline.js        MRT target, post pass, async/sync picking; compiles every program before the first frame
    paper.js           procedural paper texture
  people/
    figure.js          articulated human figure, specs, named poses, pose blending, head turns (lookAt)
    actor.js           routine runner: walk paths with acceleration, braking, turning on the spot and rounded corners;
                       timed poses, facing, floor height; pause() for greetings; setSteps() for the alarm
    cast.js            household in the service rooms, the watch, cat, rats, cart; runs the crowd and collects alarm routines
    household.js       king's household, garrison, gate guards, drill, children, grooms, farm folk and beasts, archers
    crowd.js           keeping walkers apart: sidesteps (Actor.off), slowing (Actor.hold), glances at passers-by
    life.js            ward workers, hens, hounds, sheep, shepherd, pedlar, birds, banners
    animals.js         Cat, Rat, Horse
    creatures.js       Hen, Hound, Sheep, Bird, Beast (cow, ox, pig, goat), Goose
    banners.js         cloth banners, rippled in the vertex shader (BANNER in material.js)
    propsCarried.js    hand-held props attached to figure slots
    parts.js           helpers for small animated meshes; rig() merges a figure's parts into one mesh
    lod.js             how often each figure is worked out: every frame, every second, or every fourth (see Performance)
  mech/                Mechanism base + windlass, spit, oven, hoist, tap, alarm (bell + portcullises), butts (archery); index.js registers them;
                       tour.js is how the tour works them (per-mechanism stop length and pacing, through controls() and act())
  data/activities.js   the live "Now: …" line for a followed person, from the pose of their current step
  data/                glossary (hover terms), labels (ids), notes (panel text), sources
  ui/                  controls (orbit/pan/zoom/fly), panel, room list, minimap, castle switch, style.css
  aguzaderas/          Las Aguzaderas, the castle shown first (see Two castles)
```

### Core ideas

- **Real sections.** Every static solid goes through `GeoBuilder.solid()`, which clips it against `state.planes` (the main cut is `z ≤ 0`) and emits cap faces of the solid's cut kind.
  - Solids must be **convex**; build anything concave from several pieces.
  - Faces lying in the cut plane are welded at `build()` so no hairline cracks open between them.
  - `addGeometry` and `lump` are **not clipped**. Use them only for things that do not cross `z = 0`.
- **One static mesh.** Everything static is in a single BufferGeometry with per-vertex `acol` (colour) and `info` = (surface kind, label id, fade group).
- **Fade groups** (`G` in each castle's `rooms.js`) let a room fade the rest of the castle and hide occluders. `GROUP_COUNT` is 32 for both castles. Aberwen uses ids 0–28; its west and east inner curtains have their own groups (`curtainW`, `curtainE`) so the tower views can hide them. Las Aguzaderas uses 0–13 and 18 (people).
- **Labels** are 16-bit ids written to a picking target. `lab(key, room, mech)` registers a label and **throws if `key` is not in `GLOSSARY`**, so add the glossary entry first. A label with a room flies there on click; one with a mech operates it.
- **Surface kinds** choose the pattern in `material.js`: coursed masonry, rubble masonry (`K.RUBBLE`, Las Aguzaderas' mampostería), slates, boards, flags, cobbles, wattle, painted false-ashlar, log ends, foliage, straw, fur and so on. `post.js` `isCut()` lists the kinds that get the heavy section outline.
- **Shadows.** `shadow.js` draws the static mesh once from the sun into a 4096² depth map (2048² on touch devices) fitted round the rooms, and `sunlit()` in the surface shader asks it whether each sunlit point is shaded. The removed half of the castle casts nothing, so the sun falls in through the cut. Figures are not in the map (it is drawn once); `blobs.js` puts a soft patch under each instead. Shadows weaken as `uDay` falls. If the plan grows beyond the rooms' boxes, the map's fit follows the `ROOMS` list.
- **Lighting** comes from shared uniforms in `material.js` (the light and fade arrays live in a uniform buffer, `Tables`; see *Performance*):
  - `uDay` is 0 for dusk and 1 for bright day. Each castle sets its default (`site.day`): 0.25 for Aberwen's grey autumn morning, 0.6 for Las Aguzaderas' spring morning.
  - `uFirePos`/`uFireCol` hold **32 light slots** (`MAX_FIRES`). Each frame `uploadTables()` sends only the lights that are lit and within `LIGHT_REACH` (21.7 m) of the view frustum, packed to the front, with the count in `uTableInfo.x`; a light's falloff is windowed to reach exactly zero at that distance.
  - `uGlowAmt` scales the additive halos.

  `Effects.update()` flickers the lights and switches dusk-only systems (the gate cressets) on as `uDay` falls.
- **People and animals.** Each is an entity with `root` and `pose(name, t, params)`, run by an `Actor` through a looping list of steps:
  - `{ go: [[x, z], ...], pose }` walks a path;
  - `{ pose, dur, face, params, on }` holds a pose, with `on(actor)` run once at the start;
  - `opts.floor` fixes the walking height, or `opts.floorFn(x, z)` computes it (`groundY` outdoors).

## How to…

These recipes are written for Aberwen (`src/castle/`, `src/data/`, `src/people/`, `src/mech/`). For Las Aguzaderas the same steps apply to its own files: `glossary.js`, `build.js`, `cast.js`, `effects.js`, `mechs.js`, `rooms.js`, `notes.js` and `sources.js` in `src/aguzaderas/`.

**Add a static object.**
1. Add a glossary key in `src/data/glossary.js`.
2. In the right file (`furnish`, `interiors`, `wards` or `landscape`), wrap the code in `b.with({ group: G.<room>, label: lab('<key>', '<roomId>') }, () => { ... })`.
3. Build it from `b.box`, `b.loft`, `b.cylinder`, `lathe`, `beam`, `blob` and the other helpers.
4. Set the material with `b.with({ kind: K.X, color })`.

**Add a surface kind.**
1. Add it to `K` in `kinds.js` and to `CAP_OF`. A cap kind equal to the kind itself keeps the solid's own colour when cut.
2. Add its pattern branch to the kind chain in `material.js`. **Take no derivative in it** (`fwidth`, `dFdx`, `texture()` without a level): use `line()`, `lodF()` and the footprint helpers, as the other kinds do (see *Direct3D*).
3. If it is a section kind, add it to `isCut()` in `post.js` and to the `cut` test and depth bias in `material.js`.

**Add a person or animal.**
1. In `cast.js` or `life.js`, call `add(name, fig(spec, '<glossaryKey>', '<roomId>'), steps, opts)`.
2. Give them a prop with `a.e.hold('handR' | 'front' | 'shoulderSlot' | 'spear' | 'back' | 'hip', carried('<prop>', a.e.mat))`.
3. Add the glossary key and an entry in `PERSON_NOTES` in `notes.js`.
4. New poses go in the `switch` in `figure.js`; new props in `propsCarried.js`.

**Add a light.**
1. Call `fx.light(slot, [x, y, z], strength, color, { dusk })` in `ambient.js`. In Aberwen every slot is taken (see the table below); Las Aguzaderas uses 0–3 (`LIGHT` in its `effects.js`: courtyard fire, keep brazier, keep lantern, signal fire).
2. Add `fx.glow(name, [[x, y, z]], { size, alpha })` for the halo.
3. Add flames with `fx.flames`.

**Add a room the camera can visit.**
1. Add an entry to `ROOMS` in `rooms.js`:
   - a `box` (its extent);
   - `view` (az, el and fit);
   - optional `camBox`, which keeps the camera inside, for example inside the hall;
   - optional `hide`, which fades occluding groups.
2. Add a fade group if it needs one.
3. Add a `ROOM_NOTES` entry.

**Add a mechanism.**
1. Subclass `Mechanism` (`src/mech/base.js`), giving it `controls`, `act`, `status`, `update` and optional `grab` for pointer drags.
2. Register it in `mech/index.js` and add a `MECH_NOTES` entry.
3. The tour works it by pressing the `next` control. If that alone would show nothing, loop, or leave something running, give it a plan in `mech/tour.js`.

**Add a source or note.**
1. Add the entry to `SOURCES` in `sources.js`. Each needs `cite`, `short`, `claims` and optional `url`.
2. Cite it in note text with `{@id}`, and mark invented or weakly evidenced statements with `[[conj]]`.
3. Run `npm run sources`. It throws on an unknown source id; the panel shows `?` for one.

### Light slots in use (Aberwen)

| Slots | Use |
|---|---|
| 0–4 | roasting fire, boiling fire, hall fire, brewhouse furnace, bread oven (switched by the oven mechanism) |
| 5–7 | smithy forge, guardroom fire, lodging fire |
| 8–14 | hall candle-beam, two hall tables, chamber candlestick, cellar lantern, guardroom and lodging candles |
| 15 | brazier on the north wall-walk |
| 16–17 | cressets at the inner and outer gates (dusk only) |
| 18–21 | lanterns in the larder, pantry, buttery and store-house |
| 22–23 | king's bedchamber fire, privy-chamber brazier |
| 24–26 | bedchamber candle, knights' chamber candle, prison lantern |
| 27–30 | armoury lantern, dormitory candle, mess brazier, constable's fire |
| 31 | stable lantern |

`MAX_FIRES` is now 32 and all slots are taken; raise it in `material.js` to add more.

### People: crowd, gait and interaction

- **Crowd.** `crowd.js` runs every frame over all actors with `solid` (rats are not). Each actor has a `radius`; `yields: false` keeps it planted (people seated or asleep, tethered horses); `shy` makes small creatures scatter from walkers. A walker sidesteps through `Actor.off` (a visual offset from its path, eased back to zero) and slows through `Actor.hold`. Offsets are small (≈0.5 m), so routes through doorways still need to be planned with some room.
- **Checking for collisions.** Simulate in the page and look for pairs closer than their radii: see the snippet used during development in the commit history, or write one with `__castle.simulate()` and `world.cast.actors` (`a.x`, `a.z`, `a.radius`).
- **Gait.** Pass `stepAmt` (0 standing … 1 normal) to walking poses; the actor computes it from its speed. A step may set `stride` (metres per full cycle), e.g. 2.4 for running.
- **Greeting and following.** `App.actorAt(label, x, y)` finds which of the actors sharing a label was clicked; `App.greet()` pauses it with a bow, curtsey, salute or wave (seated people only look up); `App.follow(actor)` keeps the camera on it.
- **Alarm.** Routines for the alarm are pairs `[actor, steps]` in `cast.alarm`; the alarm mechanism swaps them in with `setSteps()` and restores the saved routine on standing down.
- **Seeds.** `rngOf()` scrambles its seed: plain LCGs started from nearby seeds give nearly the same first numbers, which once sent every cow to the same spot.

## Performance

Press **F** in the app (or open it with `?stats`) for a readout: frames per second, the worst frame in the last half second, CPU time per frame in the main loop, draw calls and triangles of the scene pass, and the render size and scale. `npm run check` prints the scene pass's draw calls and triangles too.

Measured in November 2026 (Chrome, Direct3D 11, RTX 4070 Ti, 1440 × 900, Aberwen's overview): about 3.7 ms of CPU a frame in the app's loop (4.9 before the figures were worked out less often), about half of it three.js submitting some 310 draw calls; the scene pass costs about 0.7 ms a megapixel on the GPU and the post pass about 0.1. So on a strong GPU the frame is bound by the processor, not the card; a weaker card will feel the scene pass first. Las Aguzaderas costs 0.6 ms of CPU.

What is in place:

- **Merged figures** (`rig()` in `parts.js`). Each person or animal is one mesh, not a dozen. Every vertex carries the index of its body part (`part`), and the vertex shader moves it by that part's matrix (`uParts`, `RIGID_PARTS` in `material.js`). The original part meshes stay in the tree as stand-ins, with their layers disabled so they draw nothing; their matrices drive the merged mesh, so poses, joints and `hold()` work as before, and hiding a stand-in hides its part. `rig()` runs in `cast.js` `add()` and for the doves and birds. Run it **before** holding props: props stay separate meshes. Merged meshes are frustum-culled with a bounding sphere padded for posing.
- **Depth pre-pass** for the static mesh (`makeDepthMaterial`, `renderOrder = -1` in `world.js`). The full surface shader then runs with depth writes off, so it shades only the nearest surface at each pixel. The vertex shader declares `invariant gl_Position` so both passes produce the same depths; anything that changes the static mesh's vertex positions must change them in both.
- **A uniform buffer for the tables.** `uFirePos`, `uFireCol` and `uFade` are in the `Tables` uniform block, uploaded in one call per frame by `uploadTables()` before the scene pass. As plain uniform arrays three.js re-uploaded them at every change of material, which in SwiftShader cost about 9 ms a frame. Every element is a `vec4` (so `uFireCol` has a spare `w` and `uFade` packs four groups to an element); set fades with `setFades()`. The buffer sits at uniform binding point 0, where every block starts out, so three.js's own `UniformsGroup` must not be used alongside it.
- **Banners in the vertex shader.** The cloth's positions hold (u, v); `bannerAt()` in `material.js` makes the ripple and the normals. The CPU only works out the gust.
- **Noise from a texture.** `vnoise()` reads a 64³ texture of random values (one filtered lookup) where it used to hash the eight corners of a cell; the washes use four octaves of it twice on every pixel.
- **Lights culled on the CPU** (see *Lighting*): indoors the shader's light loop is a handful of turns, not thirty-two.
- **One program for every surface.** Static mesh, merged figures and banners used to be three variants of the surface shader (`RIGID_PARTS`, `BANNER` defines); they are now one, switched by the `uRig` and `uBanner` uniforms, which every material must state. Banner cloth is built with both faces so it needs no two-sided material (which three.js would compile as another program). This is for the first visit: see *Direct3D*.
- **Figures worked out as often as they deserve** (`people/lod.js`). An actor's routine and pose run every frame only while it is 30 pixels tall or more, or being followed or greeted; every second frame when smaller; every fourth when its mesh was not drawn at all. On a frame it sits out, its joints' matrices are left alone (`still()` overrides `updateMatrixWorld` on the figure's root) and its merged mesh keeps the pose it was last drawn in. `crowd()` runs every other frame.
- **Programs compiled before the first frame** (`Pipeline.compile()`): the scene's, the post pass and the shadow pass.

Still to try, in rough order of likely gain:

- fewer draw calls: three.js spends 5 to 9 µs on each, and each figure is one. Drawing all the figures as instances of one mesh, with their part matrices in a texture, would take most of what is left;
- per-frame uniforms (time, camera, focus box, shadow matrix) moved into the `Tables` buffer, so they are not checked again for every material;
- the birds and doves (not actors) through `lod.js` too.

## Direct3D (every browser on Windows)

Chrome, Edge and Firefox on Windows turn WebGL shaders into HLSL and compile them with Direct3D's compiler. Three things about it shaped `material.js` and `post.js`, and anyone editing them needs to know:

1. **No derivative inside a branch.** `fwidth`, `dFdx`, `dFdy` and `texture()` without an explicit level all need screen-space derivatives, and Direct3D cannot take one inside `if`. Given one, its compiler flattens the branch: on the surface shader, with a pattern per surface kind each asking for `fwidth`, that meant every pattern for every pixel, 14 s of compiling, and then "HLSL compiler had an unexpected failure" (out of memory), a lost context and a blank canvas. SwiftShader, Metal and GL accept such a shader, which is why it was not caught.
   - All derivatives are taken once at the top of `main()` (`gUx`, `gUy`, `gWx`, `gWy`, `gB`, `gB2`) and patterns work out their own footprints from them by the chain rule: `fwU(a)` for `dot(a, uv)`, `fwW(a)` for a direction in space, `fwUB`/`fwWB` when the line is bent by the wash noise `blot2`. `line(c, footprint, width)` and `lodF(footprint, px)` replace the old `gridLine()` and `lod()`.
   - A line bent by noise must be bent by `blot` or `blot2` (whose derivatives are taken at the top), not by a fresh `fbm()` call, or its width cannot be known.
   - Every texture lookup is `textureLod(..., 0.0)`.
2. **A program is compiled again at its first draw into the three-target framebuffer.** At link time Direct3D compiles the pixel shader for one colour output; the first draw with three outputs compiles it again, on the spot, about 1.5 s for the surface shader. Nothing can be done from the page about that, and `compileAsync` cannot wait for it. So the number of programs using the surface shader is what the first visit costs: it is one (see *Performance*). Do not add a `#define` variant or a two-sided material without need.
3. **The browser keeps the compiled programs**, so only the first visit (or the first after the shader changes) pays: about 4 s for Las Aguzaderas and 5 s for Aberwen on the machine above (measured in a browser with an empty profile), against about 1 s afterwards. The loading screen says so if it takes more than a second.

`npm run check -- --gpu` on a Windows machine exercises all this.

## Sound

`audio.js`, all synthesised with WebAudio; nothing is sampled. `Synth` holds every voice and works on any `AudioContext`, so voices can be rendered with an `OfflineAudioContext` and measured (that is how they were balanced: see `BALANCE`). `Audio` runs it for the app.

- **Music:** the three MIDI scores in `src/music/`, played in turn: a Karplus-Strong plucked lute, two recorders (a periodic wave with a breath of noise), a drone of two detuned reeds, and a tabor with jingles, through a generated reverb.
- **The place:** wind that rises as the view draws back, fire that roars and crackles near a lit light slot, water at the points in `site.sounds.water`, birds from `site.sounds.birds` by day, crickets at dusk where `site.sounds.crickets` is set, an owl now and then.
- **The household:** `CALLS` gives each beast (by glossary key) a voice and a rate; `WORK` ties a sound to a pose's own rhythm (`chop`, `saw`, `scrub`, `rake`, `milk`, `knead`), using the same rate constants as `figure.js`: **change one and change the other**. The smith's `chop` is an anvil, a mason's a chisel, anyone else's a knife on a board.
- **Where things are heard from:** `_at()` gives loudness and left-right place. Loudness falls with distance from the camera's *target*, over a radius that widens as the view draws back.
- **Mechanisms** call `app.audio.play(name, { pos, gain })`: the bell, the portcullises' chains and landing, the well's splash, the tap, the bows and the butt, the signal fire. `play()` does nothing until sound has started, so it is safe anywhere.
- **Controls:** Sound on/off (**M**), Music on/off (**N**) and a volume slider, kept in `localStorage` under `castle.sound`. The context starts on the first click or key press and is suspended while the tab is hidden.

I could not listen to it where this was written: every voice was rendered offline and checked for level (none silent, none clipping) and the running page was checked for errors, but the timbres have been heard by nobody yet. Expect to adjust `BALANCE` and the bus gains by ear.

## Gotchas

- **Layout is hard-coded into the shaders.** Each castle's `shader.js` (`src/castle/shader.js`, `src/aguzaderas/shader.js`) uses world-space boxes from its `layout.js` and must be updated if the plan changes:
  - `roofed()`: which rooms get less daylight;
  - `groundAt()`: where damp sits at the wall feet;
  - `soot()`: in Aberwen, the region over the kitchen, bakehouse and brewhouse, and the x-positions of its hearth plumes;
  - `topsoil()`: in Aberwen, the topsoil band in the rock section, with its terrain heights per x-range;
  - `sectionSide()`: which outer faces of the terrain block count as section faces (Aberwen x ≈ ±62/72, z ≈ −62; Las Aguzaderas x = ±96, z = −118).
- **`groundY()` must match the terrain solids.** In Aberwen the northern slope in `shell.js` is built from the triangles in `NORTH_FALL` so the two agree; the other regions are formulas in `terrain.js`. In Las Aguzaderas the terrain is 4 m triangular prisms sampled from `groundY()`, so between grid points the two differ by a few centimetres.
- **Mechanism parts use `G.people` from Aberwen's `rooms.js`** (`mech/base.js`), so every castle keeps people in fade group 18.
- **`obox` rotates about y only.** For tilted boxes use `beam` or `loft`.
- **Stale builds.** `--no-build` reuses `dist/`; rebuild after any source change.
- **The picture is drawn off-centre.** On a wide window the camera has a view offset of half the room list's width (`App._lens`), so the castle sits in the middle of what the list leaves. Anything that turns a screen point into a ray or back must go through the camera's projection matrix (as `project()` does), not assume the middle of the canvas is the middle of the view; `controls.shiftX` carries the offset for zooming to the cursor.
- **Uniforms belong to the program, and all surfaces share one.** A material that does not state a uniform keeps whatever the last material drawn set (this is why `uRig` and `uBanner` are in every material).
- **A lost context.** `App` handles `webglcontextlost`/`restored`: the tables' buffer is made again (`resetTables`) and the shadow map redrawn (`shadow.invalidate()`). Anything else that keeps a raw GL object must do the same.
- **Picking reads the label target.** Particles write alpha 0 to it, so smoke and glows never block hover.
- **Scene randomness is seeded.** `nature.js` `rng` and `life.js` `rngOf` make the scene identical on every load. The `Math.random()` in `fx.js` only scatters particles.
- **Glow particles are additive** (`kind: 'glow'`, custom blending), so they brighten the colour target, never darken it, and add no ink.

## Known issues and limitations

1. **Frame rate is known on one strong desktop GPU only** (see *Performance*). Integrated graphics and phones are unmeasured; the scene pass's fill cost is what they will feel. `App._adapt` drops render resolution to 60% when frames are slow.
2. **Touch and the small-screen layout have been tried only in a desktop browser at phone size**, not on a phone. One finger orbits, two pinch and pan; the room list is a drawer and the notes a sheet along the bottom.
2a. **The first visit on Windows takes 3 to 4 seconds longer** than later ones while Direct3D compiles the shaders (see *Direct3D*).
2b. **The sound has not been listened to** (see *Sound*).
2c. **Figures cast no shadow of their own shape**, only a soft patch (see *Shadows*); the cast shadows keep falling from a wall or roof that a room view has faded out.
3. **Some sources are weaker than others.** The details are in `SOURCES.md`.
   - **Falconry:** the Oggins book was confirmed from a catalogue record only.
   - **Embrasure shutters:** no evidence was found at the Welsh castles, so they are marked conjecture.
   - **Red false-joints:** supported by a general statement about medieval interiors, not one about Edward's works specifically.
   - **Sawpits:** dug pits are later than 1290, so the sawyers work on trestles.
4. **Hover text on fast-moving things.** Picking is asynchronous and throttled, so a quick bird or walker can show a stale tooltip.
5. **Camera limits are boxes.** Inside a room the camera is kept in an axis-aligned `camBox`. Orbiting to the edge of the allowed angle can still put walls between you and the room in a few views.
6. **No automated tests beyond `npm run check`.** It only catches console errors (and, with `--all`, controls that never become usable); visual regressions need a look at the screenshots.
7. **Las Aguzaderas rests on incomplete evidence.** The details are in `docs/research/aguzaderas.md`.
   - **No published heights or wall thicknesses** were found online, so these are estimated from photographs. The keep's wall thicknesses and its stair in the east wall follow the Torre Lopera.
   - **The gate:** one source puts it in the west wall (modelled), another on the north side with a portcullis.
   - **Compass bearings:** the IAPH record's bearings are a quarter-turn out from the imagery. The model follows the imagery, which puts the albarrana tower at the north-east; one local account puts it on the west.
   - **Measured drawings not consulted:** Molina Rozalem's *Fortificaciones de la Banda Morisca* (2016) and Mora-Figueroa in *Castillos de España* (1973) were not reachable.
   - **The DPEJ "ahumadas" entry** (smoke and fire signals) was confirmed through a search summary; the page itself refused the fetch.
   - **The plan is squared up to the axes.** The real enclosure is turned about 19° and slightly trapezoidal. The minimap's north arrow shows the true bearing.

## Ideas not yet done

- Stairs between floors, so people can move up and down the towers (and the garrison can man the walls when the alarm rings).
- Leading horses in and out of the stable; feeding the pigs as an interaction.

- A day cycle driven by `uDay`, with the household's routines changing with it (supper by candlelight, gates shut at dusk).
- The southern half as an optional ghost, or a second cut through the chapel and the southern ranges.
- Sound: the spit's sizzle, the minstrel's fiddle heard in the king's chamber, footsteps for more than the person followed.
- Performance: the items under *Still to try* in *Performance*.
- Las Aguzaderas: replace the estimated heights and thicknesses from Molina Rozalem's or Mora-Figueroa's drawings; give the gate alternative (north side, with portcullis) as a toggle; more of the frontier day (a mounted patrol, herds driven inside when the signal is lit).

## Conventions

- **Code style:** plain ES modules with no TypeScript and no framework; two-space indent; comments short and explanatory.
- **Units and axes:**
  - Metres; +x east, +y up, −z north.
  - The cut plane is z = 0; the south half (z > 0) is removed. In Aberwen it runs through the middle of the wards. In Las Aguzaderas it runs along the middle of the south curtain, through the keep and the southern corner towers.
  - Aberwen: the inner ward is at y = 0 and the outer ward at y = −1.5. Las Aguzaderas: the courtyard and the ground round it are at y = 0.
- **Historical honesty:**
  - Nothing later than the scene goes in. For Aberwen (1290) that rules out hops, potatoes, turkeys and dug sawpits. For Las Aguzaderas (c. 1410) it rules out anything after the early fifteenth century.
  - When in doubt, mark it `[[conj]]` rather than leave it out of the notes.
  - Las Aguzaderas is a real castle: model only what the sources support or the plan shows, and mark everything else as conjecture.
- **Commits:** clear messages, the attribution trailer the repo already uses, and no model names in commit text or code.
