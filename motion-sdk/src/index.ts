import { clamp01, ease, lerp, seg, stagger } from "./ease";
import { cameraAt, scene } from "./runtime";
import { getStyle, series } from "./theme";
import { applyAnimate, overrideOpts, register, registerElement } from "./components";
import * as v from "./visuals";

/** Every visual becomes a Component: it gets an id, can be listed, highlighted, picked and moved. */
function tracked<O extends { name?: string }, R extends v.Visual>(type: string, fn: (parent: HTMLElement, o: O) => R): (parent: HTMLElement, o: O) => R {
  return (parent, o) => {
    // the user's text / font size / block size (props._style) go into the visual's own options
    const vis = fn(parent, overrideOpts(type, o ?? ({} as O)));
    applyAnimate(type, o ?? {}, vis);
    register(type, (o ?? {}) as Record<string, unknown>, vis);
    return vis;
  };
}

export const Motion = {
  scene,
  ease,
  seg,
  stagger,
  clamp01,
  lerp,
  cameraAt,
  series,
  style: getStyle,
  /**
   * Makes an element the clip draws itself a component the user can select and move. With two or more
   * children it becomes a figure: the element is the parent and each child a part. Returns the element.
   */
  component<E extends HTMLElement>(el: E, opts: { name?: string; parts?: boolean } = {}): E {
    registerElement(el, opts);
    return el;
  },
  visual: {
    text: tracked("text", v.text),
    title: tracked("title", v.title),
    bullets: tracked("bullets", v.bullets),
    table: tracked("table", v.table),
    bar: tracked("bar", v.bar),
    line: tracked("line", v.line),
    scatter: tracked("scatter", v.scatter),
    matrix: tracked("matrix", v.matrix),
    neural: tracked("neural", v.neural),
    tokens: tracked("tokens", v.tokens),
    block: tracked("block", v.block),
    link: tracked("link", v.link),
    math: tracked("math", v.math),
  },
};

export type { Ctx, SceneDef, CameraKey, CameraRect, CameraFade, MotionConfig, MotionHandle } from "./runtime";
export type { Visual } from "./visuals";

(globalThis as unknown as { Motion: typeof Motion }).Motion = Motion;
