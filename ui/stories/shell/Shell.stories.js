/* App shell: top bar, service badges, banner tones, demo bar.
 * CSF (html-vite). Markup mirrors ui/index.html and uses the real classes
 * from ui/style.css — synthetic data only. */

export default {
  title: "Shell/App shell",
  argTypes: {
    fuse: {
      control: { type: "inline-radio" },
      options: ["green", "amber", "red"],
    },
    banner: { control: "text" },
    bannerTone: {
      control: { type: "inline-radio" },
      options: ["", "warn", "ok"],
    },
  },
  parameters: { layout: "fullscreen" },
};

const BADGES = [
  ["SEARCH", "LIVE", "live"],
  ["LLM", "MOCK", ""],
  ["MARKET", "LIVE", "live"],
  ["AUDIT", "TWIN", "twin"],
  ["MEMORY", "TWIN", "twin"],
];

const badgesHtml = (badges = BADGES) =>
  badges.map(([svc, prov, cls]) =>
    `<span class="badge ${cls}">${svc} <b>${prov}</b></span>`
  ).join("");

const topbar = ({ fuse = "green", banner = "", bannerTone = "" } = {}) => `
<div style="--fuse: var(--fuse-${fuse})">
  <header id="topbar">
    <div class="brand">
      <span class="brand-mark">fuse</span>
      <div>
        <h1>AlphaFuse</h1>
        <p class="tagline">portfolio circuit-breaker guardian — authority lives in the gates, not the model</p>
      </div>
    </div>
    <div class="header-right">
      <div class="badges" title="service provenance for the last run">${badgesHtml()}</div>
      <div class="banner ${bannerTone} ${
  banner ? "" : "hidden"
}">${banner}</div>
    </div>
  </header>
</div>`;

const demobar = ({ disabled = false } = {}) => `
<nav id="demobar">
  <span class="demobar-label">DEMO</span>
  <div class="demo-buttons">
    <button class="btn hot" ${
  disabled ? "disabled" : ""
}>1 · Verified Market Shock</button>
    <button class="btn hot" ${
  disabled ? "disabled" : ""
}>2 · Unverified Rumor</button>
    <button class="btn hot" ${disabled ? "disabled" : ""}>3 · Quiet Day</button>
  </div>
  <button class="btn ghost" title="hotkey R" ${
  disabled ? "disabled" : ""
}>RESET</button>
  <span class="hint">hotkeys: <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> · reset <kbd>R</kbd></span>
</nav>`;

export const TopBar = {
  render: (args) => topbar(args),
  args: { fuse: "green", banner: "", bannerTone: "" },
};

export const ServiceBadges = {
  render: () =>
    `<div style="padding:16px"><div class="badges">${badgesHtml()}</div></div>`,
};

export const BannerTones = {
  render: () =>
    `<div style="padding:16px;display:flex;flex-direction:column;gap:8px;align-items:flex-start">
    <div class="banner">DEGRADED LANE — audit store running in-memory, not the live ledger</div>
    <div class="banner warn">TWIN LANE — market data served by the offline twin</div>
    <div class="banner ok">LIVE LANE — every adapter reporting healthy</div>
  </div>`,
};

export const DemoBar = { render: () => demobar({}) };

export const DemoBarRunning = {
  name: "Demo bar (run in flight)",
  render: () => demobar({ disabled: true }),
};

export const ShellAmberWithBanner = {
  name: "Shell (amber fuse + warn banner)",
  render: () =>
    topbar({
      fuse: "amber",
      banner: "TWIN LANE — market data served by the offline twin",
      bannerTone: "warn",
    }) + demobar({}),
};
