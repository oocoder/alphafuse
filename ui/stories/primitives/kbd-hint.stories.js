/**
 * Keycap and hint — `kbd` and `.hint`.
 *
 * Both come straight from `ui/index.html` line 28:
 *     `<span class="hint">hotkeys: <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> · reset <kbd>R</kbd></span>`
 * `.hint` is the right-aligned demobar caption; `kbd` is the keycap inside it. Static markup,
 * no state, no data.
 */

export default {
  title: "Primitives/Kbd and hint",
  tags: ["autodocs"],
  render: ({ text, keys }) => {
    const el = document.createElement("span");
    el.className = "hint";
    const caps = String(keys)
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean)
      .map((k) => `<kbd>${k}</kbd>`)
      .join(" ");
    el.innerHTML = `${text}${caps ? " " + caps : ""}`;
    return el;
  },
  argTypes: {
    text: { control: "text", description: "Leading caption copy." },
    keys: {
      control: "text",
      description: "Comma-separated keycaps rendered as `kbd` elements.",
    },
  },
  args: { text: "hotkeys:", keys: "1, 2, 3" },
};

export const Hint = {
  parameters: {
    docs: {
      description: {
        story: "`.hint` with three keycaps, as the demobar shows it.",
      },
    },
  },
};

export const SingleKey = {
  name: "Single key",
  args: { text: "reset", keys: "R" },
  parameters: {
    docs: { description: { story: "One `kbd` keycap beside its label." } },
  },
};

export const DemobarHint = {
  name: "Demobar hint (verbatim)",
  argTypes: {
    text: { table: { disable: true } },
    keys: { table: { disable: true } },
  },
  render: () => {
    const el = document.createElement("span");
    el.className = "hint";
    el.innerHTML =
      "hotkeys: <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> · reset <kbd>R</kbd>";
    return el;
  },
  parameters: {
    docs: {
      description: {
        story: "The exact markup in `ui/index.html`, for comparison.",
      },
    },
  },
};
