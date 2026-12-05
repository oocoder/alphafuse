// kbd / .hint — the hotkeys line in #demobar (ui/index.html).

export default {
  title: "Base/Kbd & hint",
  argTypes: {
    keys: {
      control: "text",
      description: "space-separated key labels rendered as <kbd>",
    },
    resetKey: { control: "text" },
  },
  args: { keys: "1 2 3", resetKey: "R" },
};

export const Key = {
  argTypes: { label: { control: "text" } },
  args: { label: "R" },
  render: ({ label }) => `<kbd>${label}</kbd>`,
};

export const HotkeysHint = {
  render: ({ keys, resetKey }) => `
    <span class="hint">hotkeys: ${
    keys.trim().split(/\s+/).map((k) => `<kbd>${k}</kbd>`).join(" ")
  } · reset <kbd>${resetKey}</kbd></span>`,
};
