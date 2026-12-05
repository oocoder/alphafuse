// Badge — the provenance pills in the header (#badges), rendered by ui/app.js.

const badge = ({ tone = "twin", label = "TWIN", text = "offline" }) => {
  const mod = tone === "base" ? "" : ` ${tone}`;
  return `<span class="badge${mod}"><b>${label}</b> ${text}</span>`;
};

export default {
  title: "Base/Badge",
  render: (args) => `<div class="badges">${badge(args)}</div>`,
  argTypes: {
    tone: {
      control: { type: "radio" },
      options: ["base", "twin", "live"],
      description: "modifier on .badge",
    },
    label: { control: "text" },
    text: { control: "text" },
  },
  args: { tone: "twin", label: "TWIN", text: "offline" },
};

export const Default = {
  args: { tone: "base", label: "PRICES", text: "cached" },
};

export const Twin = { args: { tone: "twin", label: "TWIN", text: "offline" } };

export const Live = {
  args: { tone: "live", label: "LIVE", text: "sponsor-adapter" },
};

export const AllTones = {
  render: () =>
    `<div class="badges">${
      badge({ tone: "base", label: "PRICES", text: "cached" }) +
      badge({ tone: "twin", label: "TWIN", text: "offline" }) +
      badge({ tone: "live", label: "LIVE", text: "sponsor-adapter" })
    }</div>`,
};
