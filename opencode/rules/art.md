# Pack: art (visuals made with code: SVG, CSS, canvas, pixel art, sprites, textures)

## Make it with code, reproducibly

- Generate visuals from code kept in the repo: SVG markup, CSS, a canvas or
  procedural generator, or a script that writes the image files. Then they can
  be regenerated and adjusted. Seed any randomness.
- Never download or copy images, sprites, icons, fonts or music from the web.
  Use what's in the repo, generate it, or add a clearly named placeholder
  (`placeholder-hero-1200x630.png`) and list it in the report.
- Fonts: only ones already in the project, system font stacks, or an
  open-licensed font the task names.

## One style

- One palette per project, defined once (CSS custom properties or a palette
  module) and referenced everywhere. No stray hex values in components.
- Shared tokens for stroke width, corner radius, shadows and spacing. Icons in a
  set share a grid (e.g. a 24×24 `viewBox`), stroke width and line caps/joins.

## Formats and sizes

- Icons, logos, illustrations: SVG with a `viewBox` and no fixed width/height
  inside (size it in CSS). Icons that follow text colour use
  `fill="currentColor"`. Strip editor metadata.
- Pixel art: draw at native resolution and scale by whole numbers only, with
  `image-rendering: pixelated` (CSS), `imageSmoothingEnabled = false` (canvas)
  or `NearestFilter` (three.js). Save as PNG, never JPEG.
- Photos and large illustrations: WebP or AVIF, sized for display size × device
  pixel ratio (2× at most).
- Social share image 1200×630. Favicons: an SVG favicon, a 32×32 PNG and a
  180×180 `apple-touch-icon`.

## Sprites, atlases, textures

- Sprite sheets have a fixed cell size, and the layout (cell size, frames per
  row, frame order, pivot point) lives in one constant beside the code that
  reads it. Frames share a pivot so animation doesn't jitter.
- Atlas tiles get padding or extruded edges so filtering and mipmaps don't
  bleed neighbouring tiles. Keep UV insets consistent across all faces/tiles.
- three.js: power-of-two textures when using mipmaps or repeat wrapping; colour
  maps use `SRGBColorSpace`; pixel art uses `NearestFilter`; dispose a texture
  when replacing it.

## Accessibility

- Meaningful images get alt text saying what they convey; decorative ones get
  `alt=""` (inline SVG: `aria-hidden="true"`). Text over images keeps 4.5:1
  contrast (add a scrim). Never put essential text only inside an image.

## Checks

- Measure what you can as numbers: image dimensions and file sizes, distinct
  colours versus the palette (pixel art), contrast ratios of text colours, and
  that every referenced asset loads without a 404 in the browser check.
- Screenshot the result at fixed sizes in the browser check.
- Then look at it: open the screenshot (or the generated image file) with your
  read tool and compare it with the brief: style, palette, legibility,
  nothing cropped, blurry or misaligned. Describe what you see in the report,
  separately from the measured numbers; small defects are easy to miss, so
  keep the numeric checks.

## Lessons from reviews (append one line per real mistake: date, what, rule)
