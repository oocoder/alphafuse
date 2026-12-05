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

const topbar = ({ fuse = "green", banner = "", bannerTone = "", sim = false } = {}) => `
<div style="--fuse: var(--fuse-${fuse})">
  <header id="topbar">
    <div class="brand">
      <span class="brand-mark">fuse</span>
      <div>
        <h1>AlphaFuse</h1>
        <p class="tagline">The AI proposes trades. Code decides whether they go through.</p>
      </div>
    </div>
    <div class="header-right">
      <div class="header-tools">
        <span class="sim-flag">Simulated data</span>
        <button class="sim-toggle" type="button" role="switch" aria-checked="${sim ? "true" : "false"}">
          <span>Simulation controls</span>
          <span class="sim-track" aria-hidden="true"><span class="sim-knob"></span></span>
          <span class="sim-word">${sim ? "On" : "Off"}</span>
        </button>
      </div>
      <div class="badges" title="service provenance for the last run">${badgesHtml()}</div>
      <div class="banner ${bannerTone} ${
  banner ? "" : "hidden"
}">${banner}</div>
    </div>
  </header>
</div>`;

const demobar = ({ disabled = false } = {}) => `
<nav id="demobar">
  <span class="demobar-label">Send a signal</span>
  <div class="demo-buttons">
    <button class="btn hot" ${
  disabled ? "disabled" : ""
}>1 · Real news, two sources</button>
    <button class="btn hot" ${
  disabled ? "disabled" : ""
}>2 · Rumor, no source</button>
    <button class="btn hot" ${disabled ? "disabled" : ""}>3 · Nothing happened</button>
  </div>
  <button class="btn ghost" title="hotkey R" ${
  disabled ? "disabled" : ""
}>Start over</button>
  <span class="hint">keys: <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> · start over <kbd>R</kbd></span>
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

/* The simulation controls layer: the switch in the header shows or hides one bar
 * that holds the signal buttons, start over and the stress tests. */
const simControls = () => `
<section class="sim-controls" aria-label="Simulation controls">
  <div class="sim-head">
    <span class="sim-tag">Simulation controls</span>
    <span class="sim-note">For demos. Hide this bar and the app keeps showing the same simulated news, prices and results.</span>
  </div>
  ${demobar({})}
</section>`;

export const SimControlsHidden = {
  name: "Simulation controls (hidden)",
  render: () => topbar({ sim: false }),
};

export const SimControlsShown = {
  name: "Simulation controls (shown)",
  render: () => topbar({ sim: true }) + simControls(),
};

/* Price strip under the header: each holding's last price and move, cash, and the
 * fuse state in words. Markup mirrors `renderTape` in ui/app.js. */
const tape = ({ fuse = "amber" } = {}) => `
<div class="tape" aria-label="Prices">
  <span class="tape-item"><b>ANCH</b> 78.60 <span class="day-pos"><span aria-hidden="true">▼</span> -0.59%</span></span>
  <span class="tape-item"><b>MEGA</b> 164.00 <span class="day-pos"><span aria-hidden="true">▼</span> -9.00%</span></span>
  <span class="tape-item"><b>STU</b> 96.00 <span class="day-neg"><span aria-hidden="true">▲</span> 0.15%</span></span>
  <span class="tape-item"><b>Cash</b> $20,053</span>
  <span class="tape-fuse">Fuse <b class="fuse-word ${fuse}">${
  { green: "All clear", amber: "Waiting on you", red: "Blocked" }[fuse]
}</b></span>
</div>`;

export const PriceStrip = {
  render: (args) => topbar({ fuse: args.fuse }) + tape(args),
  args: { fuse: "amber" },
};

/* Where the holdings come from, with the way through to the sources page. */
export const PortfolioSourceLine = {
  render: () =>
    `<section class="panel holdings-panel"><div class="source-line">
      <span>Source</span><span class="source-name">Simulated portfolio</span>
      <span class="signal-outcome green">Connected</span><span>3 holdings and cash</span>
      <a href="/ui/sources.html">Manage sources</a>
    </div></section>`,
};
