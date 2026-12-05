/* Right column: audit tail — event rows, filter chips, truncated hashes.
 * CSF (html-vite); classes from ui/style.css, synthetic hash-chain events. */

export default {
  title: "Right column/Audit tail",
  argTypes: {
    pressed: {
      control: { type: "multi-select" },
      options: [
        "portfolio.seeded",
        "run.started",
        "gate.l1",
        "approval.created",
      ],
    },
  },
  parameters: { layout: "padded" },
};

const CID = "run_1796418300000_9f2a7b1c4e8d0f36a5b2c1d4e7f80912";
const CID_SHORT = "run_179641…80912";

const EVENTS = [
  {
    seq: 1,
    kind: "portfolio.seeded",
    cid: "seed_verified-shock",
    short: "seed_verif…-shock",
  },
  { seq: 2, kind: "run.started", cid: CID, short: CID_SHORT },
  { seq: 3, kind: "gate.l1", cid: CID, short: CID_SHORT },
  { seq: 4, kind: "gate.l2", cid: CID, short: CID_SHORT },
  { seq: 5, kind: "approval.created", cid: CID, short: CID_SHORT },
  {
    seq: 6,
    kind: "run.finished",
    cid: CID,
    short: CID_SHORT,
    code: "PENDING_HUMAN_APPROVAL",
    tone: "amber",
  },
];

const auditRow = (e) => `
<div class="audit-row">
  <span class="seq mono">${e.seq}</span>
  <span class="kind">${e.kind}</span>
  <span class="cid" title="${e.cid}">${e.short}</span>
  <button class="copy-btn" type="button" aria-label="copy full correlation id ${e.cid}" title="${e.cid}">copy</button>
  ${e.code ? `<span class="code ${e.tone}">${e.code}</span>` : ""}
</div>`;

const chips = (pressed = []) => `
<div class="audit-chips" role="group" aria-label="filter audit events by kind">
  <button class="audit-chip" type="button" aria-pressed="${
  pressed.length === 0
}">ALL</button>
  ${
  [...new Set(EVENTS.map((e) => e.kind))].map((k) =>
    `<button class="audit-chip" type="button" data-kind="${k}" aria-pressed="${
      pressed.includes(k)
    }">${k}</button>`
  ).join("")
}
</div>`;

const panel = (inner) => `
<div style="max-width: 400px">
  <div class="panel"><h2>Audit tail <span class="muted">append-only · hash-chained</span></h2>
    ${inner}
  </div>
</div>`;

export const Tail = {
  render: ({ pressed = [] }) =>
    panel(
      chips(pressed) +
        `<div class="audit mono">${
          (pressed.length
            ? EVENTS.filter((e) => pressed.includes(e.kind))
            : EVENTS).map(auditRow).join("")
        }</div>`,
    ),
  args: { pressed: [] },
};

export const SingleRow = {
  name: "Audit row",
  render: () => panel(`<div class="audit mono">${auditRow(EVENTS[5])}</div>`),
};

export const FilterChips = {
  name: "Filter chips (one kind selected)",
  render: () =>
    panel(
      chips(["gate.l1"]) +
        `<div class="audit mono">${auditRow(EVENTS[2])}</div>`,
    ),
};

export const Empty = {
  render: () =>
    panel(
      '<div class="audit mono"><div class="empty-state">No activity yet. Every check and decision is recorded here, and entries can&#39;t be edited or removed.</div></div>',
    ),
};

export const NoMatches = {
  name: "Filtered to nothing",
  render: () =>
    panel(
      chips(["approval.created"]) +
        '<div class="audit mono"><div class="empty-state">No entries of the selected kinds. Clear a filter to see the rest.</div></div>',
    ),
};
