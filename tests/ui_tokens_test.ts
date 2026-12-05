// Token-layer contract for ui/style.css (AE-UI1 / W-1).
//
// Three things are asserted, all statically from the stylesheet:
//   AC-1  every required token family is declared on :root
//   AC-2  no rule outside :root carries a raw colour literal, and the base
//         components spend no raw px on spacing, radii or type
//   AC-3  every status foreground/background pair clears WCAG 2.1 AA
//
// The px rule is deliberately scoped to spacing-ish properties on the base
// components this ticket owns: intrinsic geometry (the fuse light's diameter,
// a chip's height, a spinner's size) is a dimension, not a spacing decision,
// and centre-stage / shell selectors belong to sibling tickets.

import { assert, assertEquals } from "jsr:@std/assert@^1.0.0";

const CSS = await Deno.readTextFile(
  new URL("../ui/style.css", import.meta.url),
);

// ---------------------------------------------------------------- css parsing

type Rule = { selector: string; body: string };

/** Flat top-level rules; at-rule bodies are flattened in with their own rules. */
function rules(css: string): Rule[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  let depth = 0, start = 0, selStart = 0;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        const selector = stripped.slice(selStart, start).trim();
        const body = stripped.slice(start + 1, i);
        if (selector.startsWith("@")) out.push(...rules(body));
        else out.push({ selector, body });
        selStart = i + 1;
      }
    }
  }
  return out;
}

const ALL = rules(CSS);
const ROOT = ALL.filter((r) => r.selector === ":root");
const NON_ROOT = ALL.filter((r) => r.selector !== ":root");

function declarations(body: string): [string, string][] {
  return body.split(";").map((d) => d.trim()).filter(Boolean).flatMap((d) => {
    const i = d.indexOf(":");
    return i < 0
      ? []
      : [[d.slice(0, i).trim(), d.slice(i + 1).trim()] as [string, string]];
  });
}

const tokens = new Map<string, string>();
for (const r of ROOT) {
  for (const [k, v] of declarations(r.body)) {
    if (k.startsWith("--")) tokens.set(k, v);
  }
}

/** Resolve a token through var() chains down to a literal. */
function resolve(name: string, seen = new Set<string>()): string {
  const raw = tokens.get(name);
  if (raw === undefined) {
    throw new Error(`token ${name} is not declared on :root`);
  }
  if (seen.has(name)) throw new Error(`token ${name} is circular`);
  seen.add(name);
  const m = raw.match(/^var\((--[\w-]+)\)$/);
  return m ? resolve(m[1], seen) : raw;
}

// -------------------------------------------------------------------- AC-1

const STATUSES = ["pass", "fail", "hold", "waiting", "neutral"];

Deno.test("AC-1: :root declares every required token family", () => {
  const required = [
    // spacing scale
    ...Array.from({ length: 10 }, (_, i) => `--space-${i + 1}`),
    // type scale
    "--fs-nano",
    "--fs-mini",
    "--fs-micro",
    "--fs-meta",
    "--fs-ui",
    "--fs-body",
    "--fs-lead",
    "--fs-stat",
    "--fs-ident",
    "--fs-figure",
    "--fs-code",
    "--fs-hero",
    // radii
    "--radius-xs",
    "--radius-in",
    "--radius",
    "--radius-pill",
    // elevation
    "--elev-0",
    "--elev-1",
    "--elev-2",
    // border
    "--border-hairline",
    "--border-hairline-2",
    "--stripe",
    // focus
    "--focus-ring",
    "--focus-offset",
    // motion
    "--motion",
    "--motion-duration",
    "--motion-ease",
    // decorative sheen (so .fuse-light::after holds no literal)
    "--sheen-border",
    "--sheen-1",
    "--sheen-2",
    // semantic status triples
    ...STATUSES.flatMap((
      s,
    ) => [`--${s}`, `--${s}-fg`, `--${s}-bg`, `--${s}-line`]),
  ];
  const missing = required.filter((t) => !tokens.has(t));
  assertEquals(missing, [], `tokens missing from :root: ${missing.join(", ")}`);
});

Deno.test("AC-1: the spacing scale is monotonic and even-aligned", () => {
  const px = Array.from({ length: 10 }, (_, i) => {
    const v = resolve(`--space-${i + 1}`);
    const m = v.match(/^(\d+)px$/);
    assert(m, `--space-${i + 1} must be a plain px length, got ${v}`);
    return Number(m![1]);
  });
  for (let i = 1; i < px.length; i++) {
    assert(px[i] > px[i - 1], `spacing scale not monotonic at step ${i + 1}`);
  }
  for (const v of px) {
    assertEquals(v % 2, 0, `spacing step ${v}px is not even-aligned`);
  }
});

Deno.test("AC-1: the focus ring is token-backed and the global rule uses it", () => {
  const rule = NON_ROOT.find((r) => r.selector === ":focus-visible");
  assert(rule, "a global :focus-visible rule must exist");
  const decls = new Map(declarations(rule!.body));
  assertEquals(decls.get("outline"), "var(--focus-ring)");
  assertEquals(decls.get("outline-offset"), "var(--focus-offset)");
  assert(
    /^\d+px solid var\(--[\w-]+\)$/.test(resolve("--focus-ring")),
    "--focus-ring must be <width> solid <colour token>",
  );
});

// -------------------------------------------------------------------- AC-2

const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(/;

Deno.test("AC-2: no rule outside :root carries a raw colour literal", () => {
  const offenders: string[] = [];
  for (const r of NON_ROOT) {
    for (const [prop, value] of declarations(r.body)) {
      if (COLOUR_LITERAL.test(value)) {
        offenders.push(`${r.selector} { ${prop}: ${value} }`);
      }
    }
  }
  assertEquals(
    offenders,
    [],
    `raw colour literals outside :root:\n${offenders.join("\n")}`,
  );
});

/** Base-component selectors owned by this ticket (AE-UI1). */
const OWNED = [
  /^:focus-visible$/,
  /^#demobar\b/,
  /^\.demobar-label$/,
  /^\.demo-buttons$/,
  /(^|,\s*)\.btn\b/,
  /(^|,\s*)kbd$/,
  /^\.hint$/,
  /(^|,\s*)\.panel\b/,
  /(^|,\s*)\.card\b/,
  /(^|,\s*)\.positions\b/,
  /^\.w-track$/,
  /^\.w-fill$/,
  /^\.cashline\b/,
  /^\.fills$/,
  /^\.fill-row$/,
  /(^|,\s*)\.leg\b/,
  /(^|,\s*)\.chips?\b/,
  /(^|,\s*)\.badge\b/,
  /^\.banner$/,
  /(^|,\s*)\.toast\b/,
  /(^|,\s*)\.ok-badge\b/,
  /(^|,\s*)\.terminal-pill\b/,
  /^#crashlab summary/,
];
const SPACING_PROPS =
  /^(padding|margin|gap|row-gap|column-gap|inset|top|right|bottom|left|border-radius|font-size|border(-(top|right|bottom|left))?-width)(-(top|right|bottom|left))?$/;
const RAW_PX = /(?<![\w-])(\d+(?:\.\d+)?)px/g;

Deno.test("AC-2: base components spend no raw px on spacing, radii or type", () => {
  const offenders: string[] = [];
  for (const r of NON_ROOT) {
    if (!OWNED.some((re) => re.test(r.selector))) continue;
    for (const [prop, value] of declarations(r.body)) {
      if (
        !SPACING_PROPS.test(prop) &&
        !/^border(-(top|right|bottom|left))?$/.test(prop)
      ) continue;
      for (const [, px] of value.matchAll(RAW_PX)) {
        if (px !== "1" && px !== "2") {
          offenders.push(`${r.selector} { ${prop}: ${value} }`);
        }
      }
    }
  }
  assertEquals(
    offenders,
    [],
    `raw px in base components:\n${offenders.join("\n")}`,
  );
});

Deno.test("AC-2: ui/app.js carries no colour literal", async () => {
  const js = await Deno.readTextFile(new URL("../ui/app.js", import.meta.url));
  const hits = js.split("\n").map((l, i) => [i + 1, l] as const)
    .filter(([, l]) => COLOUR_LITERAL.test(l))
    .map(([n, l]) => `${n}: ${l.trim().slice(0, 120)}`);
  assertEquals(hits, [], `colour literals in ui/app.js:\n${hits.join("\n")}`);
});

// -------------------------------------------------------------------- AC-3

const K = 1.055;
function channels(hex: string): number[] {
  const h = hex.trim().replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v * (1 / 255);
    return c <= 0.03928
      ? c * (1 / 12.92)
      : Math.pow((c + 0.055) * (1 / K), 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(fg: string, bg: string): number {
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a, b) + 0.05) * (1 / (Math.min(a, b) + 0.05));
}

export function pairs(): {
  label: string;
  fg: string;
  bg: string;
  ratio: number;
  min: number;
}[] {
  const surfaces = ["--bg", "--panel", "--panel-2", "--panel-hi"];
  const out: {
    label: string;
    fg: string;
    bg: string;
    ratio: number;
    min: number;
  }[] = [];
  const add = (label: string, fgTok: string, bgTok: string, min: number) => {
    const fg = resolve(fgTok), bg = resolve(bgTok);
    out.push({
      label: `${label} (${fgTok} on ${bgTok})`,
      fg,
      bg,
      ratio: contrast(fg, bg),
      min,
    });
  };
  for (const ink of ["--text-hi", "--text", "--dim", "--faint"]) {
    for (const s of surfaces) add("ink", ink, s, 4.5);
  }
  for (const s of STATUSES) {
    add("status text on panel", `--${s}-fg`, "--panel", 4.5);
    add("status text on page", `--${s}-fg`, "--bg", 4.5);
    add("status text on its tint", `--${s}-fg`, `--${s}-bg`, 4.5);
    add("status border on panel", `--${s}-line`, "--panel", 3.0);
    add("status tint vs panel", `--${s}-bg`, "--panel", 1.0);
  }
  add("focus ring on panel", "--accent", "--panel", 3.0);
  add("focus ring on page", "--accent", "--bg", 3.0);
  return out;
}

Deno.test("AC-3: every status and ink pair clears WCAG 2.1 AA", () => {
  const failures = pairs().filter((p) => p.ratio < p.min)
    .map((p) => `${p.label}: ${p.ratio.toFixed(2)}:1 < ${p.min}:1`);
  assertEquals(failures, [], `contrast failures:\n${failures.join("\n")}`);
});
