[中文](README.md) | English | [日本語](README.ja.md)

# Sketch Light

A web page for studying light and shade when you draw. Drag the lamp and watch how shading, reflected light and shadows change on plaster solids, fruit and still life. You can also move your eye level to practice form and perspective with simple solids.

| | Use it online | Light and shade guide |
|---|---|---|
| 中文 | [打開觀察台](https://illustra9527.github.io/sketch-light/) | [看光影教學](https://illustra9527.github.io/sketch-light/guide/) |
| English | [Open Sketch Light](https://illustra9527.github.io/sketch-light/en/) | [Read the guide](https://illustra9527.github.io/sketch-light/en/guide/) |
| 日本語 | [デッサン台を開く](https://illustra9527.github.io/sketch-light/ja/) | [ガイドを読む](https://illustra9527.github.io/sketch-light/ja/guide/) |

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white) ![WebGPU](https://img.shields.io/badge/WebGPU-005A9C?logo=webgpu&logoColor=white) ![WGSL](https://img.shields.io/badge/WGSL-005A9C?logo=webgpu&logoColor=white) ![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white) ![pnpm](https://img.shields.io/badge/pnpm-F69220?logo=pnpm&logoColor=white) ![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-222222?logo=githubpages&logoColor=white)

## Commands

```bash
pnpm install
pnpm dev      # development
pnpm build    # type check and write to dist/, which any static host can serve
pnpm shot     # save screenshots to tools/shots/ and check reflections, value steps, drag frame rate, scene changes, touch, and the unsupported-browser message (needs Chrome)
```

## Structure

TypeScript + Vite + WebGPU. No three.js or any other graphics library.

| File | What it does |
|---|---|
| `src/shapes.wgsl` | Objects described by formulas: shape (distance functions) and material |
| `src/glass.wgsl` | Transparent glasses: refraction, reflection, the color of wine and water |
| `src/guides.ts` | Grid and proportion lines |
| `src/form.ts` | Form and perspective: camera placement, construction lines, horizon line and vanishing points |
| `src/draw.ts` | Timer: countdown, sounds, keeping the screen awake |
| `src/tones.ts` | Splitting the shading into zones, placing the labels, picking quiz points |
| `src/scan.wgsl`, `src/scan.ts` | Scanned objects and cloth: triangles, textures, unpacking the model files |
| `src/scenes.ts` | List of objects and how they are arranged. A new object needs an entry here and in `shapes.wgsl` |
| `src/trace.wgsl` | Lighting calculation and display |
| `src/tracer.ts` | WebGPU setup, deciding what to recalculate, adjusting the workload to the graphics card |
| `src/main.ts` | Lamp, panel and scene transition |
| `index.html`, `guide/index.html` | Chinese source of the tool and the guide |
| `lang/`, `src/words.ts`, `vite.config.ts` | English and Japanese word lists, swapping text in the program, building a page for each language |

### Why there is a fast pass and an accurate pass

At first every small move restarted the whole path trace. Once there were more objects, dragging became slow and grainy. It now works like this:

1. **Fast**: the camera is fixed, so object outlines are calculated once. While the lamp moves, each pixel checks for shadow once, and reflected light is calculated at 1/16 of the pixels and scaled up.
2. **Accurate**: when you stop, path tracing runs in the background and fades in once it is clean. It stops after 512 passes, so it does not drain the battery.

Changing the scene only compiles the shapes that scene uses.

### How the shading is split

Zones depend on how light reaches a surface, not on how bright it looks, so dark objects are split correctly too:

- **Light and halftone**: how directly the surface faces the lamp. One flat plane is always one tone.
- **Core shadow**: the strip that gets no lamp light and sits right next to the lit part.
- **Reflected light**: no lamp light, but clearly more bounced light than the dim light of the room. This is why nothing on the black table has any.
- **Cast shadow**: faces the lamp, but something is in the way.
- **Dark side**: everything else that gets neither lamp light nor reflected light. It is not one of the five elements, so it is marked in gray and never comes up in the quiz.

### Form and perspective

- **The camera stays level.** The picture is shifted up or down instead of tilting the camera, so vertical edges are always vertical. That is how one-point and two-point perspective are drawn.
- **Objects do not grow when you move closer.** The closer you are, the wider the view, so the distance slider only makes the perspective stronger or weaker.
- **Lines are calculated separately** and laid over the picture as SVG. Sizes are written in both `form.ts` and `shapes.wgsl`, so change them together. `pnpm shot` checks that the lines match the picture.
- **Light and dark, and three values** use the zones above instead of cutting the picture by brightness, so one flat plane is always one gray.

### Three languages

The source is written in Chinese only. `lang/` holds lists of Chinese and its translation: `en.json` for the tool, `en.guide.json` for the guide, and the same two files for Japanese.

- Text on the pages is plain HTML. The build writes an English and a Japanese copy, so search engines can read it without running the program.
- Text shown by the program is wrapped in `t('中文')`.
- If you change the Chinese, change the left column of the lists too. When a translation is missing in the HTML, `pnpm build` stops and lists the sentences. For text in the program, `pnpm shot` looks for gaps in the English version.
- Do not use `"`, `<` or `>` in translations. Use “ ” for quotes.

### Scanned models

The fruit, jug and wine bottle are existing 3D models. Authors and licenses are listed under "Credits" at the bottom.
`tools/scan.mjs` turns the downloaded glTF into the files in `public/scan/`, which are only downloaded when you pick that scene. The steps for adding a model are at the top of that file.
The original pumpkin has 270,000 triangles. Run `tools/slim.mjs` first to bring it down to 15,000 and save the lost detail as a bump map. The stem takes up very little of the texture and looks blurry, so it is replaced by one made with formulas in `shapes.wgsl`.
Color textures come in two sizes: large for a single object, small for groups, so downloads and dragging stay quick.

Scanned surfaces are noisy. Used as they are, the edge between light and shadow turns jagged, so large curves are smoothed when the files are converted. White plaster shows only the big form, with even less detail.

The wine bottle is treated as dark and glossy, not transparent, so you cannot see the wine inside.

### Wood

The block of wood is calculated by formula, with no textures. Rings, knots and cracks are defined in 3D space, and the end and the sides are different cuts through the same block. That is why a crack on the end runs on into the side, and the grain on top lines up with the rings. To change the direction, width or length of the cracks, edit `CRACKS` in `shapes.wgsl`.

### The cloth in the drapery scene

The cloth is simulated by `tools/cloth.mjs`: a few folds are pinned at the rim of the pot, the rest falls onto the table, and the plate is pressed on top. It only fits the current arrangement. If you move the pot, the plate or the apple on the left, run it again. The steps are at the top of that file.

### Transparent glasses

Light bends through the wine glass and the water glass by their real refractive index, so the background seen through the water is upside down. One thing is left out: the bright patch where a glass focuses light onto the table. The shadow of a glass only depends on how much light passes straight through.

Transparent things do not have the five elements of shading, so they are not colored when you turn on the labels. Switch to white plaster and they are treated as ordinary white objects.

## Rules to keep

- **No fake light.** Reflected light and shadows come from light bouncing around. Rim glows and similar tricks would teach the wrong thing. The fast pass may approximate, but it has to look the same as the accurate one (`pnpm shot` saves both for comparison).
- **No cinematic color grading.** Only the parts close to overexposure are compressed, so the values can be trusted.
- **Brightness is corrected for lamp distance**, so the sphere does not blow out as the lamp moves.

## Browsers

Current Chrome, Edge or Safari. iPhone and iPad need iOS 26 or later. Android needs version 12 or later, with Chrome.
WebGPU only works over HTTPS or on localhost, so a phone cannot open the dev server through its local network address.

## Progress

- [x] 1. Sphere, table and wall with a lamp you can drag
- [x] 2. Value steps: reduce the picture to 5 or 3 values
- [x] Labels for light, halftone, core shadow, reflected light and cast shadow, with a quiz
- [x] 3. Plaster solids, fruit, objects and groups; switch between white plaster and real color
- [x] 4. Timer: fixed lighting, hidden panel, countdown
- [x] Silhouette: black gaps and white objects for practicing negative space
- [x] Grid and proportion lines: square grid; frame around the group, 1/2 and 1/4 lines, width to height
- [x] Transparent wine glass and water glass; drapery scene with cloth, pot, plate and fruit knife
- [x] Form and perspective: eight solids, four steps, horizon line and vanishing points, adjustable eye level and distance
- [x] Chinese, English and Japanese
- [x] Share your lighting as a link that keeps the lamp position and panel settings

## Credits

| Object | Original and author | License |
|---|---|---|
| Pumpkin | [Pumpkin](https://sketchfab.com/3d-models/pumpkin-5866a5b13bac4a01918d2b1eb80ad2ff), mauricesvay | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Apple, pear, lemon, banana, jug, wine bottle | [Poly Haven](https://polyhaven.com) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |

All of them were modified: fewer triangles, smoother surfaces, new textures. The pumpkin lost its floor and has a different stem.
