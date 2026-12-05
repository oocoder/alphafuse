/** Static checks over the CSF story files for the shell and side columns (AC-12).
 *
 * Storybook itself is not on this branch (its infrastructure lands on the
 * sibling "Add Storybook" PR), so `build-storybook` cannot run here. What *is*
 * verifiable without that infrastructure is everything a story file promises:
 * it parses as an ES module, it exports a CSF default meta with a `title` and
 * `argTypes`, it exports the named stories the acceptance criteria enumerate,
 * every story renders to HTML, and every class name that HTML uses actually
 * exists in ui/style.css. That last check is the one that catches the real
 * failure mode: a story drifting away from the stylesheet it documents.
 */

const UI = new URL("../", import.meta.url);

/** The story coverage AC-12 enumerates, per area. */
const REQUIRED: Record<string, string[]> = {
  "shell/Shell.stories.js": [
    "TopBar",
    "ServiceBadges",
    "BannerTones",
    "DemoBar",
  ],
  "portfolio/LeftColumn.stories.js": [
    "FusePanelGreen",
    "FusePanelAmber",
    "FusePanelRed",
    "PositionsTable",
    "PositionsEmpty",
    "PositionsLoading",
    "FillsWithRows",
    "FillsEmpty",
  ],
  "approvals/PendingApproval.stories.js": ["Normal", "InFlight", "Empty"],
  "audit/AuditTail.stories.js": ["SingleRow", "FilterChips", "Tail"],
};

type Story = { render?: (args: Record<string, unknown>) => unknown; args?: Record<string, unknown> };
type Meta = { title?: unknown; argTypes?: unknown };

async function load(file: string) {
  const mod = await import(new URL(`stories/${file}`, UI).href) as Record<string, unknown>;
  return mod;
}

/** Class tokens used in a chunk of story HTML, with `${...}` holes removed. */
function classesIn(html: string): Set<string> {
  const out = new Set<string>();
  for (const m of html.matchAll(/class="([^"]*)"/g)) {
    for (const tok of m[1].replace(/\$\{[^}]*\}/g, " ").split(/\s+/)) {
      if (tok && /^[a-z][a-z0-9-]*$/.test(tok)) out.add(tok);
    }
  }
  return out;
}

const css = await Deno.readTextFile(new URL("style.css", UI));
/** Class names the stylesheet defines, plus ids the story markup legitimately reuses. */
const defined = new Set([...css.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)].map((m) => m[1]));

for (const [file, stories] of Object.entries(REQUIRED)) {
  Deno.test(`${file} — CSF meta: title + argTypes`, async () => {
    const mod = await load(file);
    const meta = mod.default as Meta | undefined;
    if (!meta) throw new Error(`${file}: no default export (CSF meta)`);
    if (typeof meta.title !== "string" || !meta.title) {
      throw new Error(`${file}: meta.title must be a non-empty string`);
    }
    if (!meta.argTypes || typeof meta.argTypes !== "object") {
      throw new Error(`${file}: meta.argTypes must be an object`);
    }
    if (Object.keys(meta.argTypes as object).length === 0) {
      throw new Error(`${file}: meta.argTypes must declare at least one control`);
    }
  });

  Deno.test(`${file} — required stories render HTML`, async () => {
    const mod = await load(file);
    for (const name of stories) {
      const story = mod[name] as Story | undefined;
      if (!story) throw new Error(`${file}: missing named export ${name}`);
      if (typeof story.render !== "function") {
        throw new Error(`${file}: story ${name} has no render()`);
      }
      const html = story.render(story.args ?? {});
      if (typeof html !== "string" || html.trim() === "") {
        throw new Error(`${file}: story ${name} rendered no HTML`);
      }
    }
  });

  Deno.test(`${file} — story classes exist in ui/style.css`, async () => {
    const mod = await load(file);
    const unknown = new Set<string>();
    for (const name of stories) {
      const story = mod[name] as Story;
      for (const cls of classesIn(story.render!(story.args ?? {}) as string)) {
        if (!defined.has(cls)) unknown.add(cls);
      }
    }
    if (unknown.size) {
      throw new Error(`${file}: class names not in ui/style.css: ${[...unknown].sort().join(", ")}`);
    }
  });
}

// NOTE (integrate): W-2 also asserted that no Storybook infrastructure
// (package.json, lockfile, .storybook/) existed, because this ticket must not
// add it. That guard was true in the isolated worktree but is false against the
// base branch, where the sibling "Add Storybook" PR has since landed — the
// assertion would fail for the right reason on the wrong subject. Ownership of
// Storybook infra is enforced by review of this change's diff, not by a
// filesystem probe, so the guard is removed rather than inverted.
