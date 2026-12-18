# Test cases

Automated in `tests/engine.test.js` (unit, `node:test`) and `tests/e2e.test.js` (browser, Playwright + Chrome).
Run with `npm test`.

**Latest run:** 2026-12-18 · Node 22 · Chrome (headless) · **59 / 59 passed** (44 unit + 15 e2e)

## Scoring

| ID | Case | Expected | Result |
|---|---|---|---|
| TC-S1 | New match | runs, wickets, balls = 0, not complete | Pass |
| TC-S2 | Sequence 1,4,6,0,2,3 | 16 runs, 6 balls, 1 four, 1 six, 1 dot, history `1 4 6 • 2 3` | Pass |
| TC-S3 | Wide | +1 run, +1 extra, ball count unchanged | Pass |
| TC-S4 | Wicket | wickets +1, counts as a ball, dismissal recorded | Pass |
| TC-S5 | 1-over innings with a wide | not complete after 5 balls + wide; complete after 6th legal ball, "1.0" overs | Pass |
| TC-S6 | All out | complete with "all out"; later outcomes ignored | Pass |
| TC-S7 | Immutability | `applyOutcome` returns a new object; input unchanged | Pass |
| TC-S8 | Invalid input | 5 / −1 / 7 runs, unknown kind, 0 overs all throw | Pass (failed first; see D1) |
| TC-S9 | Formatting | overs `0.0/1.1/2.0`, run rate, strike rate, divide-by-zero safe | Pass |
| TC-S10 | History cap | last 12 balls kept | Pass |

## Ball physics

| ID | Case | Expected | Result |
|---|---|---|---|
| TC-P1 | 180 deliveries (3 levels × 60, with swing) | pitch within 8 cm of intended length, 5 cm of line | Pass |
| TC-P2 | 600 deliveries | pace inside difficulty range; `vz` matches km/h | Pass |
| TC-P3 | Same seed twice | identical delivery | Pass |
| TC-P4 | Bounce | vy × −0.55, vz × 0.9, seam kick applied, swing stops, never below ground | Pass |
| TC-P5 | Frame-rate independence | bat-plane crossing time at 30 vs 144 fps within 1 ms; matches prediction | Pass |
| TC-P6 | Pace by level | easy < medium < hard average | Pass |

## Collision detection

| ID | Case | Expected | Result |
|---|---|---|---|
| TC-C1 | Circle vs rect | inside / edge-touch hit; gap and diagonal-corner gap miss; corner overlap hits | Pass |
| TC-C2 | Stumps | middle hit; half-width + r − 1 mm hits; + 1 mm misses; over the bails misses | Pass |
| TC-C3 | Bat reach | off-side limit hits; beyond off/leg limit misses; too high misses | Pass |
| TC-C4 | Perfect swing, ball in reach | `contact`, `perfect`, offset 0 ms | Pass |
| TC-C5 | No shot, straight ball | passes bat plane, then `bowled` | Pass |
| TC-C6 | Swing beyond edge window | `none`, timing `miss` | Pass |
| TC-C7 | Pad in line / outside leg | LBW true / false | Pass |
| TC-C8 | Bouncer at 1.9 m | no contact | Pass |
| TC-C9 | Stumps-plane verdicts | x = ±1.0–1.2 wide; x = 0.5 beaten | Pass |
| TC-C10 | Integrated: 300 hard deliveries, swing at predicted moment, 60 fps steps | every in-reach ball → `contact` + `perfect` (> 150 tested) | Pass |

## Timing and shot outcomes

| ID | Case | Expected | Result |
|---|---|---|---|
| TC-T1 | Window boundaries, all levels | perfect / early / late / edge / miss at exact edges; bad level throws | Pass |
| TC-T2 | Early vs late | early → leg side (angle < 0); late → off side (> 0) | Pass |
| TC-T3 | Perfect loft / perfect drive through gap | six / four | Pass |
| TC-T4 | Mistimed loft to a fielder | caught by that fielder, 0 runs | Pass |
| TC-T5 | Drive straight at mid-off | stopped, 0 runs | Pass |
| TC-T6 | Edge with rng below / above catch chance | out / not out | Pass |
| TC-T7 | Windows by level | easy > medium > hard; edge-catch chance increases | Pass |
| TC-T8 | Fuzz 5,000 shots | runs ∈ {0,1,2,3,4,6}; out ⇒ 0 runs; six ⇒ lofted boundary; finite values | Pass |

## Responsiveness (camera)

| ID | Case | Expected | Result |
|---|---|---|---|
| TC-R1 | 9 sizes: 320×568 … 2560×1080 | near pitch at bottom; far stumps visible; pitch fits width; batter and off-side reach on screen | Pass (×9) |
| TC-R2 | Point behind camera | culled (`null`) | Pass |

## Browser (end-to-end)

| ID | Case | Expected | Result |
|---|---|---|---|
| TC-E1 | Load | menu visible, controls hidden, no console errors | Pass |
| TC-E2 | Layout on phone portrait 360×640, phone landscape 740×360, tablet 768×1024, desktop 1920×1080 | canvas = viewport, backing store × DPR; all buttons on screen and ≥ 44 px; no overlaps (HUD, radar, pause/mute, controls); no page scroll; no errors | Pass (×4) (failed visually first; see D3, D4) |
| TC-E3 | Resize mid-innings | camera re-laid out, game keeps playing | Pass |
| TC-E4 | 1-over perfect autoplay | 6 legal balls, runs > 0, final card and HUD equal engine state, "1.0" overs | Pass |
| TC-E5 | Lofted autoplay through real render loop | ≥ 4 / 6 contacts, each `perfect` | Pass |
| TC-E6 | No shots, hard, 2 overs | runs = extras only; ends all-out or after 12 balls; dismissals only bowled/LBW | Pass |
| TC-E7 | Restart from game over, from pause, via menu | score, balls, overs, history, flight all reset; overlays hidden; settings kept | Pass |
| TC-E8 | Keyboard | Space swings; P pauses and freezes simulation; P resumes | Pass |
| TC-E9 | Footwork keys | → moves off, ← moves back, clamped at −0.75 m | Pass |
| TC-E10 | Touch (mobile emulation) | holding ▶ moves batter; tapping HIT swings | Pass |
| TC-E11 | Corrupted saved settings | falls back to medium / 2 overs / 3 wickets, no errors | Pass |
| TC-E12 | Space after clicking Pause → Resume | swings, does not toggle pause; Space while paused does nothing | Pass (added for D5) |

## Manual checklist (beyond automation)

| Check | How |
|---|---|
| Sound on first tap (iOS/Android) | Start game, play a shot. Bat crack plays; 🔊 toggles |
| Auto-pause | Switch tab / lock phone during a delivery. Game is paused on return |
| Rotation | Rotate a phone mid-innings. View re-lays out, innings continues |
| Notch / home bar | iPhone in landscape. Controls and HUD clear the safe area |
