# 💿 GitCD Creator 98

**Repository Burning Wizard** — burn any GitHub repository onto a genuine virtual CD-R, complete with the sights and sounds of 1998.

**▶ Try it: [tomzorz.github.io/gcd](https://tomzorz.github.io/gcd/)**

## What it does

- 📀 Pick a repo (or paste `owner/repo`) and watch it get burned onto a 3D CD-R, file by file
- 💿 Repos over 650 MB span multiple discs — eject, insert a fresh blank, keep burning
- 🌀 The burn ring only fills as far as the data actually goes, and you can drag the disc around in 3D
- 💠 View the finished disc in an openable jewel case
- 🖨️ Jewel Case Designer generates print-ready 300 DPI covers: front, back inlay with spines, and disc label
- ⬇ Export the disc as an STL for 3D printing
- 🔗 Every burned disc is permalinkable — share `.../gcd/#owner/repo`

## How it works

Pure static site — no build step, no backend. Repo metadata comes straight from the public GitHub API in your browser, three.js renders the disc (custom shader for the burn ring) and the jewel case, and canvases generate the printables. Styled with [98.css](https://jdan.github.io/98.css/).

Note: the GitHub API allows 60 unauthenticated requests/hour per IP; a burn uses about 4.

## Running locally

Serve the folder with any static server:

```
python -m http.server 8741
```

then open http://localhost:8741.

## Credits

- Jewel case model: ["CD + Jewel Case"](https://sketchfab.com/3d-models/cd-jewel-case-f6c8386e76e54918b551ebdd276479dd) by [blue man group](https://sketchfab.com/bloobloo), [CC-BY-4.0](http://creativecommons.org/licenses/by/4.0/)
- [98.css](https://github.com/jdan/98.css) by Jordan Scales
- [three.js](https://threejs.org/)

Made by [Tamás Deme](https://tomzorz.me) · [@tomzorz](https://github.com/tomzorz)
