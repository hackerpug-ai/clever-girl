# clever-girl brand assets

This directory holds the clever-girl mark. Read this file before you change the mark, export it, or
make new art for the project.

## The idea

clever-girl is a repository of add-on packages for Rex. The name means "a smarter dinosaur", and the
mark shows that in one picture:

- **The animal stands for Rex.** It is a friendly velociraptor head, a sibling of Rex's dinosaur.
- **The bionic module stands for a clever-girl package.** It clips onto the animal and makes it more
  capable.

The module must look added on, not born there. If a design loses that, it is off brand.

The module stands for any package. Do not tie it to one feature, such as network requests, with
symbols like globes, clouds or antennas.

## What is decided

| Status | What it covers |
| --- | --- |
| **Owner decisions.** Ask the owner before you change one. | Rex's playful color scheme. A bionic enhancement that shows these are add-ons for Rex. A mark with no words. The look of `mark.svg`, which follows art the owner approved on 2026-12-01. The minimal README header and the social preview, both approved on 2026-12-01. |
| **Working defaults.** Change one when you have a good reason, and update this file. | The one-color versions, size limits, background advice and export sizes. |
| **Not decided.** Do not invent one as if it were official. Propose it to the owner. | Wordmark, typeface, name lockup, favicon, icons for single packages, interface colors. |

## Personality

| Aim for | Avoid |
| --- | --- |
| Playful, warm, friendly | Scary, aggressive, teeth, claws |
| Alert and clever, with a slight knowing smile | Goofy, sleepy or blank |
| One neat piece of added hardware | A robot, a cyborg skull or exposed metal |
| Soft, rounded animal shapes | Sharp points, scales or skin texture |

## Parts of the mark

All coordinates are in the SVG's `0 0 1024 1024` view box.

**Animal** (`<g id="animal">`)

- One side profile facing right: a long rounded snout and a short neck.
- One continuous outline, with four rounded scallops from the crown down the back of the head.
- One mouth line. It is thick near the cheek and thins toward the snout tip. There are no teeth.
- One nostril dot near the snout tip. Together with the long mouth line, it keeps the snout from
  looking like a duck's beak.

**Bionic module** (`<g id="bionic-module">`)

- **Housing:** squarish and asymmetric, with a flat sloped top edge. Its top corner crosses the
  head's outline. That overlap is deliberate, because it makes the module look attached.
- **Connector:** a short plug behind the housing with two port dots. A thin seam separates them. It
  must not turn into a strap, because a strap makes the module look like goggles.
- **Lens:** a dark panel inside the housing.
- **Ring:** the eye. It sits forward and high in the lens. A centered ring looks blank, not alert.
- **Glare:** one flat gray patch at the ring's upper right, drawn under the ring.
- **Glow:** a soft cyan glow that is strongest on the left and fades to the right. It stays inside
  the lens.

Use one module. Do not add more hardware, wires, gears or circuit lines to the animal.

## Color

**Warm colors belong to the animal. Cool hardware colors belong to the module.** This contrast makes
the module read as an add-on. The animal does fade to violet and periwinkle at the back, as Rex's
mark does. Keep those colors away from the module so that it still stands out. Keep the module's
indigo, navy and cyan off the animal.

### Animal

These are the colors you see in the exported mark. Use them when you match the art.

| Area | Color |
| --- | --- |
| Top of the snout | `#FBC034` golden yellow |
| Middle of the snout | `#FC9649` orange |
| Underside of the snout | `#FC7964` coral |
| Cheek | `#FC58A1` pink |
| Throat | `#FD45BB` hot pink |
| Middle of the neck | `#F555E3` magenta |
| Back scallops, top to bottom | `#E85BDB`, `#CF69FB`, `#A57FFF` |
| Lower left of the neck | `#7793FF` periwinkle |
| Mouth and nostril | `#80145A` deep plum |

Do not copy colors from the gradient stops in `mark.svg`. The head has a base gradient named `skin`
with six soft layers, `tint1` to `tint6`, on top of it. The layers were fitted together to match the
approved art, so no single stop is a color you see. If you change one layer, compare the whole head
with the previous version.

### Module

| Part | Color |
| --- | --- |
| Housing | `#6B5DF0` at the top to `#5D51E4` at the bottom |
| Connector | `#5F52E3` |
| Seam | `#3D32B0` |
| Port dots | `#1F1777` |
| Lens | `#162134` |
| Ring, left to right | `#01FBFF`, `#0EF1FB`, `#5ABBFD`, `#8978FB`, `#985FFC` |
| Glow | `#01E5FF`, up to 40% opacity before the fade |
| Glare | `#585F73` |

## Rendering style

- **The animal** is a smooth color blend with no outline, texture or hard shadow.
- **The module** is flat and crisp. It has no heavy bevel, chrome, strong highlight or drop shadow.
  The contrast with the soft animal is part of the idea.
- The background is transparent. Do not put the mark in an app-icon tile or a frame.

## Relationship to Rex

Rex and its logo belong to Superlogical. The clever-girl mark should look related to Rex's mark, but
it must never be mistaken for it.

- Share the general style: a soft gradient, a side profile, a scalloped back and a playful palette.
- Do not trace, edit, include or combine Rex's logo. Do not copy its outline.
- Keep the animal a raptor with a long snout. Do not turn it into a T. rex.
- Do not suggest that Superlogical makes or endorses clever-girl.

## Files

The SVGs are the source. The PNGs are exports, so never edit a PNG.

| File | Use it for |
| --- | --- |
| `mark.svg` | The default. It works on light and dark backgrounds. |
| `mark-black.svg` | One-color use on a light background |
| `mark-white.svg` | One-color use on a dark background |
| `png/mark-<size>.png` | Color exports at 16, 32, 64, 128, 256, 512 and 1024 px |
| `png/mark-black-512.png`, `png/mark-white-512.png` | One-color exports at 512 px |
| `social-preview.svg` | The source for the image that people see when they share a link to the repository |
| `png/social-preview.png` | The 1280 × 640 export to upload to GitHub |

### Using the mark

- Prefer an SVG. Use a PNG only where SVG does not work.
- Use the color mark at 32 px or larger. At 16 px, the ring and smile blur together. A favicon needs
  a simpler drawing, and nobody has designed one yet. `png/mark-16.png` is not that drawing.
- Keep the square canvas. Its margin is about 5% on the left and right and about 13% on the top and
  bottom. Do not crop it.
- Do not stretch, rotate, flip, recolor or outline the mark.
- Put the color mark on a plain background. The mark was checked on white, `#F5F5F4` and `#10120F`.
  On a busy or brightly colored background, use a one-color version.
- Use `alt="clever-girl"`. If the name is already in text beside the mark, use `alt=""`.
- Load the files with `<img>`. If you paste more than one SVG into the same HTML page, rename the
  IDs in each one first. The files share IDs such as `title`, `cut` and `ports`, and a repeated ID
  can make a shape use the wrong mask.

### On GitHub

- **README:** The root README shows `mark.svg` at 128 px, centered above the name. One file works in
  both GitHub themes. Keep the rest of the header to plain text, with no badges or banner. Do not add
  the mark to package READMEs, because it stands for the whole collection.
- **Social preview:** This is the mark, with no words, centered on solid `#10120F`.
  `social-preview.svg` loads `mark.svg`, so do not paste a copy of the mark into it. It is a layout
  for the exporter. Do not use it on a web page, because an `<img>` does not load the linked file.
- **Uploading it:** GitHub does not read the social preview from the repository. After you change
  the PNG, upload it under **Settings > General > Social preview**. It must be smaller than 1 MB.
- **Avatar:** GitHub has no icon setting for a single repository. Do not use the mark as the
  `hackerpug-ai` avatar, because the organization has other projects.

## Changing the mark

No script generates the SVGs. Edit them directly.

1. **Edit `mark.svg`.** Keep it vector only, with no `<image>` element or base64 data. Keep these
   layer rules:
   - The head outline is the `head` clip path. It is applied once, to the whole `animal` group.
     Drawing the head shape again for each color layer makes its edge too heavy.
   - The `bionic-module` group comes after the `animal` group and stays outside its clip path. If
     you move it inside, the housing's top corner is cut off.
   - Keep straight edges truly straight. Automatic tracing makes the housing and lens wobble.
2. **Copy shape changes to both one-color files.** They repeat the head, mouth, nostril, housing,
   connector, lens, port dots and ring. Some shapes appear more than once in a file, so update every
   copy. `mark-black.svg` and `mark-white.svg` must differ only in color: `#000` or `#fff` on the
   final group's `fill` and the ring's `stroke`. Do not change the colors inside the masks.
   - The gap around the module comes from a 19.3-unit stroke in the `cut` mask. The module covers
     the inner half, so the visible gap is about 9.7 units.
   - The one-color files leave out the seam, glare and glow.
3. **Export every PNG.** Run this from the repository root. It needs Bun, and it downloads the
   renderer without adding a dependency to the repository.

   ```sh
   cd assets
   for size in 16 32 64 128 256 512 1024; do
     bunx @resvg/resvg-js-cli@2.6.2-beta.1 --fit-width "$size" mark.svg "png/mark-$size.png"
   done
   for color in black white; do
     bunx @resvg/resvg-js-cli@2.6.2-beta.1 --fit-width 512 "mark-$color.svg" "png/mark-$color-512.png"
   done
   bunx @resvg/resvg-js-cli@2.6.2-beta.1 --fit-width 1280 social-preview.svg png/social-preview.png
   ```

   If no SVG changed, `git status --short png` prints nothing afterward.
4. **Look at the result.** A successful export does not prove that the art is right.
   - Open all three SVGs in a browser. Check the color mark on light and dark backgrounds, the black
     mark on light and the white mark on dark.
   - Zoom in on the housing, seam, ring and mouth.
   - Look at the 32 px PNG at its real size.
   - Check that the corners of each mark are transparent and nothing shows outside the outline.
   - Check that `png/social-preview.png` shows the mark on a solid background. If the exporter cannot
     find `mark.svg`, the image may come out blank.
5. **Update this file** if a color, part, file or rule changed. Commit the SVGs, PNGs and this file
   together.

## Making new art with an image model

Attach `png/mark-1024.png` as the reference. Start with this prompt and replace the last line:

```text
Use the attached image as the character and style reference for "clever-girl", an open-source
collection of add-on packages for a developer tool.

Character: a friendly velociraptor head in side profile, facing right. It has a long rounded snout,
a short neck, four rounded scallops from the crown down the back of the head, one nostril dot, and a
slight knowing smile drawn as one tapered line. No teeth.

Bionic module: exactly one clip-on eye module. It has a squarish, asymmetric indigo housing with a
flat sloped top edge. Its top corner crosses the outline of the head. Behind it is a short plug
connector with two dots. Inside it is a dark navy lens with a cyan-to-violet ring, placed forward
and high. It must look like added hardware, not goggles and not part of the animal's body.

Color: the animal blends from golden yellow #FBC034 on the snout, through orange #FC9649, coral
#FC7964 and hot pink #FD45BB, to violet #CF69FB and periwinkle #7793FF at the back. The module is
indigo #6B5DF0 and #5D51E4, with a navy #162134 lens. Its ring runs from cyan #01FBFF to violet
#985FFC. Keep indigo, navy and cyan off the animal.

Style: the animal is a soft, smooth gradient with no outlines or texture. The module is flat and
crisp, with no heavy bevel, chrome or drop shadow.

Do not include text, letters, badges, an app-icon tile, a frame, extra hardware, wires, gears,
circuit lines, metal bones, a red eye or a menacing expression. Do not copy any other company's
logo.

Output: a square image with a fully transparent background and clean, hard edges. The subject is
fully opaque. No haze, glow or stray pixels outside its outline.

Make this: <describe the new piece here>
```

Treat the result as a draft, not a finished asset:

- **Check its transparency.** Both drafts of this mark had faint colored haze around the head, and
  the prompt for the second one asked for none. The haze is hard to see on white, so check on black
  too.
- **Redraw final marks and icons as vectors.** Do not put the image inside an SVG. Trace soft shapes
  such as the head, but draw the module with clean geometry.
- **Compare it with `mark.svg` side by side.** Check the number of scallops, the module's shape and
  the colors, because image models often change them.
- **Get the owner's approval** before you add a new kind of asset.
