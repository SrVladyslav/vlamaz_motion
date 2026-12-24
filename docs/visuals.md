# Visuals

Clips are LLM-written HTML on the shared Motion SDK ([ADR 0002](adr/0002-clips-are-llm-written-html-on-a-shared-motion-sdk.md)).
The rule that keeps every clip on brand: **the look lives in the SDK and the style template, the content lives in props.**

There are two tiers.

1. **Known visuals** (this page): fixed structures with fixed options. The LLM calls
   `Motion.visual.code(ctx.root, {...})` and gets the same window every time. It must not rebuild them by hand.
2. **Custom figures** (`Motion.draw`): when no visual fits an idea (a loss surface with its Hessian, a vector field, a
   geometry figure), the LLM invents the figure, but only from the themed drawing kit. Colors, strokes, fonts and label
   sizes come from the style template, so an invented figure still looks like Vlamaz, and another template restyles it.

Every visual and every figure is a **Component**: selectable, movable, resizable, with per-component overrides
(`props._style`) and "ask the AI to change just this".

The LLM-facing text is [`motion-sdk/REFERENCE.md`](../motion-sdk/REFERENCE.md). This page is the human catalog.

## Style template keys

Each visual reads `visuals.<name>.<key>` from the style template (`style-templates/*.json`) and falls back to the default
below. Edit the template to change the look everywhere.

| Visual | Keys (default) |
|---|---|
| `window` (shared by code, diff, terminal, browser) | `radius` (16), `barHeight` (56), `dot` (18), `dotGap` (10), `dotInset` (22), `dotRed` `#FF5F57`, `dotYellow` `#FEBC2E`, `dotGreen` `#28C840`, `padX` (28), `padY` (24), `barBg`, `bodyBg`, `shadow`, `border` |
| `code` | `size` (30), `lineHeight` (1.55), `lineNumbers` (true), `kwColor` `strColor` `numColor` `fnColor` `tyColor` `comColor` `punctColor` `textColor` `gutterColor` (default: brand series colors) |
| `diff` | `addColor` (series 4), `delColor` (series 2) |
| `terminal` | `prompt` (`$`), `promptColor` (accent), `outColor`, `errColor`, `okColor` |
| `browser` | `toolbarHeight` (68) |
| `stat` | `size` (110), `radius` |
| `callout` | `size` (34), `radius` |
| `timeline` | `size` (30) |
| `flow` | `size` (32), `arrowWidth` (5) |
| `pie` | `size` (28), `gap` (4), `donutHole` (0.58) |
| `draw` | `axisColor`, `gridColor`, `axisWidth` (2), `curveWidth` (5), `contourWidth` (3), `pointRadius` (9), `arrowHead` (22), `labelSize` (26), `contourFrom`, `contourTo`, `labelColor` |

## The macOS window (code, diff, terminal, browser)

One definition, in `motion-sdk/src/chrome.ts`. Units are px on a 1080p-wide canvas.

| Part | Value |
|---|---|
| Frame | radius 16, 1px `rgba(255,255,255,.14)` border, shadow `0 24px 60px rgba(0,0,0,.45)` |
| Title bar | 56 tall, slightly lighter than the body, 1px divider |
| Traffic lights | three circles, 18 across, 10 apart, 22 from the left edge, vertically centered: red `#FF5F57`, yellow `#FEBC2E`, green `#28C840` (the OS colors, not the brand) |
| Title | the file name / title, centered in the bar, muted, body font |
| Body | surface color darkened, padding 28 x 24 |
| Code font | `--font-mono`, size 30, line height 1.55 |

The frame fades in over the first 15% of the reveal, the content uses the rest. A window returns `content: {x,y,w,h}`
(canvas px of its body) so a clip can place another visual inside it.

`lintClip` rejects a clip that contains the traffic-light colors, which means the LLM drew the window by hand; the retry
loop then asks it to use `code` / `terminal` / `diff` / `browser`.

## Visuals added with the window family

| Visual | Options |
|---|---|
| `code` | `{x,y,w,h?,code,language?,filename?,size?,lineNumbers?,highlight?:[lines],type?}`. Types out char by char (`type:false` = line by line). `language`: js ts python rust bash json sql html (others plain). `h` omitted = fits the lines. `highlight` = 1-based lines to emphasise, the rest dim. The `code` text is editable in the properties panel. |
| `diff` | `{x,y,w,h?,filename?,language?,lines:[{op:"+"\|"-"\|" ",text}],size?}` |
| `terminal` | `{x,y,w,h?,title?,prompt?,lines:[{type:"cmd"\|"out"\|"err"\|"ok",text}],size?}` |
| `browser` | `{x,y,w,h,url,tabs?,heading?,body?,size?}` |
| `stat` | `{x,y,w,h?,value,label,prefix?,suffix?,decimals?,delta?,color?,size?}` counts up |
| `callout` | `{x,y,w,text,kind?:"note"\|"tip"\|"warning",title?,size?}` |
| `timeline` | `{x,y,w,steps:[label \| {label,sub?}],size?}` |
| `flow` | `{x,y,w,h,nodes:[label \| {label,color?}],direction?,loop?,size?}` auto layout, no coordinates |
| `pie` | `{x,y,w,h,labels,values,donut?,title?,colors?,size?}` |

The highlighter (`motion-sdk/src/highlight.ts`) is a small regex scanner, not a parser: it only has to look right on short
snippets. Add a language by adding an entry to `LANGS`.

## Custom figures: `Motion.draw`

`Motion.draw.figure(root, {name,x,y,w,h})` makes one component; each primitive (`axes`, `curve`, `contour`, `field`, `path`,
`point`, `arrow`, `label`, `ellipse`, `legend`) is one part of it and returns `{update(k)}`. All math is computed in
`setup` from props (never random, never time), so `render` stays a pure function of time. The worked example
(gradient descent on a loss surface with its Hessian) is in `REFERENCE.md`.

The decision procedure the LLM follows: a listed visual fits, use it with exactly its options; otherwise compose a
`Motion.draw` figure; plain HTML/SVG only for small decorations; never type a hex color, font or stroke width
(`var(--accent)`, `Motion.series(i)`...). `offPaletteColors(html, style)` in `app/src/lib/clip.ts` lists hex colors a clip
types that are not in the style, for a future warning.

## Promoting a figure to a visual

When a custom figure is worth keeping, make it a permanent visual:

1. Write the function in `motion-sdk/src/` (use `windowFrame` / the `sv()` helpers) and add its keys to `style-templates/*.json`.
2. Register it in `motion-sdk/src/index.ts` (`tracked("name", fn)`), `CAPS` and `OPT_MAP` in `components.ts`.
3. Add it to `REFERENCE.md`, the `VISUALS` set and prompt lists in `app/src/lib/prompts.ts`, and the icon map in `ComponentsTab.tsx`.
4. Test purity (same `k`, same DOM) and the style-template keys in `motion-sdk/test/`.
