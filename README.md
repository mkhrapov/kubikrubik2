# Learn to solve your Rubik's cube

A web page that reads your scrambled cube through the camera and then teaches you to solve it.

1. **Scan.** Turn the cube in front of the camera, any way you like. There is nothing to align and
   no button to press. The page finds the cube, reads its sides, and works out by itself whether it
   has the Western (American) or the Japanese color scheme.
2. **Learn.** The solution comes as a lesson for _your_ cube, layer by layer, the way people do it:
   eight stages, each with its goal and the idea behind it. Every move is animated in 3D, with what
   to look for, what it does and why it works. If your cube and the picture drift apart, scan again
   and the lesson goes on from there.
3. **Remember.** A one-page cheat sheet, in the colors of your cube, to print or to keep open while
   you practice.

If you only want the cube solved, there is also the shortest solution a computer can find quickly
(about 20 turns). And if the camera does not work out, you can enter the colors by hand.

Everything runs in the browser. There is no server, and the camera picture never leaves the device.

This is the successor of [kubikrubik](https://github.com/mkhrapov/kubikrubik), which asked for each
side to be lined up with a grid.

## Tips for scanning

- Show all six sides. Tilting the cube so that two or three sides are visible at once is quickest.
- Even light helps most. Red and orange are hard to tell apart in very warm or dim light.
- Do not turn any layers while scanning. If you did, press “Start over”.

## Development

```sh
npm install
npm run dev        # then open http://localhost:5173/rubik_cube.html
npm test           # Vitest, including two complete synthetic scans
npm run lint
npm run typecheck
npm run build      # production build in dist/
```

`rubik_cube.html?scramble=R%20U%20F'` skips the camera (add `&scheme=japanese` for a Japanese cube).
This works in the development server only.

The camera needs a secure context: HTTPS or `localhost`.

## Deploying

`npm run build` produces `dist/` with `rubik_cube.html` and an `assets/` folder. Copy both into any
folder of a static site. All URLs are relative, and no `index.html` is needed.

## License

Apache 2.0, see [LICENSE](LICENSE).
