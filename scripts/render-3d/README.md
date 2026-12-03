# 3D object renders

The glass scale, gold coin, seal, padlock and evidence cards in
`src/frontend/assets/3d/` are rendered offline with three.js in headless Chromium,
then bundled as local WebP files. Forge's Custom UI CSP blocks remote images and
fonts, so nothing is fetched at runtime and the app never ships three.js.

```bash
cd scripts/render-3d && npm install
```

```bash
mkdir -p out && node render.cjs out scale balanced coin seal lock cards
```

```bash
python3 encode.py out ../../src/frontend/assets/3d
```

- `scene.html?a=<asset>` builds one object: physical glass (transmission),
  brushed metal and gold under a `RoomEnvironment` light probe with ACES tone mapping,
  then exposes a transparent PNG as `window.__png`.
- `render.cjs` serves this folder locally, opens each asset in Chromium with
  SwiftShader WebGL (`--use-angle=swiftshader`), and writes `<asset>.png`.
- `encode.py` crops to the alpha bounds and encodes WebP (max 760px).

`src/frontend/art.tsx` maps the names to the bundled files.
