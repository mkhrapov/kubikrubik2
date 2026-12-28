# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

**kubikrubik2** is a page without a backend (vanilla TypeScript + Vite) that scans a _physical_
Rubik's cube hands-free and teaches how to solve it: camera frames → cube state and color scheme →
layer-by-layer lesson with explanations, played on a 3D cube (Three.js). Successor of `kubikrubik`.

## Commands

```sh
npm run dev          # open http://localhost:5173/rubik_cube.html
npm test             # all tests, about 10 s
npx vitest run test/fusion.test.ts       # one file
npx vitest run -t "slipped"              # by name
npm run typecheck
npm run lint
npm run format       # prettier --write .
npm run build        # typecheck + vite build → dist/
```

`rubik_cube.html?scramble=<alg>[&scheme=japanese]` (DEV builds only) skips the camera.

## Hosting constraints

- The app goes into a **subfolder of a static site whose host cannot serve `index.html`**. Hence
  `rubik_cube.html` as the entry and `base: './'`. Never add an `index.html` or absolute URLs.
- Create workers as `new Worker(new URL('./x.worker.ts', import.meta.url), { type: 'module' })`, so
  that Vite emits relative URLs.
- The camera needs a secure context (HTTPS or localhost).

## Architecture

```
src/cube/     Pure domain: facelets, moves, whole-cube rotations, notation, legality check.
src/scan/     From pixels to a cube (see below). No DOM except camera.ts and liveScan.ts.
src/teach/    lesson.ts builds the lesson, stages.ts and algorithms.ts hold its explanations,
              pieces.ts finds edges and corners.
src/solver/   cubejs (Kociemba) in a worker, for the short solution only.
src/viewer/   cubeView.ts: the 3D cube, animations, dimming, direction arrows.
src/ui/       One file per screen (home, scan, check, player, sheet) and small DOM helpers.
src/app.ts    Shows one screen at a time; the state lives in history.state.
test/support/ syntheticCamera.ts renders videos of a cube being turned by hand (tint, noise,
              glare, fingers, clutter); observations.ts fakes detector output without pixels.
```

### Scanning

1. `blobs.ts` finds patches of even color at several thresholds. Black and white gaps are found by
   color steps, stickerless cubes by the relief between tiles.
2. `lattice.ts` grows 3×3 grids over the patches and fits a homography to each. A grid can **slip**
   by a row onto the neighboring face and still look fine; the `BENT_*` limits catch most of these.
3. `detect.ts` keeps the largest cube-like group of up to three faces, finds their shared edges and
   samples the colors.
4. `fusion.ts` fits all frames onto the net, once per color scheme. A face has any of 24 positions
   until its colors or neighbors say otherwise. A face seen only by itself has an arbitrary rotation
   (`rotationUnknown`) until a group with a neighbor settles it.
5. `decode.ts` finds the most likely **legal** cube (exact dynamic program over pieces, orientation
   and parity) and how much worse the runner-up is.
6. `scanner.ts` decides when the result is certain (`SURE_*`) and what hint to show otherwise.
   The aim is to never report a wrong cube; asking for another look is always better.

`look.worker.ts` runs steps 1 to 3 on every frame, `think.worker.ts` the rest a few times per second.

If a real scan goes wrong, `JSON.stringify(window.__lastScan)` in the console holds what was read
from its frames. Feed it to `Scanner.add` to reproduce the problem.

### Invariants

- **Facelets are in Kociemba order: U R F D L B, 9 per face, row by row as in the standard net.**
  They hold home-face letters, never colors. After a whole-cube rotation the centers are therefore
  no longer U R F D L B. `SCHEMES[scheme][face]` gives the color.
- Both schemes have white on U and green on F. They differ only in D and B: yellow and blue
  (Western), blue and yellow (Japanese).
- 3D coordinates: +x = R, +y = U, +z = F. Clockwise turns are negative rotations about the normal.
- Frames are analyzed unmirrored; only the preview is mirrored for cameras that face the person.
- In the lesson the cube is held with the last color (opposite white) on top and green in front.
- Lesson texts use a little markup: `{white}` is a color with its swatch, `[R U R']` are moves.
  Never write "yellow" for the last color in a text: it is blue on Japanese cubes.
- The interface itself is colorless, so that every color on screen is one of the cube's.
- `cubejs` is untyped CommonJS and reads top-level `this`; the `patchCubejs` plugin in
  `vite.config.ts` fixes that in the build, the workers and the dev server.
