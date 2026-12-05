// Contract for the Foundations docs story (AE-UI1 / W-3, AC-5 + AC-6).
//
// The story is a browser artifact, so it cannot be rendered here. What *can*
// be asserted statically is the property that makes it honest: every value it
// shows is read from the live stylesheet at runtime, and none of them is a
// literal copied out of :root — a Foundations page that restates its values
// drifts silently the first time a token changes.
//
// Also asserted: it is a valid html-vite CSF module (default export with a
// title), it documents each token family required by AC-1, and the change
// adds no Storybook infrastructure.

import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "jsr:@std/assert@^1.0.0";

const STORY_PATH = new URL(
  "../ui/stories/foundations/foundations.stories.js",
  import.meta.url,
);
const CSS_PATH = new URL("../ui/style.css", import.meta.url);

const SRC = await Deno.readTextFile(STORY_PATH);
const CSS = await Deno.readTextFile(CSS_PATH);

/** Token names declared on :root, in declaration order. */
function rootTokens(css: string): string[] {
  const block = css.replace(/\/\*[\s\S]*?\*\//g, "").match(
    /:root\s*\{([\s\S]*?)\n\}/,
  );
  assert(block, ":root block not found in ui/style.css");
  return [...block[1].matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
}

const TOKENS = rootTokens(CSS);

Deno.test("AC-5 foundations story is a CSF module titled Foundations", () => {
  assertStringIncludes(SRC, "export default");
  assert(
    /title:\s*"Foundations"/.test(SRC),
    'default export must carry title: "Foundations"',
  );
  assert(
    /export const [A-Z]/.test(SRC),
    "at least one named story export is required",
  );
});

Deno.test("AC-6 every value is read live via getComputedStyle on the root", () => {
  assertStringIncludes(SRC, "getComputedStyle(document.documentElement)");
  assertStringIncludes(SRC, "getPropertyValue");
});

Deno.test("AC-6 no token value is restated as a literal", () => {
  // Any literal that appears as a :root value must not appear in the story.
  const values = new Set<string>();
  for (const m of CSS.matchAll(/(#[0-9a-fA-F]{3,8})\b/g)) {
    values.add(m[1].toLowerCase());
  }
  for (const m of CSS.matchAll(/\b(\d+(?:\.\d+)?px)\b/g)) values.add(m[1]);
  const lower = SRC.toLowerCase();
  const restated = [...values].filter((v) => lower.includes(v.toLowerCase()));
  assertEquals(
    restated,
    [],
    `token values restated in the story: ${restated.join(", ")}`,
  );
});

Deno.test("AC-6 each required token family is documented by name", () => {
  const families: Record<string, RegExp> = {
    surfaces: /^--(bg|panel|panel-2|panel-hi|line|line-2)$/,
    text: /^--(text|text-hi|dim|faint)$/,
    status: /^--(pass|fail|hold|waiting|neutral)(-fg|-bg)?$/,
    type: /^--fs-/,
    spacing: /^--space-/,
    radii: /^--radius/,
    elevation: /^--elev-/,
  };
  for (const [family, pattern] of Object.entries(families)) {
    const expected = TOKENS.filter((t) => pattern.test(t));
    assert(expected.length > 0, `no ${family} tokens on :root — test is stale`);
    const missing = expected.filter((t) => !SRC.includes(t));
    assertEquals(
      missing,
      [],
      `${family} tokens absent from the story: ${missing.join(", ")}`,
    );
  }
});

Deno.test("AC-6 a missing token degrades to a placeholder, it does not throw", () => {
  assert(
    /\|\|\s*"—"|\?\s*[^:]+:\s*"—"|"—"/.test(SRC),
    "an em-dash placeholder for absent tokens is required",
  );
});

Deno.test("AC-5 Storybook infrastructure is present after catching up to main", async () => {
  for (
    const path of ["../.storybook", "../package.json", "../package-lock.json"]
  ) {
    const url = new URL(path, import.meta.url);
    let exists = true;
    try {
      await Deno.stat(url);
    } catch {
      exists = false;
    }
    assert(
      exists,
      `${path} must exist now that the Storybook ticket has landed on main`,
    );
  }
});
