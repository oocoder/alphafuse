/**
 * F-2 UI — the reason component in ui/app.js.
 *
 * The browser bundle is a classic script (no modules, no build step), so the
 * pure render helpers are lifted out of the source by name and evaluated here.
 * That keeps the assertions on the real shipped code rather than on a copy:
 * if `renderReason` or `escapeHtml` is renamed or deleted, extraction fails.
 *
 * The rationale is UNVERIFIED model text: it must be escaped, labelled, and
 * clamped-with-expand when long; a missing one reads "no reason recorded".
 */

import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";

const APP_JS = await Deno.readTextFile(
  new URL("../ui/app.js", import.meta.url),
);

/** Source of one top-level `function NAME(...) {...}` declaration. */
function declarationOf(name: string): string {
  const start = APP_JS.indexOf(`function ${name}(`);
  assert(start >= 0, `ui/app.js has no function ${name}()`);
  let depth = 0;
  for (let i = APP_JS.indexOf("{", start); i < APP_JS.length; i++) {
    if (APP_JS[i] === "{") depth++;
    else if (APP_JS[i] === "}" && --depth === 0) {
      return APP_JS.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced braces in ${name}()`);
}

/** Source of one top-level `const NAME = ...;` declaration. */
function constantOf(name: string): string {
  const m = new RegExp(`^const ${name} = .*?;`, "m").exec(APP_JS);
  assert(m, `ui/app.js has no top-level const ${name}`);
  return m[0];
}

const reasonModule = new Function(
  [
    constantOf("REASON_LABEL"),
    constantOf("REASON_CLAMP_CHARS"),
    declarationOf("escapeHtml"),
    declarationOf("renderReason"),
    "return { escapeHtml, renderReason, REASON_LABEL, REASON_CLAMP_CHARS };",
  ].join("\n"),
)() as {
  escapeHtml: (s: unknown) => string;
  renderReason: (rationale: unknown) => string;
  REASON_LABEL: string;
  REASON_CLAMP_CHARS: number;
};

const { escapeHtml, renderReason, REASON_CLAMP_CHARS } = reasonModule;

const HOSTILE = `<img src=x onerror=alert(1)>"'&`;

Deno.test("AC-9 the escape helper neutralises a hostile payload", () => {
  const out = escapeHtml(HOSTILE);
  // The markup survives as readable text...
  assertStringIncludes(out, "&lt;img src=x onerror=alert(1)&gt;");
  assertEquals(out.endsWith("&quot;&#39;&amp;"), true);
  // ...and nothing that a parser could turn into an element or an attribute.
  assertEquals(/[<>"']/.test(out), false);
});

Deno.test("AC-9 a hostile rationale renders as escaped text only", () => {
  const html = renderReason(HOSTILE);
  assertEquals(html.includes("<img"), false);
  assertEquals(html.includes("onerror=alert(1)>"), false);
  assertStringIncludes(html, "&lt;img src=x onerror=alert(1)&gt;");
  // The only tags in the output are the component's own.
  const tags = [...html.matchAll(/<([a-z]+)/g)].map((m) => m[1]);
  assertEquals([...new Set(tags)].sort(), ["div"]);
});

Deno.test("AC-13 a normal reason is labelled unverified and not clamped", () => {
  const html = renderReason("Two publishers carried the cited guidance cut.");
  assertStringIncludes(html, 'class="reason"');
  assertStringIncludes(html, 'class="reason-label"');
  assertStringIncludes(html, "unverified");
  assertStringIncludes(html, "Two publishers carried the cited guidance cut.");
  assertEquals(html.includes("clamped"), false);
  assertEquals(html.includes("reason-toggle"), false);
});

Deno.test("AC-14 a long reason clamps and offers a real expand control", () => {
  const long = "x".repeat(REASON_CLAMP_CHARS + 1);
  const html = renderReason(long);
  assertStringIncludes(html, 'class="reason-text clamped"');
  assertStringIncludes(html, "<button");
  assertStringIncludes(html, 'class="reason-toggle"');
  assertStringIncludes(html, 'aria-expanded="false"');
  // Named in text, not by icon or colour alone.
  assertStringIncludes(html, "show more");
});

Deno.test("AC-7 a missing or legacy reason reads 'no reason recorded'", () => {
  for (const absent of [null, undefined, "", "   ", 42]) {
    const html = renderReason(absent);
    assertStringIncludes(html, 'class="reason legacy"');
    assertStringIncludes(html, "no reason recorded");
    assertEquals(html.includes("reason-toggle"), false);
  }
});

Deno.test("AC-13 the reason is rendered on candidate, pending and lab surfaces", () => {
  // Each call site passes the carried field through the one helper.
  for (
    const site of [
      /renderRouting[\s\S]*?renderReason\(/,
      /renderPending[\s\S]*?renderReason\(/,
      /renderLabReport[\s\S]*?renderReason\(/,
    ]
  ) assert(site.test(APP_JS), `no renderReason() call in ${site}`);
  // The no_action card shows the model's reason instead of a hardcoded sentence.
  assert(
    /proposal[\s\S]{0,80}rationale/.test(APP_JS),
    "no_action card drops the reason",
  );
});

Deno.test("the reason is never innerHTML'd raw", () => {
  const body = declarationOf("renderReason");
  assert(
    /escapeHtml\(/.test(body),
    "renderReason() must route the untrusted text through escapeHtml()",
  );
});
