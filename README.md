# Crease — 3D Cricket

A 3D cricket batting game for desktop and mobile browsers. It is built with **Three.js r187** (MIT) and vanilla JavaScript ES modules, with no backend, no API keys and no build step.

You bat against an adaptive AI bowler and an AI fielding side. Every outcome comes from a physics simulation of the actual bat–ball contact: where the ball hits the bat, the bat's speed, the face angle and the timing.

▶ **Play:** https://avinashowgre.github.io/crease-cricket/ (once GitHub Pages is enabled, see [Deployment](#deployment)). The previous 2D version is preserved in the history at commit `c4d477c`.

![Broadcast view](docs/screenshots/play-desktop-1920.png)

| Mobile (landscape, touch) | Floodlit night, side-on camera |
|---|---|
| ![](docs/screenshots/play-phone-landscape.png) | ![](docs/screenshots/night-side.png) |

| Behind the batter | Cover drive at contact (front / side / rear) |
|---|---|
| ![](docs/screenshots/behind-batter.png) | ![](docs/screenshots/coverDrive_0.00.png) |

### Pitch preview
While the bowler runs in, a pulsing yellow ring marks where the ball will pitch. The sim predicts it by simulating the planned delivery from the release point, including drag, swing and wind, so the ring matches the real bounce exactly. The ring stays solid where the ball actually landed. You can turn it off in Settings → "Show where the ball will pitch".

## Quick start

```bash
npm start      # serves src/ at http://localhost:8080 (Node ≥ 20, no dependencies)
# or: python3 -m http.server -d src 8080
```

ES modules need an HTTP server, so opening `index.html` directly from disk will not work. The animation inspector (any shot, any moment, front, side and rear cameras) is at `/viewer.html`.

- **Production build:** none is needed. `src/` is the deployable site.
- **Tests:** `npm install` (installs Playwright, for the browser tests only), then `npm test`.

## Controls

| Action | Keyboard (remappable) | Mouse | Touch | Gamepad |
|---|---|---|---|---|
| **Stroke** (automatic ground shot) | `J` / `Space` | Left click | **STROKE** | A |
| **Slog** (automatic big shot in the air) | `K` | Right click | **SLOG** | X |
| Shot direction for Stroke/Slog: auto (with the line) / leg / straight / off | `1` `2` `3` `4` | Click the strip | **AUTO · LEG · STRAIGHT · OFF** | — |
| Attacking ground shot *(advanced mode)* | `U` | — | **HIT** | — |
| Lofted shot *(advanced mode)* | `I` | — | **LOFT** | — |
| Defensive block | `L` | Middle click | **BLOCK** | B |
| Sweep (reverse when aiming off side) | `H` | — | **SWEEP** | Y |
| Leave | `N` | — | **LEAVE** | — |
| Shuffle across the crease before the ball; aim the shot | `←` `→` / `A` `D` (hold) | Pointer position | ◀ ▶ (hold) | Left stick |
| Front foot / back foot | `↑` / `↓` (hold) | — | ▲ ▼ (hold) | Left stick |
| Power swing | `Shift` (hold) | — | **PWR** (hold) | RT |
| Run / call another run | `R` / `E` | — | **RUN** | RB |
| Turn back (cancel run) | `Q` | — | **BACK** | LB |
| Camera / replay / pause | `C` / `V` / `Esc` `P` | Buttons | Buttons | Start = pause |

**Simple controls (default):** press STROKE or SLOG and the batter chooses the shot from where the ball pitches and its line: drives and flicks to full balls, cut or pull to short ones, back-foot shots to good-length balls that get up, and a slog-sweep to spin. Choose **LEG, STRAIGHT or OFF** to pick where you hit; the batter picks the shot for that direction and length (for example, OFF + full = cover drive, OFF + short = cut, LEG + short = pull). AUTO plays with the line of the ball. Measured over 40 balls with human-like timing, Slog scored about twice as fast as Stroke but lost more than twice as many wickets. Settings → Batting controls → Advanced restores the full shot buttons, direction, footwork and power. Pressing a shot starts the swing. The bat reaches the contact point 0.26 s later, so you time the press as the ball approaches. Shot selection combines your intent (button, direction, footwork) with what the batter can read of the delivery (length, line, height). The bat then aims at where the ball will cross the batter's hitting zone, so wrong shot choices and bad timing produce misses, edges and mistimed shots. An in-game tutorial is under **How to play**.

## What's in the game

- **Modes:** quick match (2 overs), T20, ODI, custom match (1–50 overs, 1–10 wickets) and practice nets (choose pace, spin or mixed, and a length focus). You choose to bat first, chase, or toss.
- **Settings:** six fictional teams, four difficulty levels (Beginner, Intermediate, Advanced, Expert), five pitch types (balanced, green, dry, hard, dusty) that change bounce, seam, spin and outfield speed, day, evening or floodlit night, wind, right- or left-handed batting, and optional auto-running.
- **Batting shots (18 variants):** straight, on, off, cover and square drives; lofted straight, on and cover drives; pull and hook; square and late cuts; sweep and reverse sweep; flick; forward and back-foot defence; and leave. Each has a stance with breathing idle, a trigger movement, backlift, footwork, weight transfer, hip, shoulder and wrist rotation, physics-driven contact, follow-through and a stepped recovery. All are mirrored for left-handers.
- **Rules:** runs, boundaries, singles, twos and threes, strike rotation, ends changed each over, wides (off side, leg side, over head height), no-balls (front foot, above-waist full toss) with free hits, byes and leg byes. Dismissals are bowled, caught, LBW (pitching, impact and projected path), run out and stumped. Innings, targets, results by runs or wickets, and ties are all covered, and no bowler can bowl consecutive overs.
- **AI bowling:** pace (inswing, outswing, seam), off- and leg-spin, yorkers, full, good, short and bouncers, and slower balls. It adapts to where the batter scores or struggles, the match phase, the required rate and the pitch. Difficulty changes accuracy, variation and pace, never information: the AI cannot see player input (test GAME-3). Bowlers tire over a spell, losing pace and overstepping more.
- **AI fielding:** fielders predict the ball's path, choose interception points (catches preferred, with dive reach), run with acceleration, catch with a success probability based on the chance's difficulty, misfield and drop occasionally, and throw to the end with the best run-out chance. The keeper takes the ball, concedes byes on fumbles and stumps out-of-ground batters. Field settings change with bowler type, the batter's handedness and the death overs.
- **Look:** the classic Crease palette (light-blue sky, deep green striped grass, beige pitch, dark stands with a confetti crowd, blue-shirted batter, fielders in whites with maroon caps) in 3D, with flatter lighting for clean colours.
- **Presentation:**
  - **Stadium:** grass shaded in-shader, a textured pitch with creases and wear, boundary rope, advertising boards (invented brands), sight screens, stands with an animated instanced crowd (2,200–9,000 spectators), and floodlight towers.
  - **Lighting:** day, evening and night with shadows and ACES tone mapping.
  - **Cameras:** broadcast, behind the batter, behind the bowler and side-on, plus automatic ball-tracking and boundary cameras. Slow-motion replays play automatically after big moments.
  - **Audio:** synthesised sound for bat impacts by impact quality (middle, edge, handle), pads, bounces, stumps, footsteps, crowd ambience and reactions, and ambient music, each with its own volume control.
- **UI:** loading screen, scoreboard (score, overs, CRR, target and RRR, batters, bowler figures), ball-by-ball chips, field radar, timing feedback with shape and text as well as colour, pause, settings (quality, camera, UI scale, four volumes, reduced motion, auto-replays, key remapping), statistics, full scorecards, and save-and-continue for unfinished matches. Corrupted saved data is detected and discarded.

## Architecture

```
src/js/main.js            app controller: screens, fixed-timestep loop, input→sim, sim events→UI/audio/view
src/js/game/sim.js        GameSim — the whole game, render-independent (120 Hz step; 1 ms ball physics)
src/js/game/rules.js      match state and laws of cricket (pure, deterministic, serialisable)
src/js/game/ai.js         adaptive bowling AI          src/js/game/field.js   placements, prediction, interception, catching
src/js/game/input.js      keyboard/mouse/touch/gamepad src/js/game/audio.js   Web Audio synthesis (fx / crowd / music buses)
src/js/physics/ball.js    gravity, quadratic drag, swing, Magnus drift, bounce (restitution, friction, seam, spin),
                          pitch types, wind, ball wear, delivery solver
src/js/physics/collide.js sphere–OBB/capsule/stump tests, bat blade model, bat–ball impulse model
src/js/anim/rig.js        23-bone human skeleton (anthropometric proportions)
src/js/anim/pose.js       full-body solver: two-bone IK legs/arms, head look, two-handed grip
src/js/anim/shots.js      shot library, swing-mechanics generator, shot selection, left-hand mirroring
src/js/anim/clip.js       keyframes (Hermite; zero-velocity planted feet; slerped bat orientation), recovery steps
src/js/anim/fit.js        body fitting: hands on bat, feet planted, no over-extension
src/js/anim/batter.js     batter state machine     src/js/anim/actors.js  footstep planner, bowling action, fielders, umpires
src/js/render/*           stadium, procedural characters/equipment/textures, cameras, replays (GameView)
src/vendor/               Three.js r187 (MIT)
tests/  tools/            automated tests; dev server, shot QA, screenshot sheets, autoplay, perf
```

**Key decisions:**

- **Simulation and rendering are separate.** `GameSim` contains all gameplay, uses no DOM, and runs whole matches headless in Node. The renderer only reads state and events.
- **Fixed timestep.** Gameplay runs at 120 Hz with an accumulator. The ball integrates at 1 ms substeps, with crossing and touchdown points interpolated, so results don't depend on frame rate.
- **Visible contact is the physics contact.** The bat pose is a pure function of time. The physics samples the same pose that is drawn, and IK solves the hands onto it, so the ball meets the bat where you see it.
- **Continuous collision.** The ball is swept against the blade box and handle capsule with 4× sub-stepping near the bat. A 160 km/h ball cannot tunnel through (test COL-4).
- **Bat-ball impact model.** Restitution falls away from the sweet spot. Effective bat mass depends on where the ball hits, face edges deflect the ball, Coulomb friction is applied, and soft hands on defensive shots deaden it. Exit velocity therefore comes from the impact point, bat velocity, face angle and timing; no trajectory is predetermined.
- **Animation is keyframed and IK-driven.** Around contact, the swing is generated from mechanics: rotation about the wrists at the target sweet-spot speed, with decay after impact. A fitting pass keeps hands on the bat and feet planted, and a shared reach constraint guarantees equipment stays attached at runtime.

## Performance report (measured)

| Measurement | Value | How |
|---|---|---|
| Simulation + animation (15 characters) per 60 Hz frame | median **0.48 ms**, p95 1.24 ms, p99 2.68 ms, max 9.5 ms | `node tools/perf.js` (2 minutes of play) |
| Draw calls / triangles: high / medium / low | 476 / 188 k · 476 / 117 k · 241 / 61 k | `view.stats()` at 1280×720 |
| JS heap after loading a match | 20–28 MB | `performance.memory` |
| Time from Start to playable | 1.7–2.6 s | Playwright |
| Input latency (key → shot committed) | < 16 ms (same frame) | E2E-5 |

**Not measured:** real GPU frame rate. This environment has no GPU; Chrome ran on SwiftShader, a CPU rasteriser, at a few frames per second. The **60 FPS desktop target is unverified on real hardware**, although the CPU-side cost above leaves about 14 ms per frame for rendering. Quality presets (auto, low, medium and high) control pixel ratio, shadows, mesh detail and crowd size.

## Testing

```bash
npm run test:unit        # 70 tests: physics, collision, 36 animation checks, rules, AI, fielding, full headless matches
npm run test:e2e         # 14 Playwright tests in Chrome (menus, settings, modes, full match, layouts, touch, saves)
npm run validate:shots   # 18 shots × 6 moments × front/side/rear → tests/screenshots/shots/
node tools/shot-report.js        # per-shot QA: contact accuracy, bat speed, hands on bat, foot slide, reach
node tools/autoplay.js 3 quick medium   # headless matches with outcome statistics
```

**Latest run: 88 of 88 passed.** See [TEST_RESULTS.md](TEST_RESULTS.md) for every test and the defect report (18 defects found and fixed).

## Deployment

The site is static. `.github/workflows/pages.yml` runs the unit tests and publishes `src/` to GitHub Pages on every push to `main`. One-time setup: in **Settings → Pages**, set the source to **GitHub Actions** (the repository must be public on a free plan). Any other static host works too: upload `src/`.

## Assets and licensing

All visuals and audio are generated in code. The only third-party code is Three.js (MIT). Team, brand and player names are fictional; no real-player likenesses are used. See [ASSETS.md](ASSETS.md).

## Known limitations (what is not complete)

| Area | Status |
|---|---|
| Photoreal humans, facial expressions | **Partial.** Characters are procedural, properly proportioned and skinned on a 23-bone rig, with sculpted heads and textured kit, but they are not photoreal and have no facial expressions. No scanned or artist-made models or motion capture could be obtained in this environment. The rig can take licensed GLB characters later. |
| Distinct shot animations | 15 of the 16 listed shots have distinct animations (18 variants in all). "Attempted shot and miss" is a physical miss with the normal follow-through, not a separate beaten reaction. |
| Player-controlled bowling, bowling practice | **Not implemented.** The user always bats. |
| AI batting | **Partial.** The opponent's innings is a ball-by-ball statistical simulation that isn't played out visually. |
| Super over | **Not implemented.** Ties are reported as ties. |
| Hit wicket; stumping | Hit wicket is in the rules but not detected in play. Stumping is detected, but shots keep the back foot grounded, so it rarely happens (no "advance down the pitch" footwork). |
| Fielding animation | Catches include dive reach, but there is no dive animation. Throws follow parabolic arcs. Fielders don't avoid each other. |
| Batter stamina, commentary, umpire voice | Not implemented. Umpire signals are visual: out, four, six and wide. Bowler fatigue is implemented. |
| Team selection | Fictional names and colours with generated squads. No per-player attributes in play. |
| Gamepad | Standard mapping only. Not remappable. |
| TypeScript | Not used: no compiler was installable here. Modules use plain JavaScript with documented types. |
| 60 FPS on desktop GPUs | Unverified (no GPU available here). |

## Future improvements

Licensed or commissioned GLB characters with facial rigs and motion-capture blending; player-controlled bowling with an AI batter reusing the shot system; dive, slide and relay-throw animations; super overs, tournaments and career mode; a GPU timing overlay; and merged materials or instancing to bring draw calls below 150.
