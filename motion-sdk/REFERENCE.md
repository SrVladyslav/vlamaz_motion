## Motion SDK reference

A clip is ONE self-contained HTML file. The app has already loaded the Motion SDK (global `Motion`),
the style, and the canvas before your script runs. Do NOT add `<script src>`, `<link>`, `@import`,
web fonts, images from URLs, or any network call: the page has no network. Fonts (Rubik for headings,
Poppins for body), colors and radii come from the style automatically.

### The clip contract

```html
<!doctype html>
<html><head><meta charset="utf-8"></head><body>
<script>
Motion.scene({
  duration: 8,                    // seconds (the app tells you the target)
  props: { ... },                 // ALL editable content lives here (see rules)
  camera: [ {p:0, x:.., y:.., w:.., h:..}, {p:1, ...} ],  // only when the app says CAMERA: ON
  setup(ctx) {                    // build the DOM ONCE; return an object with your visuals
    const V = Motion.visual;
    return { title: V.title(ctx.root, { x: 100, y: 80, w: ctx.W - 200, text: ctx.props.title }) };
  },
  render(ctx, s) {                // draw state for ctx.t / ctx.p. PURE FUNCTION OF TIME.
    s.title.update(ctx.seg(0.0, 0.2));   // 0..1 reveal progress for the window p in [0, 0.2]
  }
});
</script>
</body></html>
```

`ctx` has: `root` (element exactly W x H px), `W`, `H`, `t` (seconds), `p` (progress 0..1),
`duration`, `props`, `hasCamera`, `camera` (current slot rect or null),
`seg(a, b, ease?)` (eased progress of the window [a,b] inside p) and
`stagger(k, i, n, overlap?, ease?)`. Ease names: `linear`, `inOut`, `out`, `in`, `back`.

### Hard rules (the app rejects clips that break them)

1. **Pure function of time.** `render` may only depend on `ctx` and `state`. Never use
   `setTimeout`, `setInterval`, `requestAnimationFrame`, `Date.now`, `Math.random`, CSS
   `animation`/`transition`/`@keyframes`, or any state that changes between calls.
2. **Author on progress `p`**, not seconds, so the app can stretch the duration. Use `ctx.seg(a,b)`.
3. **All content in `props`**: every text, number, data array, size and color the user might want
   to change. `setup` and `render` read from `ctx.props`. Do not hard-code text in setup/render.
   Colors in props are hex strings like "#f9ad05". Prefer style colors (`var(--accent)`,
   `Motion.series(i)`) as defaults.
4. **Lay out for `ctx.W` x `ctx.H`** (16:9 = 1920x1080, 1:1 = 1080x1080, 9:16 = 1080x1920). Compute
   positions from W and H; keep at least 60px margins. Everything must be inside the canvas.
5. **Camera.** If the app says `CAMERA: ON`, provide `camera` keyframes (px in canvas units, progress
   `p`) and keep your content OUT of the slot (use `ctx.camera` or the keyframe rectangles). The slot
   may move or resize (e.g. large at the start, small in a corner while a chart needs room). If it
   says `CAMERA: OFF`, omit `camera` and use the full canvas. The SDK draws the slot (`.mo-camera`)
   itself, with the radius and border of the style template: never style or move it from your code.
   The user may move, resize or restyle it afterwards (it is a component named `camera`).
   **Camera size.** The app tells you the slot's default size and its proportion (for example
   `360x360`, proportion `1:1`; the user sets them per video format). Make the slot smaller or bigger
   when the layout needs it (the app gives the allowed width range), but EVERY keyframe must keep that
   exact proportion (`w / h`): a clip may use 240x240 and another 480x480, never 400x300 for a 1:1 slot.
   **Smooth transition.** The user may ask for the slot to glide into the clip from where the previous clip
   left it. The host does it: during the first moments the SDK draws the slot between that place and your
   FIRST keyframe, so make the first keyframe the slot's resting place for the opening, and never move or
   style the slot yourself. When the request says so, keep content out of the stretch the slot sweeps and
   reveal it once the slot has settled.
6. One `Motion.scene(...)` call. No other scripts. No external resources.

### Visuals: `Motion.visual.*(ctx.root, options)` each returns `{ el, update(k) }`

`update(k)` takes reveal progress 0..1 (0 = hidden, 1 = fully shown). All positions are px.

| Visual | Options |
|---|---|
| `title` | `{x,y,w,text,sub?,size?,align?}` big heading; wrap words in `*stars*` to highlight in accent |
| `text` | `{x,y,w?,text,size?,color?,weight?,align?,heading?,type?}` `type:true` = typewriter |
| `bullets` | `{x,y,w,items:[...],size?,gap?}` items appear one by one |
| `table` | `{x,y,w,columns:[...],rows:[[...]],size?,rowH?,widths?}` |
| `bar` | `{x,y,w,h,labels,values,histogram?,yMax?,colors? (CSS colors or series indexes),title?,size?}` `histogram:true` = touching bars |
| `line` | `{x,y,w,h,labels?,series:[{name,values}],title?,size?}` |
| `scatter` | `{x,y,w,h,points:[{x,y,group?}],xLabel?,yLabel?,size?}` |
| `matrix` | `{x,y,w,h,values:[[..]],rowLabels?,colLabels?,decimals?,size?}` heatmap |
| `neural` | `{x,y,w,h,layers:[3,5,5,2],labels?}` neural-network diagram |
| `tokens` | `{x,y,w,tokens:[...],attention?:[[..]],size?}` token chips, optional attention arcs (0..1) |
| `block` | `{x,y,w,h,text,color?,size?}` framed box; `color` = series index 0.. or CSS color |
| `link` | `{W:ctx.W,H:ctx.H,from:blockA,to:blockB,label?,color?}` animated arrow between two blocks |
| `math` | `{x,y,latex,size?,align?}` typeset equation (KaTeX), e.g. `"\\frac{a}{b}"` |
| `code` | `{x,y,w,h?,code,language?,filename?,size?,lineNumbers?,highlight?:[lines],type?}` macOS-style code window, typed out, syntax colored. `language`: js ts python rust bash json sql html. `h` left out = fits the lines. `highlight` = 1-based lines to emphasise (others dim) |
| `diff` | `{x,y,w,h?,filename?,language?,lines:[{op:"+"\|"-"\|" ",text}],size?}` code change in the same window |
| `terminal` | `{x,y,w,h?,title?,prompt?,lines:[{type:"cmd"\|"out"\|"err"\|"ok",text}],size?}` shell: `cmd` lines are typed, output appears after them |
| `browser` | `{x,y,w,h,url,tabs?:[..],heading?,body?,size?}` browser window with address bar; `*stars*` highlight in heading/body |
| `stat` | `{x,y,w,h?,value,label,prefix?,suffix?,decimals?,delta?,color?,size?}` big number that counts up; `delta` like `"+12%"` |
| `callout` | `{x,y,w,text,kind?:"note"\|"tip"\|"warning",title?,size?}` highlighted note |
| `timeline` | `{x,y,w,steps:[label \| {label,sub?}],size?}` steps lighting up along a line |
| `flow` | `{x,y,w,h,nodes:[label \| {label,color?}],direction?:"row"\|"column",loop?,size?}` chain of boxes with arrows, laid out for you (no coordinates). `loop:true` = cycle back to the first |
| `pie` | `{x,y,w,h,labels,values,donut?,title?,colors?,size?}` pie / donut with legend |

Every visual option object also takes an optional `name`: a short, unique, human label such as
`"loss chart"` or `"decoder block"`. ALWAYS pass it: the app lists each visual by that name so the user
can select it, move it and ask for changes to just that component. Never use the prop keys `_layout` or `_groups`
(reserved for the app's drag offsets and for the groups the user makes). A group is a named set of
visuals the user moves and resizes together; keep each visual's `name` stable so groups keep working.

### Pick the right tool (always in this order)

1. **A listed visual fits: use it, with exactly its options.** Never rebuild it by hand.
   - The speech contains code, a command line, a code change or a URL / web page: use `code`, `terminal`,
     `diff` or `browser`. NEVER draw a window, title bar or the red/yellow/green dots yourself (the SDK draws
     them, identical in every clip; hand-drawn windows are rejected).
   - A window returns `content: {x,y,w,h}` (canvas px of its body): place another visual inside it with that.
2. **No listed visual fits** (a loss surface, a vector field, a unit circle, a geometry figure...): invent the
   figure, but build it with `Motion.draw` (next section) so it is dressed in the style template.
3. Last resort, plain HTML/SVG (see "Things you draw yourself"): only for small decorations, and only with style tokens.

In 2 and 3 NEVER type a hex color, font family or stroke width: use `var(--accent)`, `var(--surface)`, `var(--muted)`,
`var(--font-heading)`, `var(--stroke)`, `Motion.series(i)`. Then every style template restyles your figure.

### Inventing figures: `Motion.draw`

`const fig = Motion.draw.figure(ctx.root, { name, x, y, w, h, size? })` makes ONE component (give it a clear
`name`). Everything you add is one part of it and returns `{ update(k) }` (k = reveal 0..1, call it from render).
Call `fig.axes(...)` first: it sets the data -> pixel mapping the other primitives use.

| Primitive | What it draws |
|---|---|
| `fig.axes({xRange:[a,b], yRange:[c,d], xLabel?, yLabel?, grid?, ticks?})` | axes, grid, tick labels; returns `{X(x), Y(y), plot}` |
| `fig.curve(fn \| [[x,y],..], {color?})` | y = f(x), drawn on |
| `fig.contour((x,y)=>z, {levels?: n \| [..]})` | level curves: loss surfaces, bowls, any scalar field |
| `fig.field((x,y)=>[vx,vy], {density?, color?})` | vector / gradient field |
| `fig.path([[x,y],..], {arrows?, color?, dots?})` | trajectory with a dot per step (gradient descent) |
| `fig.point(x,y,{label?,color?})`, `fig.arrow([x,y],[x2,y2],{label?,color?})`, `fig.label(x,y,text,{anchor?})` | markers, vectors, annotations |
| `fig.ellipse(cx,cy,rx,ry,angleDeg?,{fill?,color?})` | ellipse in data units (covariances, Hessian level curves) |
| `fig.legend([{label,color?}], {x?,y?})` | legend (pixel position inside the figure) |

`color` is a series index (0..) or a CSS color token. Compute all math (function values, gradient steps,
eigenvectors) in `setup` from `ctx.props`: `props` holds the function parameters, learning rate, start point, steps.

Example, gradient descent on f(x,y) = a x^2 + b y^2 with its curvature (Hessian [[2a,0],[0,2b]]):

```js
Motion.scene({
  duration: 12,
  props: { title: "Gradient descent", xLabel: "w1", yLabel: "w2", eigen: "lambda", a: 1, b: 4, lr: 0.1, steps: 14, start: [-2.5, 1.5] },
  setup(ctx) {
    const P = ctx.props, V = Motion.visual;
    const f = (x, y) => P.a * x * x + P.b * y * y;
    const fig = Motion.draw.figure(ctx.root, { name: "loss surface", x: 120, y: 200, w: ctx.W - 240, h: ctx.H - 320 });
    const ax = fig.axes({ xRange: [-3, 3], yRange: [-2, 2], xLabel: P.xLabel, yLabel: P.yLabel });
    const pts = [P.start];
    for (let i = 0; i < P.steps; i++) { const [x, y] = pts[i]; pts.push([x - P.lr * 2 * P.a * x, y - P.lr * 2 * P.b * y]); }
    return {
      title: V.title(ctx.root, { name: "title", x: 120, y: 60, w: ctx.W - 240, text: P.title }),
      ax,
      surface: fig.contour(f, { levels: 7 }),
      descent: fig.path(pts, { arrows: true }),
      curvature: fig.ellipse(0, 0, 1 / Math.sqrt(P.a), 1 / Math.sqrt(P.b), 0, { fill: true }),
      v1: fig.arrow([0, 0], [1, 0], { label: P.eigen + "1 = " + 2 * P.a, color: 1 }),
      v2: fig.arrow([0, 0], [0, 1], { label: P.eigen + "2 = " + 2 * P.b, color: 2 })
    };
  },
  render(ctx, s) {
    s.title.update(ctx.seg(0, 0.1));
    s.ax.update(ctx.seg(0.05, 0.15));
    s.surface.update(ctx.seg(0.15, 0.4));
    s.descent.update(ctx.seg(0.4, 0.75));
    s.curvature.update(ctx.seg(0.75, 0.88));
    s.v1.update(ctx.seg(0.85, 0.93));
    s.v2.update(ctx.seg(0.9, 0.98));
  }
});
```

### Things you draw yourself

Prefer the visuals above, then `Motion.draw`. When you must draw something else by hand (a diagram, shapes, an animated figure)
build it in `setup` as ONE wrapper element placed with `left`/`top` (`position:absolute`) directly in
`ctx.root`, put its pieces inside as direct children, and register it:
`const fig = Motion.component(wrapper, { name: "flow diagram" })`. The app then lists the wrapper as one
component (it can be moved, resized and kept inside the margins as a whole, background and border
included) with each direct child as a part the user can also fine-tune. Rules:
- Keep related shapes inside ONE wrapper instead of many loose elements in the root. Loose elements are
  still found, but they are listed as unnamed "custom" items.
- Animate with `transform`, `opacity`, `left`/`top` or SVG attributes. NEVER set the CSS properties
  `translate` or `scale` (the app owns them for the user's moves and sizes), and do not rewrite an element's
  whole `style` or `class` from `render` if you can set single properties instead.
- Everything is created in `setup`; `render` only updates what exists.

Mind map = several `block`s + `link`s between them. Create blocks first, then links (`from`/`to` take
the block objects). Reveal blocks and links in order with `seg`/`stagger`.

Helpers: `Motion.series(i)` brand series colors, `Motion.ease`, `Motion.clamp01`, `Motion.lerp`.
CSS variables available: `--bg --surface --text --muted --accent --accent-text --blue --cyan --coral --graphite --grey --grey-light --black
--r-sm --r-md --r-lg --r-xl --r-pill --font-heading --font-body --stroke`.

### Style guide (3Blue1Brown-like, Vlamaz brand)

Dark calm background, one idea per clip, generous spacing, big readable type (titles 72-110px,
body 36-48px on a 1080p-wide canvas), animate things in the order the presenter says them,
highlight the key word in accent with `*stars*`, never crowd the canvas, leave the last ~10% of
the clip still so the viewer can read.
