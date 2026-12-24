import { FONT_CSS, KATEX_CSS } from "./assets.generated";

/** Base CSS injected by the SDK. Fonts and KaTeX are embedded (clips have no network). */
export const BASE_CSS =
  FONT_CSS +
  KATEX_CSS +
  `
*{box-sizing:border-box}
#mo-root{background:var(--bg);color:var(--text);font-family:var(--font-body);-webkit-font-smoothing:antialiased}
.mo-abs{position:absolute}
.mo-camera{border:var(--cam-border-width,var(--stroke)) solid var(--cam-border-color,var(--accent));border-radius:var(--cam-radius,var(--r-xl));overflow:hidden;z-index:99999;background:rgba(255,255,255,.04);box-shadow:0 0 0 1px rgba(0,0,0,.4)}
.mo-heading{font-family:var(--font-heading);font-weight:800;line-height:1.05;letter-spacing:-.01em}
.mo-hl{color:var(--accent)}
.mo-math .katex{color:inherit}
.mo-dim [data-mo-c]:not(.mo-focus):not(.mo-anc){filter:opacity(.22)}
`;
