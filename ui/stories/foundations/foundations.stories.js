/**
 * Foundations — the token layer of ui/style.css, documented from itself.
 *
 * Every value on this page is read at runtime from
 * `getComputedStyle(document.documentElement)`. Nothing is restated as a
 * literal: if a token changes in ui/style.css, this page changes with it, and
 * if a token disappears the row stays and its value renders as an em dash.
 * That is deliberate — a Foundations page that hardcodes its own swatches is
 * a second source of truth, which is the problem this layer exists to remove.
 */

// ----------------------------------------------------------------- the tokens
// Names only. Values live in ui/style.css and are read live, below.

const SURFACES = [
  ["--bg", "page"],
  ["--panel", "panel"],
  ["--panel-2", "well, nested inside a panel"],
  ["--panel-hi", "hover"],
  ["--line", "hairline"],
  ["--line-2", "hairline, raised"],
];

const INK = [
  ["--text-hi", "headings, key figures"],
  ["--text", "body"],
  ["--dim", "secondary, muted meta"],
  ["--faint", "labels, trivia"],
  ["--accent", "interaction + in-flight"],
];

// Each status tone is a triple plus the border it is drawn with. Spelled out
// in full rather than composed from the tone name, so the page is greppable
// for a token name and a renamed token shows up as a missing row.
const STATUS = [
  {
    tone: "pass",
    note: "gate cleared",
    base: "--pass",
    fg: "--pass-fg",
    bg: "--pass-bg",
    line: "--pass-line",
  },
  {
    tone: "fail",
    note: "gate tripped",
    base: "--fail",
    fg: "--fail-fg",
    bg: "--fail-bg",
    line: "--fail-line",
  },
  {
    tone: "hold",
    note: "waiting on a human",
    base: "--hold",
    fg: "--hold-fg",
    bg: "--hold-bg",
    line: "--hold-line",
  },
  {
    tone: "waiting",
    note: "waiting on a gate",
    base: "--waiting",
    fg: "--waiting-fg",
    bg: "--waiting-bg",
    line: "--waiting-line",
  },
  {
    tone: "neutral",
    note: "no verdict",
    base: "--neutral",
    fg: "--neutral-fg",
    bg: "--neutral-bg",
    line: "--neutral-line",
  },
];

const TYPE = [
  ["--fs-nano", "keycaps, audit codes"],
  ["--fs-mini", "provenance pills"],
  ["--fs-micro", "labels, trivia"],
  ["--fs-meta", "secondary"],
  ["--fs-ui", "control labels"],
  ["--fs-body", "body"],
  ["--fs-lead", "evidence, key values"],
  ["--fs-stat", "cash line"],
  ["--fs-ident", "gate identifier on a chip"],
  ["--fs-figure", "stat figures"],
  ["--fs-code", "terminal code"],
  ["--fs-hero", "fuse state, candidate notional"],
];

const SPACING = [
  "--space-1",
  "--space-2",
  "--space-3",
  "--space-4",
  "--space-5",
  "--space-6",
  "--space-7",
  "--space-8",
  "--space-9",
  "--space-10",
];

const RADII = [
  ["--radius-xs", "keycaps, tags, bars"],
  ["--radius-in", "nested inside a panel"],
  ["--radius", "panels"],
  ["--radius-pill", "badges, terminal pills"],
];

const ELEVATION = [
  ["--elev-0", "flat: tags, badges"],
  ["--elev-1", "panels, buttons"],
  ["--elev-2", "lifted: toast, overlay"],
];

const MOTION = [
  ["--motion-duration", "transition length"],
  ["--motion-ease", "easing curve"],
  ["--focus-ring", ":focus-visible outline"],
  ["--focus-offset", "outline offset"],
  ["--track", "uppercase label tracking"],
];

// ------------------------------------------------------------- reading tokens

const MISSING = "—";

/** The live value of a token, or "" when it is not declared. */
function raw(name) {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

/** The value as shown to a reader: an em dash when the token is absent. */
function shown(name) {
  return raw(name) || MISSING;
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function section(title, note) {
  const wrap = el("section", "fx-section");
  wrap.append(el("h2", "fx-h2", title));
  if (note) wrap.append(el("p", "fx-note", note));
  return wrap;
}

/** name + live value, the label every row carries. */
function label(name) {
  const box = el("div", "fx-label");
  box.append(el("code", "fx-token", name), el("span", "fx-value", shown(name)));
  return box;
}

// ------------------------------------------------------------------- sections

function swatch(name, note) {
  const card = el("div", "fx-swatch");
  const chip = el("div", "fx-chip");
  // The sample is painted by the token itself, so an absent token paints
  // nothing rather than a stale colour.
  chip.style.background = `var(${name})`;
  card.append(chip, label(name));
  if (note) card.append(el("span", "fx-desc", note));
  return card;
}

function colorsSection() {
  const wrap = section(
    "Colors",
    "surfaces, ink, and the five status triples (base / -fg on panel / -bg tint)",
  );

  const surfaces = el("div", "fx-grid");
  for (const [name, note] of SURFACES) surfaces.append(swatch(name, note));
  wrap.append(el("h3", "fx-h3", "surfaces"), surfaces);

  const ink = el("div", "fx-grid");
  for (const [name, note] of INK) ink.append(swatch(name, note));
  wrap.append(el("h3", "fx-h3", "ink"), ink);

  wrap.append(el("h3", "fx-h3", "status"));
  for (const { tone, note, base, fg, bg, line } of STATUS) {
    const row = el("div", "fx-status");
    const head = el("div", "fx-status-head");
    head.append(el("b", "fx-status-name", tone), el("span", "fx-desc", note));
    row.append(head);

    const triple = el("div", "fx-grid");
    triple.append(swatch(base, "base ink"));
    triple.append(swatch(fg, "on panel"));
    triple.append(swatch(bg, "tint"));
    triple.append(swatch(line, "border"));

    // The pair as a component actually spends it: -fg on -bg, -line around.
    const sample = el("div", "fx-pair", "Aa gate verdict");
    sample.style.color = `var(${fg})`;
    sample.style.background = `var(${bg})`;
    sample.style.borderColor = `var(${line})`;
    row.append(triple, sample);
    wrap.append(row);
  }
  return wrap;
}

function typeSection() {
  const wrap = section(
    "Type",
    "one monospace scale; --track is the tracking on uppercase labels",
  );
  for (const [name, note] of TYPE) {
    const row = el("div", "fx-row");
    const sample = el("div", "fx-type-sample", "FUSE 1,204,330");
    sample.style.fontSize = `var(${name})`;
    row.append(label(name), sample, el("span", "fx-desc", note));
    wrap.append(row);
  }
  return wrap;
}

function spacingSection() {
  const wrap = section("Spacing", "--space-8 is the page gutter");
  for (const name of SPACING) {
    const row = el("div", "fx-row");
    const bar = el("div", "fx-bar");
    bar.style.width = `var(${name})`;
    row.append(label(name), bar);
    wrap.append(row);
  }
  return wrap;
}

function radiiSection() {
  const wrap = section("Radii", null);
  const grid = el("div", "fx-grid");
  for (const [name, note] of RADII) {
    const card = el("div", "fx-swatch");
    const box = el("div", "fx-radius");
    box.style.borderRadius = `var(${name})`;
    card.append(box, label(name), el("span", "fx-desc", note));
    grid.append(card);
  }
  wrap.append(grid);
  return wrap;
}

function elevationSection() {
  const wrap = section("Elevation", null);
  const grid = el("div", "fx-grid fx-grid-wide");
  for (const [name, note] of ELEVATION) {
    const card = el("div", "fx-swatch");
    const box = el("div", "fx-elev");
    box.style.boxShadow = `var(${name})`;
    card.append(box, label(name), el("span", "fx-desc", note));
    grid.append(card);
  }
  wrap.append(grid);
  return wrap;
}

function motionSection() {
  const wrap = section(
    "Motion & focus",
    "all transitions are disabled under prefers-reduced-motion",
  );
  for (const [name, note] of MOTION) {
    const row = el("div", "fx-row");
    row.append(label(name), el("span", "fx-desc", note));
    wrap.append(row);
  }
  return wrap;
}

// ---------------------------------------------------------------------- shell
// The page's own layout spends the tokens it documents, so it cannot drift
// from them either. No literal lengths or colours appear below.

const SHEET = `
.fx { font-family: var(--mono); color: var(--text); background: var(--bg);
      padding: var(--space-10); box-sizing: border-box; min-height: 100%; }
.fx * { box-sizing: border-box; }
.fx-title { font-size: var(--fs-figure); color: var(--text-hi); margin: 0 0 var(--space-2); }
.fx-sub { color: var(--dim); font-size: var(--fs-meta); margin: 0 0 var(--space-10); }
.fx-section { margin-bottom: var(--space-10); }
.fx-h2 { font-size: var(--fs-micro); letter-spacing: var(--track); text-transform: uppercase;
         color: var(--dim); margin: 0 0 var(--space-3); }
.fx-h3 { font-size: var(--fs-nano); letter-spacing: var(--track); text-transform: uppercase;
         color: var(--faint); margin: var(--space-5) 0 var(--space-3); font-weight: 500; }
.fx-note { color: var(--faint); font-size: var(--fs-micro); margin: 0 0 var(--space-4); }
.fx-grid { display: flex; flex-wrap: wrap; gap: var(--space-3); }
.fx-swatch { width: 11rem; background: var(--panel); border: var(--border-hairline);
             border-radius: var(--radius-in); padding: var(--space-3); }
.fx-grid-wide .fx-swatch { width: 14rem; }
.fx-chip { height: 2.5rem; border-radius: var(--radius-xs); border: var(--border-hairline-2); }
.fx-radius { height: 3.5rem; background: var(--panel-hi); border: var(--border-hairline-2); }
.fx-elev { height: 3.5rem; background: var(--panel); border: var(--border-hairline);
           border-radius: var(--radius-in); }
.fx-label { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2);
            margin-top: var(--space-2); }
.fx-token { font-size: var(--fs-micro); color: var(--text); }
.fx-value { font-size: var(--fs-nano); color: var(--accent); word-break: break-all; }
.fx-desc { display: block; font-size: var(--fs-nano); color: var(--faint); }
.fx-row { display: flex; align-items: center; gap: var(--space-5);
          padding: var(--space-2) 0; border-bottom: var(--border-hairline); }
.fx-row .fx-label { width: 18rem; flex: none; margin-top: 0; }
.fx-type-sample { color: var(--text-hi); line-height: 1.1; flex: 1; }
.fx-bar { height: var(--space-4); background: var(--accent); border-radius: var(--radius-xs); }
.fx-status { padding: var(--space-3) 0; border-bottom: var(--border-hairline); }
.fx-status-head { display: flex; align-items: baseline; gap: var(--space-3);
                  margin-bottom: var(--space-3); }
.fx-status-name { font-size: var(--fs-ui); color: var(--text-hi); letter-spacing: var(--track);
                  text-transform: uppercase; }
.fx-pair { display: inline-block; margin-top: var(--space-3); padding: var(--space-2) var(--space-5);
           border: var(--border-hairline); border-radius: var(--radius-in);
           font-size: var(--fs-body); }
`;

function page(sections) {
  const root = el("div", "fx");
  const style = el("style");
  style.textContent = SHEET;
  root.append(style);
  root.append(el("h1", "fx-title", "Foundations"));
  root.append(
    el(
      "p",
      "fx-sub",
      "live values, read from ui/style.css via getComputedStyle(document.documentElement)",
    ),
  );
  for (const build of sections) root.append(build());
  return root;
}

export default {
  title: "Foundations",
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "The ui/style.css token layer, rendered from its own live values. " +
          "A row whose value shows an em dash is a token that is no longer declared.",
      },
    },
  },
};

export const All = () =>
  page([
    colorsSection,
    typeSection,
    spacingSection,
    radiiSection,
    elevationSection,
    motionSection,
  ]);

export const Colors = () => page([colorsSection]);
export const Type = () => page([typeSection]);
export const Spacing = () => page([spacingSection]);
export const Radii = () => page([radiiSection]);
export const Elevation = () => page([elevationSection]);
export const MotionAndFocus = () => page([motionSection]);
