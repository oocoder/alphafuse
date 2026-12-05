// Toast (#toast) and banner (#banner) — the two transient surfaces.
// .toast is position:fixed in the app; the stories keep that class untouched so
// the real elevation and translate land in the snapshot.

const toast = ({ tone = "base", text = "reset — session cleared" }) => {
  const mod = tone === "base" ? "" : ` ${tone}`;
  return `<div class="toast${mod}">${text}</div>`;
};

export default {
  title: "Base/Toast & banner",
  render: toast,
  argTypes: {
    tone: {
      control: { type: "radio" },
      options: ["base", "amber", "red"],
      description: "tone modifier on .toast",
    },
    text: { control: "text" },
  },
  args: { tone: "base", text: "reset — session cleared" },
};

export const ToastNeutral = {
  args: { tone: "base", text: "reset — session cleared" },
};

export const ToastAmber = {
  args: { tone: "amber", text: "L3 held — awaiting human approval" },
};

export const ToastRed = {
  args: { tone: "red", text: "L2 policy breach — trade blocked" },
};

export const Banner = {
  argTypes: { text: { control: "text" } },
  args: { text: "degraded: sponsor feed stale 8s" },
  render: ({ text }) => `<div class="banner">${text}</div>`,
};

export const AllTones = {
  render: () => `
    <div style="display:flex; flex-direction:column; gap:var(--space-5); align-items:flex-start">
      <div class="banner">degraded: sponsor feed stale 8s</div>
      <div style="position:relative; height:120px; width:100%">
        ${toast({ tone: "base", text: "reset — session cleared" })}
      </div>
      <div style="position:relative; height:120px; width:100%">
        ${toast({ tone: "amber", text: "L3 held — awaiting human approval" })}
      </div>
      <div style="position:relative; height:120px; width:100%">
        ${toast({ tone: "red", text: "L2 policy breach — trade blocked" })}
      </div>
    </div>`,
};
