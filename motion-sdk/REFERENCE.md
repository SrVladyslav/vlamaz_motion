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

Every visual option object also takes an optional `name`: a short, unique, human label such as
`"loss chart"` or `"decoder block"`. ALWAYS pass it: the app lists each visual by that name so the user
can select it, move it and ask for changes to just that component. Never use the prop keys `_layout` or `_groups`
(reserved for the app's drag offsets and for the groups the user makes). A group is a named set of
visuals the user moves and resizes together; keep each visual's `name` stable so groups keep working.

### Things you draw yourself

Prefer the visuals above. When you must draw something custom (a diagram, shapes, an animated figure)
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
