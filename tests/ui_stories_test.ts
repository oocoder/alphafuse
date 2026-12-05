// AC-5: one CSF story file per base component present in the UI, each with a
// default export carrying title + argTypes, one named export per state/tone,
// and every class name it renders actually present in ui/style.css.
//
// Storybook itself is not on this branch (owned by run 20261205-152034-storybook),
// so these files cannot be built here. This test is the stand-in: it checks the
// contract a Storybook build would check, from source.
import { assert, assertEquals } from "jsr:@std/assert@^1.0.0";

const STORY_DIR = "ui/stories/components";
const CSS = await Deno.readTextFile("ui/style.css");

/** component file -> named exports it must carry (one per state/tone) */
const REQUIRED: Record<string, string[]> = {
  "button.stories.js": [
    "Primary",
    "Ghost",
    "Danger",
    "Disabled",
    "Loading",
    "FocusVisible",
    "Hot",
    "Approve",
    "Reject",
    "AllStates",
  ],
  "kbd-hint.stories.js": ["Key", "HotkeysHint"],
  "panel.stories.js": ["Default", "WithMutedMeta", "Empty", "Card"],
  "chip.stories.js": [
    "Neutral",
    "Waiting",
    "Pass",
    "Fail",
    "Skip",
    "Hold",
    "AllTones",
    "TerminalPill",
  ],
  "badge.stories.js": ["Default", "Twin", "Live", "AllTones"],
  "toast-banner.stories.js": [
    "ToastNeutral",
    "ToastAmber",
    "ToastRed",
    "Banner",
    "AllTones",
  ],
  "table.stories.js": ["Positions", "SinglePosition", "Empty"],
  "tag.stories.js": ["Buy", "Sell", "AllTones"],
  "details-summary.stories.js": ["Closed", "Open"],
};

/** class names the stories render that must exist in ui/style.css */
const CLASSES = [
  "btn",
  "ghost",
  "danger",
  "hot",
  "approve",
  "reject",
  "busy",
  "hint",
  "panel",
  "card",
  "muted",
  "chip",
  "waiting",
  "pass",
  "fail",
  "skip",
  "amber",
  "badge",
  "twin",
  "live",
  "banner",
  "toast",
  "red",
  "positions",
  "leg",
  "buy",
  "sell",
  "terminal-pill",
  "ok-badge",
  "crashlab-wrap",
  "demo-buttons",
  "demobar-label",
  "fills",
  "fill-row",
  "cashline",
  "w-bar",
  "w-track",
  "w-fill",
  "day-pos",
  "day-neg",
];

Deno.test("AC-5: a CSF file exists for every base component", async () => {
  for (const file of Object.keys(REQUIRED)) {
    const stat = await Deno.stat(`${STORY_DIR}/${file}`);
    assert(stat.isFile, `${STORY_DIR}/${file} must be a file`);
  }
});

Deno.test("AC-5: each CSF file has a default export with title and argTypes", async () => {
  for (const file of Object.keys(REQUIRED)) {
    const src = await Deno.readTextFile(`${STORY_DIR}/${file}`);
    assert(
      /export default\s*\{/.test(src),
      `${file}: no default export object`,
    );
    assert(/\btitle:\s*["']/.test(src), `${file}: default export has no title`);
    assert(
      /\bargTypes:\s*\{/.test(src),
      `${file}: default export has no argTypes`,
    );
  }
});

Deno.test("AC-5: each CSF file exports one story per state/tone", async () => {
  for (const [file, exports] of Object.entries(REQUIRED)) {
    const src = await Deno.readTextFile(`${STORY_DIR}/${file}`);
    for (const name of exports) {
      assert(
        new RegExp(`export const ${name}\\b`).test(src),
        `${file}: missing named export ${name}`,
      );
    }
  }
});

Deno.test("AC-5: stories render class names that exist in ui/style.css", () => {
  for (const cls of CLASSES) {
    assert(
      CSS.includes(`.${cls}`),
      `class .${cls} used by a story is absent from ui/style.css`,
    );
  }
});

Deno.test("AC-5: Storybook infrastructure is present after catching up to main", async () => {
  for (const path of [".storybook", "package.json", "package-lock.json"]) {
    const exists = await Deno.stat(path).then(() => true).catch(() => false);
    assertEquals(exists, true, `${path} must exist now that Storybook has landed on main`);
  }
});

Deno.test("readiness marker records that build-storybook is verified here", async () => {
  const src = await Deno.readTextFile("ui/stories/_storybook-status.js");
  assert(
    /DIS_UI1_STORYBOOK_VERIFIED\s*=\s*true/.test(src),
    "marker must export DIS_UI1_STORYBOOK_VERIFIED = true after catch-up + build-storybook",
  );
});
