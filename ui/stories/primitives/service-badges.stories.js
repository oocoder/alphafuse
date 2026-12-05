/**
 * Service badges — `.badge`, `.badge.twin`, `.badge.live`.
 *
 * Markup is what `ui/app.js` `renderBadges()` emits into `#badges`:
 *     `<span class="badge ${prov}">${NAME} <b>${PROV}</b></span>`
 * where `prov` is the provenance of the service for the last run and `NAME` comes from the
 * `{ search, llm, market, audit, memory }` label map. Values below are synthetic.
 */

const SERVICE_NAMES = {
  search: "SEARCH",
  llm: "LLM",
  market: "MARKET",
  audit: "AUDIT",
  memory: "MEMORY",
};

/** One badge, composed exactly as renderBadges() composes it. */
function badge({ service, provenance }) {
  const el = document.createElement("span");
  el.className = "badge " + provenance;
  el.innerHTML = `${SERVICE_NAMES[service] || service.toUpperCase()} <b>${
    String(provenance).toUpperCase()
  }</b>`;
  return el;
}

export default {
  title: "Primitives/Service badges",
  tags: ["autodocs"],
  render: badge,
  argTypes: {
    service: {
      control: { type: "select" },
      options: Object.keys(SERVICE_NAMES),
      description: "Service whose provenance the badge reports.",
    },
    provenance: {
      control: { type: "radio" },
      options: ["live", "twin"],
      description:
        "`.badge.live` (green value) vs `.badge.twin` (dimmed value) — an unknown provenance falls back to the bare `.badge`.",
    },
  },
  args: { service: "search", provenance: "live" },
};

export const Live = {
  args: { service: "market", provenance: "live" },
  parameters: {
    docs: { description: { story: "A service answered from the real thing." } },
  },
};

export const Twin = {
  args: { service: "llm", provenance: "twin" },
  parameters: {
    docs: {
      description: { story: "A service answered from its offline twin." },
    },
  },
};

export const Row = {
  name: "Badge row (in context)",
  argTypes: {
    service: { table: { disable: true } },
    provenance: { table: { disable: true } },
  },
  render: () => {
    const wrap = document.createElement("div");
    wrap.className = "header-right";
    wrap.innerHTML = `
      <div id="badges" class="badges" title="service provenance for the last run">
        <span class="badge live">SEARCH <b>LIVE</b></span>
        <span class="badge twin">LLM <b>TWIN</b></span>
        <span class="badge live">MARKET <b>LIVE</b></span>
        <span class="badge live">AUDIT <b>LIVE</b></span>
        <span class="badge twin">MEMORY <b>TWIN</b></span>
      </div>`;
    return wrap;
  },
  parameters: {
    docs: {
      description: {
        story:
          "The `#badges` row in the topbar's `.header-right` column, as a mixed live/twin run leaves it.",
      },
    },
  },
};
