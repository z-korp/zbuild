# First-person arms captures

Taken with `node tools/pc-fps-arms-captures.mjs docs/captures-pc-fps-arms <game url>` on Windows
(RTX 4070, ANGLE Direct3D 11, 1280x720). Each action shot is frozen on the exact clip time it
names (`window.__zf.timeScale = 0`), so the frame rate of the machine doesn't move them.
Arms: `apprenti_fp.glb` from `carldouch/blender-3d-polish` (26984b6).

| Shots | State |
| --- | --- |
| 01-03 | idle breathing, walk bob, jump (airborne) |
| 04-06 | right punch wind-up and impact, left punch impact |
| 07 | grab, hand closing on the mandrake |
| 08, 10-16 | each of the 8 ingredients held in front of the cauldron |
| 09 | pouring the mandrake, mid-whip |
| 17-19 | stirring: three points of the ladle's circle |
| 20 | potion held |
| 21-24 | grimoire opening, open, page flip, closing |
| 25 | drinking |
| 26-27 | throwing a potion: cocked, released |

## Snap check

`node tools/arms-glitch-probe.mjs <game url>` steps the arms at a fixed 60 Hz through rapid
input chains and reports the largest frame-to-frame move of each hand. A transition that snaps
shows up above what the clips themselves move in one frame (the reference rows).

```
  single punch (reference)         right     8  left   4.3  (frames 8,1)
  single throw (reference)         right   7.1  left   4.7  (frames 24,25)
  single grimoire open (reference) right   3.6  left     3  (frames 4,3)
  punch spam (every 50 ms)         right   4.3  left     8  (frames 1,20)
  grab cut by a punch              right     8  left   3.9  (frames 14,7)
  throw twice in a row             right   7.1  left   4.7  (frames 44,45)
  grimoire closed while opening    right   3.7  left   3.2  (frames 4,3)
  page flip spam                   right   3.5  left   2.9  (frames 4,3)
  walk to run to idle              right   2.3  left   2.3  (frames 46,56)
  jump right after landing         right   3.5  left   3.6  (frames 24,24)
  pickup cut by stir               right   2.6  left   1.2  (frames 11,13)
```

Before this branch (e9125fe), the same probe gave 15.2 cm for "throw twice in a row" and 9.6 cm for
"jump right after landing": the replayed clip jumped back to frame 0, and three.js restarted the
fade-out of the interrupted clip from full weight.
