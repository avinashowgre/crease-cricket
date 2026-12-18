# Asset inventory and licensing

| Asset | Source | Licence | Format | Textures | Rig / animation |
|---|---|---|---|---|---|
| Three.js r187 (`src/vendor/three.core.js`, `three.module.js`) | github.com/mrdoob/three.js, tag r187 | MIT (`src/vendor/THREE-LICENSE.txt`) | ES module | — | — |
| Player bodies (batter, bowler, keeper, fielders, umpires) | Generated at runtime (`render/character.js`) | Original, part of this project (MIT) | Three.js `SkinnedMesh` | Procedural canvas: fabric weave normal map, kit colour with number, face details, skin | 23-bone humanoid (`anim/rig.js`) with root, hips, spine ×3, neck, head, clavicles, upper arm, forearm, hand, thigh, shin, foot and toe on each side. Compatible with standard humanoid layouts (e.g. Mixamo-style) apart from finger bones. |
| Heads and faces | Generated (displaced ellipsoid with nose, brow, sockets, cheekbones, jaw, ears) | Original | Skinned to the head bone | Procedural brows and lips | — |
| Pads, gloves, helmets, caps, sun hats, shoes, bat | Generated (`render/character.js`) | Original | Meshes attached to bones, merged per material | Procedural | Rigid attachment; the bat is placed from the physics pose |
| Animations (18 shots, bowling action, locomotion, fielding, keeping, umpire signals) | Authored keyframes, swing-physics generation and IK (`anim/*`) | Original | Code (keyframes, JSON-like data) | — | Works on any rig built by `buildRig` (any height or build) |
| Stadium (field, pitch, rope, boards, sight screens, stands, roofs, floodlights) | Generated (`render/stadium.js`) | Original | Three.js meshes | Procedural grass, pitch (per pitch type), advertising boards, sky | — |
| Crowd | Generated silhouette texture with instanced quads | Original | `InstancedMesh` | Procedural | Vertex-shader animation |
| Advertising brands, team names, player names | Invented | Original. No real brands, teams or player likenesses | — | — | — |
| Sounds and music | Synthesised at runtime with the Web Audio API (`game/audio.js`) | Original | — | — | — |
| App icon | Hand-written SVG | Original | SVG | — | — |

No downloaded images, models, sounds or fonts are used. The UI uses the system font stack.
