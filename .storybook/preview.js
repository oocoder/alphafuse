/**
 * Storybook preview for the alphafuse ui/ layer.
 *
 * ui/style.css is the SINGLE source of design tokens: it is imported verbatim here and no
 * token is ever redeclared. It styles `html, body` with `--bg`, `--text` and `--sans`, which
 * is what gives the Storybook canvas the app's dark background and typography.
 */
import "../ui/style.css";

/**
 * Reproduce the body-level state the app's CSS depends on.
 *
 * ui/style.css re-points the live fuse colour from the BODY, not from the component:
 *     body:has(#fuse-light.amber) { --fuse: var(--fuse-amber); }
 *     body:has(#fuse-light.red)   { --fuse: var(--fuse-red); }
 *
 * In the real app that `#fuse-light` element is always present. In isolation it is not, so
 * every `var(--fuse)` consumer (`.fuse-panel`, the topbar wire) would render green whatever
 * the story shows. This decorator inserts a hidden `#fuse-light` carrying the tone —
 * `hidden` keeps it invisible while `:has()` still matches it.
 *
 * Tone resolution order: `args.fuseState` -> `parameters.fuseState` -> "green".
 * A story that renders the real `#fuse-light` itself (the fuse-light stories) gets no marker,
 * because duplicating the id would be invalid markup — its own element drives the selector.
 */
const FUSE_MARKER_ID = "sb-fuse-state-marker";

function applyFuseState(root, context) {
  document.getElementById(FUSE_MARKER_ID)?.remove();
  if (root.querySelector("#fuse-light")) return;

  const tone = context.args?.fuseState ?? context.parameters?.fuseState ??
    "green";
  const marker = document.createElement("div");
  marker.id = FUSE_MARKER_ID;
  marker.hidden = true;
  // the app's selector keys on `#fuse-light`, so the hidden marker must carry that id
  const light = document.createElement("div");
  light.id = "fuse-light";
  light.className = "fuse-light " + tone;
  marker.appendChild(light);
  document.body.appendChild(marker);
}

/** @type { import('@storybook/html-vite').Preview } */
const preview = {
  decorators: [
    (story, context) => {
      const wrap = document.createElement("div");
      wrap.style.padding = "24px";
      const rendered = story();
      if (typeof rendered === "string") wrap.innerHTML = rendered;
      else wrap.appendChild(rendered);
      applyFuseState(wrap, context);
      return wrap;
    },
  ],
  parameters: {
    layout: "fullscreen",
    // ui/style.css owns the canvas background; a backgrounds addon value would duplicate --bg
    backgrounds: { disable: true },
  },
};

export default preview;
