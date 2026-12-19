# Test results

**Run:** 2026-12-18 · Node 22 · Chrome (headless, SwiftShader software rendering) · Three.js r187

| Suite | Tests | Passed | Failed | Time |
|---|---|---|---|---|
| Unit / integration (`npm run test:unit`) | 74 | 74 | 0 | 14 s |
| End-to-end browser (`npm run test:e2e`) | 14 | 14 | 0 | 232 s |
| **Total** | **88** | **88** | **0** | |

## Unit and integration (`tests/physics.test.js`, `tests/anim.test.js`, `tests/game.test.js`)

| ID | Verifies |
|---|---|
| PHY-1 | 300 deliveries (all levels, pace and spin) pass the crease within 1 cm of the planned line |
| PHY-2 | Gravity and drag: a 140 km/h ball reaches the batter 8–20 % slower |
| PHY-3 | Swing curves in the air in its own direction; seam deviates only at the bounce |
| PHY-4 | Spin turns off the pitch; a dusty pitch turns at least twice as much as a green one |
| PHY-5 | Pitch types change bounce height (hard > balanced > dusty) |
| PHY-6 | Delivery types are distinguishable (pace vs spin speed; length ranges) |
| PHY-7 | Fixed substeps: results are independent of step size |
| COL-1–2 | Sphere vs box (face, edge, miss), capsule and stump tests |
| COL-3 | Bat impact: middle beats toe, realistic 30–55 m/s exit speed, edges carry on behind, soft hands kill pace |
| COL-4 | Continuous collision: a 160 km/h ball never tunnels through the blade, at any sub-millisecond phase |
| ANIM × 36 | Every shot, right- and left-handed: hands on the bat within 15 mm, planted feet slide less than 2 mm, no floating foot over 2 mm, bat toe never below the pitch, no knee collapse, no bat jump over 0.2 m per 240 Hz frame (no snapping), contact point within 1 cm of target, bat speed 13–30 m/s (defence under 3 m/s), recovery back to the stance |
| ANIM-SEL | Shot selection by intent, length, line and footwork override (15 cases) |
| RUL-1–12 | Runs and boundaries; strike rotation and change of ends; wides; no-balls, free hits and the dismissals allowed on them; byes and leg byes; dismissals and bowler credit; all out; overs; target and chase; win by runs or wickets; tie; no duplicate scoring after the end; invalid events rejected; save/resume round trip; no consecutive overs; deterministic AI innings |
| AI-1 | The bowling AI moves away from zones that leak runs and towards zones that take wickets |
| AI-2 | Higher difficulty is more accurate (precision, not information) |
| FLD-1 | Interception picks the nearest capable fielder; a ball nobody can reach becomes a boundary |
| GAME × 4 | Whole matches at every difficulty finish with a valid result (no soft locks) |
| GAME-2 | Early, perfect and late presses give measurably different contacts and outcomes |
| GAME-3 | The AI's delivery is fixed before any player input (no cheating) |
| GAME-4 | Blocking every ball scores nothing off the bat and still completes the match |

| BUG-1 | Running: batters start at opposite ends, cross mid-pitch, swap ends after each run, never overlap, run on opposite sides |
| BUG-2 | Shuffle: holding a direction moves the batter across the crease by side-steps, with no foot sliding |
| DIR × 2 | Right- and left-handed: LEG sends the ball to the leg side, OFF to the off side, STRAIGHT within 10° of straight |

## End to end (`tests/e2e.test.js`, Playwright, real Chrome)

| ID | Verifies |
|---|---|
| E2E-1 | Boots to the menu with no console errors and no failed requests (asset loading) |
| E2E-2 | Every menu button works: tutorial navigation, settings, stats and reset, setup for all five modes, back |
| E2E-3 | Settings persist across reloads; remapping the attack key to X plays a shot with X |
| E2E-4 | Each mode starts with the right length (2, 20 and 50 overs, custom 5, practice); pause and quit |
| E2E-5 | Keyboard: a well-timed J meets the ball, timing feedback appears, input is handled in under 16 ms |
| E2E-6 | A full quick match is played to the end; the results screen and scorecards show; Play again and Menu work |
| E2E-7 | Pause freezes the game state; resume; save, quit and continue resumes at the same ball; restart resets |
| E2E-8 × 4 | 1920×1080, 1366×768, phone landscape 844×390 (touch) and tablet portrait 768×1024 (touch): HUD, radar and buttons on screen and not overlapping; touch targets big enough and not overlapping; no page scroll; no touch controls on desktop |
| E2E-9 | Touch: HIT plays a shot, RUN calls a run, and replay plays |
| E2E-10 | Corrupted settings and save data are handled (save discarded, settings sanitised, game still starts) |
| E2E-11 | Floodlit night and evening × all four cameras render with no errors |

Screenshots from these runs are written to `tests/screenshots/`. Per-shot front, side and rear sheets (18 shots × 6 moments = 108 images) are in `tests/screenshots/shots/`.

## Defect report (found during validation and fixed)

| # | Severity | Defect | Found by | Fix |
|---|---|---|---|---|
| 1 | Critical | Delivery solver diverged: the bounce point snapped to the 1 ms grid, breaking its derivatives | Solver check | Interpolate the exact touchdown inside the substep |
| 2 | High | Short balls aimed at the batter's line diverged (gain too high) | Solver check | Geometric correction gain |
| 3 | High | Bat speed at contact was only 8 m/s, so hits were too weak | shot-report | Swing generated from swing mechanics (rotation about the wrists) |
| 4 | High | Hands left the bat by up to 0.56 m in follow-throughs | shot-report | Body-fitting pass, plus a runtime reach constraint shared by physics and rendering |
| 5 | High | IK result depended on the previous frame (shoulder-blade state accumulated) | Debug trace | Solve from the rest pose every frame |
| 6 | High | Shared arrays between keyframes: fitting one key silently changed another | Debug trace | Deep-copy every key |
| 7 | High | Bat jumped 0.3 m in one frame (direction vectors interpolated through zero) | ANIM tests | Quaternion slerp for the bat's orientation |
| 8 | High | Recovery started from the unconstrained bat, so the bat popped | ANIM tests | Recovery starts from the displayed pose |
| 9 | Critical | Auto-running never called a run | Contact diagnostic | Decision moved before the "run active" check |
| 10 | High | Pull and hook could never reach short balls (contact too high) | Contact diagnostic | Contact heights matched to real short-ball heights |
| 11 | High | Character meshes were inside-out (wrong triangle winding), which mirrored the shirt number and broke lighting | Viewer screenshots | Winding fixed |
| 12 | Medium | "Match complete" fired twice when the computer's innings ended the match, double-counting stats | Code review | Single `_finish()` |
| 13 | Medium | Back-defence foot slid without stepping | shot-report | Step with lift added |
| 14 | Medium | Crowd floating off the stands; stands invisible from inside the bowl | Screenshots | Matching angles, double-sided stands |
| 15 | Low | Mirrored advertising boards and shirt numbers | Screenshots | Texture direction |
| 16 | Low | 667 draw calls | Render stats | Equipment merged per material: 476 (high), 241 (low) |
| 17 | Low | The music slider controlled nothing; the footstep sound was never played | Control audit | Procedural ambient pad; run-up footsteps |
| 19 | High | Both batters ended up at the same end when running (user report) | Player screenshots → BUG-1 | Positions derived from runs completed, so they cross and swap ends |
| 20 | Medium | The batter couldn't be moved across the crease (user report) | Player feedback → BUG-2 | ◀ ▶ shuffle with planted side-steps; the shot aims from the new position |
| 21 | Medium | The pitch point was hard to see (user report) | Player feedback | Yellow pitch mark that stays until the next ball; minimum on-screen ball size |
| 22 | High | Left-handed batters' chosen direction was mirrored twice (leg ↔ off) | Direction measurement | Direction kept in batter terms |
| 18 | Low | Results shown by a timer that could be starved under load | E2E-6 | Shown immediately with a CSS fade-in |

## Not covered by automation

Real-GPU frame rate; audio by ear (sounds are synthesised and their triggers are exercised); physical touch devices (emulated touch was used); gamepads.

## Update: pitch preview (Dec 2026)
- New: a pulsing ring shows the predicted pitch point during the run-up. Over 20 deliveries (mixed pace and spin, hard difficulty) its worst error against the actual bounce was 0.00 mm. Tested by `PREVIEW` (unit) and `E2E-12` (browser: ring visible before release, at the predicted spot, hidden when the setting is off).
- Defect #23 (found while testing): in Practice, a dismissal could still end the session after 10 wickets. Practice nets now carry on indefinitely and keep counting dismissals (`RUL-13`).
- Defect #24: the `bounce` event reported the ball position one substep after touchdown (up to 3 cm off). It now reports the exact interpolated touchdown point.
