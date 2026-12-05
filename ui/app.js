/* AlphaFuse demo UI — vanilla JS, fetch + relative URLs only, no dependencies.
   The POST is fast; all pacing is purely visual (staged reveal, ~350ms per beat). */
"use strict";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BEAT = 350; // chip flip cadence (ms)

let state = null; // latest /api/state snapshot
let runBusy = false;
let decisionBusy = false;
let labBusy = false;
const auditKinds = new Set(); // empty = show every kind; filtering is client-side only
let toastTimer = null;

/* ---------------- fetch helper ---------------- */

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...opts,
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
}

/* ---------------- toast ---------------- */

function toast(text, tone) {
  const t = $("toast");
  t.textContent = text;
  t.className = "toast" + (tone ? " " + tone : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 2600);
}

/* ---------------- shell rendering ---------------- */

const CATEGORY_LABEL = {
  scandal: "scandal", guidance_cut: "guidance cut", regulatory: "regulatory",
  downgrade: "downgrade", other_negative: "other negative news", none: "nothing significant",
};

const TERMINAL_TONE = {
  PENDING_HUMAN_APPROVAL: "amber",
  AUTO_EXECUTED: "green", APPROVED_AND_EXECUTED: "green",
  NO_ACTION: "green", REJECTED_BY_HUMAN: "green",
  HALLUCINATION_BLOCKED: "red", POLICY_BLOCKED: "red", FUSE_FAULT: "red",
  EXPIRED: "dim",
};

/* The fuse in plain words: a state word and one sentence. The colour name stays
   on the element as a class and in the word's title for anyone who needs it. */
const FUSE_WORD = { green: "All clear", amber: "Waiting on you", red: "Blocked" };
const FUSE_SUBTEXT = {
  green: "No trade is waiting. Nothing moves without verified evidence.",
  amber: "A signal led to a proposed change to your portfolio. It can't run until you approve it.",
  red: "A check failed, so nothing was traded.",
};

/* One plain sentence per terminal code — the verdict a first-time viewer can
   repeat. The code itself stays on screen right under it. */
const RESULT_SENTENCE = {
  PENDING_HUMAN_APPROVAL: "A signal needs your decision. The sources checked out, every rule passed, and nothing trades until you approve.",
  AUTO_EXECUTED: "Traded automatically. The change was small enough to run without sign-off, and it is in the log.",
  APPROVED_AND_EXECUTED: "Approved and traded. The fill is listed under Trades.",
  REJECTED_BY_HUMAN: "Rejected. Nothing was traded and the proposal is closed.",
  NO_ACTION: "No trade. Nothing significant happened, so the AI had nothing to propose.",
  HALLUCINATION_BLOCKED: "No trade. The claim had no published source, so it stopped at check 1.",
  POLICY_BLOCKED: "No trade. A rule failed.",
  FUSE_FAULT: "No trade. A service failed, so the fuse stopped the run.",
  EXPIRED: "The proposal expired before anyone decided. Nothing was traded.",
};

/* Plain names for the policy rules. The rule id stays visible beside the name. */
const RULE_NAME = {
  trim_percent_max_15: "Sell at most 15% of a holding",
  max_notional_25000: "At most $25,000 per trade",
  target_whitelist: "Proceeds go only to approved funds",
  cooldown_24h: "One trade per holding every 24 hours",
  single_open_proposal: "Only one trade waiting at a time",
  position_coverage: "Can't sell more than is held",
  sizer_ceiling: "Final size stays under both caps",
};
const ruleName = (id) => RULE_NAME[id] || id;

function resultSentence(run) {
  if (run.code === "POLICY_BLOCKED" && run.failedRules && run.failedRules.length) {
    return "No trade. A rule failed: " + run.failedRules.map(ruleName).join("; ") + ".";
  }
  return RESULT_SENTENCE[run.code] || "";
}

function money(n) {
  return "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function renderShell() {
  if (!state) return;
  renderBadges();
  renderTape();
  renderFuse(state.fuse);
  renderPortfolio();
  renderFills();
  renderPending();
  renderSignals(state.auditTail || []);
  renderAudit(state.auditTail || []);
}

/* Middle-truncate for display only — the full value stays in title + copy button. */
function middleTruncate(value, head = 10, tail = 6) {
  const s = String(value || "");
  return s.length <= head + tail + 1 ? s : s.slice(0, head) + "…" + s.slice(-tail);
}

function renderBadges() {
  const names = { search: "SEARCH", llm: "LLM", market: "MARKET", audit: "AUDIT", memory: "MEMORY" };
  $("badges").innerHTML = Object.entries(state.badges || {}).map(([svc, prov]) =>
    `<span class="badge ${prov}">${names[svc] || svc.toUpperCase()} <b>${String(prov).toUpperCase()}</b></span>`
  ).join("");
  // one plain word for where the data comes from; the per-service badges stay beside it
  const provs = Object.values(state.badges || {});
  const live = provs.filter((p) => p === "live").length;
  $("sim-flag").textContent = live === 0 ? "Simulated data"
    : live === provs.length ? "Live data" : "Part live, part simulated";
  const banner = $("banner");
  if (state.banner) { banner.textContent = state.banner; banner.classList.remove("hidden"); }
  else banner.classList.add("hidden");
}

function renderFuse(color) {
  const light = $("fuse-light");
  light.className = "fuse-light " + color;
  const label = $("fuse-label");
  label.className = "fuse-label " + color;
  label.textContent = FUSE_WORD[color] || color;
  label.title = "fuse is " + color;
  $("fuse-sub").textContent = FUSE_SUBTEXT[color];
  // the price strip repeats the fuse state in words
  const word = document.querySelector("#tape .fuse-word");
  if (word) { word.className = "fuse-word " + color; word.textContent = FUSE_WORD[color] || color; }
}

/* Price strip under the header: each holding's last price and move, cash, and
   the fuse state. Everything on it is already in the snapshot. */
function renderTape() {
  const p = state.portfolio || { positions: [] };
  const items = (p.positions || []).map((pos) => {
    const last = pos.last === null ? "—" : pos.last.toFixed(2);
    const move = pos.dayReturn === null ? "" : `<span class="${pos.dayReturn < 0 ? "day-pos" : "day-neg"}"><span aria-hidden="true">${pos.dayReturn < 0 ? "▼" : "▲"}</span> ${(pos.dayReturn * 100).toFixed(2)}%</span>`;
    return `<span class="tape-item"><b>${escapeHtml(pos.ticker)}</b> ${last} ${move}</span>`;
  }).join("");
  $("tape").innerHTML = items + `<span class="tape-item"><b>Cash</b> ${money(p.cash)}</span>` +
    `<span class="tape-fuse">Fuse <b class="fuse-word ${state.fuse}">${FUSE_WORD[state.fuse] || state.fuse}</b></span>`;
}

/* Chart series carry identity only, never state: a holding keeps the same
   series for as long as it keeps its place in the portfolio. Past the fourth,
   holdings share the neutral "other" series rather than borrow a status colour. */
const SERIES_MAX = 4;
const seriesClass = (i) => (i >= 0 && i < SERIES_MAX ? "series-" + (i + 1) : "series-other");
const pct1 = (x) => (x * 100).toFixed(1) + "%";
/* A holding keeps the series it was first given for the whole session, so a new
   holding appearing (the target fund after a trade) never repaints the others. */
const seriesOf = new Map();
function seriesFor(ticker) {
  if (!seriesOf.has(ticker)) seriesOf.set(ticker, seriesOf.size);
  return seriesClass(seriesOf.get(ticker));
}

function renderPortfolio() {
  const p = state.portfolio || { positions: [] };
  $("pf-version").textContent = "v" + p.version;
  // first snapshot has landed: drop the pre-data skeleton
  $("pf-panel").setAttribute("aria-busy", "false");
  $("pf-loading").classList.add("hidden");
  const positions = p.positions || [];
  renderPortfolioSummary(p, positions);
  // where the holdings come from: the simulated portfolio, or a paper one on live prices
  $("source-name").textContent = (state.badges || {}).market === "live" ? "Paper portfolio, live prices" : "Simulated portfolio";
  $("source-count").textContent = positions.length === 0 ? "Cash only, no holdings yet."
    : `${positions.map((x) => x.ticker).join(", ")}, plus cash.`;
  $("cash").textContent = money(p.cash);
  $("pf-total").textContent = money(positions.reduce((s, pos) => s + (pos.value || 0), 0) + (p.cash || 0));
  if (positions.length === 0) {
    $("positions").innerHTML =
      '<tr><td colspan="6"><div class="empty-state">No holdings yet. This session starts with cash only.</div></td></tr>';
    return;
  }
  $("positions").innerHTML = positions.map((pos) => {
    const dayCls = pos.dayReturn === null ? "" : (pos.dayReturn < 0 ? "day-pos" : "day-neg");
    // glyph carries the direction when colour cannot (AC-3)
    const glyph = pos.dayReturn === null ? "" : `<span class="day-glyph" aria-hidden="true">${pos.dayReturn < 0 ? "▼" : "▲"}</span> `;
    const last = pos.last === null ? "—" : pos.last.toFixed(2);
    const day = pos.dayReturn === null ? "—" : (pos.dayReturn * 100).toFixed(2) + "%";
    const w = (pos.weight * 100).toFixed(1);
    return `<tr>
      <td><span class="swatch ${seriesFor(pos.ticker)}" aria-hidden="true"></span><b>${escapeHtml(pos.ticker)}</b></td>
      <td>${pos.qty}</td>
      <td>${last}</td>
      <td>${money(pos.value)}</td>
      <td class="${dayCls}">${glyph}${day}</td>
      <td class="w-bar"><span class="w-track"><span class="w-fill" style="width:${Math.min(100, w)}%"></span></span> ${w}%</td>
    </tr>`;
  }).join("");
}

/* Portfolio value and today's change, derived from the snapshot already held:
   each position's value and day return give back yesterday's value. A position
   with no quote is left out of the change rather than guessed at. */
function renderPortfolioSummary(p, positions) {
  const invested = positions.reduce((s, pos) => s + (pos.value || 0), 0);
  const total = invested + (p.cash || 0);
  $("pf-value").textContent = money(total);
  let change = 0, priced = 0;
  for (const pos of positions) {
    if (pos.dayReturn === null || pos.dayReturn <= -1) continue;
    change += pos.value - pos.value / (1 + pos.dayReturn);
    priced++;
  }
  const el = $("pf-change");
  if (priced === 0) {
    el.className = "pf-change flat";
    el.textContent = positions.length === 0 ? "" : "No price change to show yet";
  } else {
    const prev = total - change;
    const rate = prev > 0 ? Math.abs(change / prev) : 0;
    const dir = change < -0.005 ? "down" : change > 0.005 ? "up" : "flat";
    el.className = "pf-change " + dir;
    el.innerHTML = dir === "flat" ? "Unchanged today"
      : `<span aria-hidden="true">${dir === "down" ? "▼" : "▲"}</span> ${dir === "down" ? "Down" : "Up"} ${money(Math.abs(Math.round(change)))} today (${pct1(rate)})`;
  }
  $("pf-split").textContent = positions.length === 0
    ? "All of it is cash. Nothing is invested yet."
    : `${money(Math.round(invested))} invested and ${money(p.cash)} in cash.`;
}

/* Holdings before and after a proposed trade, as two stacked bars with a small
   table beside them (the table is the text alternative). While the trade waits,
   "now" is the portfolio on screen; once it has run, the portfolio on screen is
   already the "after", so the "before" is rebuilt from the trade value. */
function renderAllocation(candidate, executed) {
  const positions = (state && state.portfolio && state.portfolio.positions) || [];
  if (!candidate || positions.length === 0 || !(candidate.notional > 0)) return "";
  const rows = positions.map((p) => ({ ticker: p.ticker, a: p.value, b: p.value }));
  const row = (t) => {
    let r = rows.find((x) => x.ticker === t);
    if (!r) { r = { ticker: t, a: 0, b: 0 }; rows.push(r); }
    return r;
  };
  if (!rows.some((r) => r.ticker === candidate.ticker)) return "";
  if (executed) {
    row(candidate.ticker).a += candidate.notional;
    row(candidate.target).a = Math.max(0, row(candidate.target).a - candidate.notional);
  } else {
    row(candidate.ticker).b = Math.max(0, row(candidate.ticker).b - candidate.notional);
    row(candidate.target).b += candidate.notional;
  }
  const sumA = rows.reduce((s, r) => s + r.a, 0), sumB = rows.reduce((s, r) => s + r.b, 0);
  if (!(sumA > 0) || !(sumB > 0)) return "";
  const [ka, kb] = executed ? ["Before", "After"] : ["Now", "If approved"];
  const bar = (key, sum, label) => {
    const parts = rows.filter((r) => r[key] / sum >= 0.0005);
    const words = parts.map((r) => `${r.ticker} ${pct1(r[key] / sum)}`).join(", ");
    return `<div class="alloc-bar" role="img" aria-label="${escapeHtml(label + ": " + words)}">${
      parts.map((r) => `<span class="alloc-seg ${seriesFor(r.ticker)}" style="flex:${(r[key] / sum * 100).toFixed(2)} 1 0" title="${escapeHtml(r.ticker + " " + pct1(r[key] / sum))}"></span>`).join("")
    }</div>`;
  };
  const cell = (v, sum) => (v / sum >= 0.0005 ? pct1(v / sum) : "—");
  return `<figure class="alloc">
    <figcaption>Your holdings, ${executed ? "before and after this trade" : "now and if approved"}</figcaption>
    <div class="alloc-rows">
      <span class="alloc-k">${ka}</span>${bar("a", sumA, ka)}
      <span class="alloc-k">${kb}</span>${bar("b", sumB, kb)}
    </div>
    <table class="alloc-table">
      <thead><tr><th>Holding</th><th>${ka}</th><th>${kb}</th></tr></thead>
      <tbody>${rows.map((r) => {
        const moved = Math.abs(r.a / sumA - r.b / sumB) >= 0.0005;
        return `<tr><td><span class="swatch ${seriesFor(r.ticker)}" aria-hidden="true"></span>${escapeHtml(r.ticker)}</td>
          <td>${cell(r.a, sumA)}</td><td class="${moved ? "changed" : ""}">${cell(r.b, sumB)}</td></tr>`;
      }).join("")}</tbody>
    </table>
  </figure>`;
}

function renderFills() {
  const fills = state.fills || [];
  $("fills").innerHTML = fills.length === 0
    ? '<div class="empty-state">No trades yet. A trade appears here the moment the checks let one through.</div>'
    : fills.map((f) => {
      const legs = f.legs.map((l) =>
        `<span class="leg ${l.side}">${l.side.toUpperCase()} ${l.qty} ${l.ticker}</span>`).join("");
      return `<div class="fill-row"><span class="muted mono">run ${f.correlationId.split("_")[2] || ""}</span>${legs}
      <span class="muted">cash ${money(f.cashDelta)}</span></div>`;
    }).join("");
}

function renderPending() {
  const wrap = $("pending");
  const pending = state.pending || [];
  if (pending.length === 0) {
    wrap.innerHTML = '<div class="empty-state">Nothing needs your approval. A proposed trade appears here when it passes every check and is large enough to need sign-off.</div>';
    return;
  }
  wrap.innerHTML = pending.map((a) => {
    const full = a.candidateHash || "";
    const short = middleTruncate(full, 8, 4);
    // the signal that led here, when this page sent it (see signalInfo below)
    const sig = signalInfo.get(a.correlationId);
    const signal = !sig || !sig.headline ? "" : `<div class="signal-block">
        <div class="signal-k">Signal received</div>
        <div class="signal-t">${escapeHtml(sig.headline)}</div>
        <div class="signal-s">${escapeHtml(sig.publisher)}${sig.more > 0 ? ` and ${sig.more} more` : ""}</div>
      </div>`;
    return `<div class="pending-card" data-id="${a.id}" data-hash="${full}">
      <div class="head"><span class="signal-outcome amber">Needs your approval</span>
        <span class="head-ids"><span class="pid">${a.id}</span><span class="hash" title="${escapeHtml(full)}">${escapeHtml(short)}</span>
          <span class="muted">portfolio v${a.portfolioVersion}</span></span></div>
      ${signal}
      <div class="desc proposal-title">Proposed change: sell ${money(a.notional)} of <b class="mono">${a.ticker}</b> and move it to <b class="mono">${a.target}</b></div>
      ${pendingEffectHtml(a)}
      <div class="proposal-figs">
        ${renderAllocation(a, false)}
        ${sizeFigureHtml(a)}
      </div>
      ${renderReason(a.rationale)}
      <div class="proposal-foot">
        <div class="pending-what"><b>Approve</b> places the sell order and buys ${escapeHtml(a.target)} with the proceeds.
          <b>Reject</b> closes the proposal and changes nothing.</div>
        <div class="pending-actions">
          <button class="btn approve" data-action="approve"
            aria-label="approve ${escapeHtml(a.id)} — ${escapeHtml(money(a.notional))}">Approve</button>
          <button class="btn reject" data-action="reject"
            aria-label="reject ${escapeHtml(a.id)} — ${escapeHtml(money(a.notional))}">Reject</button>
        </div>
      </div>
      <div class="pending-note">Your approval covers this exact proposal. If anything changes, it's void.
        Proposal <span class="mono" title="${escapeHtml(full)}">${escapeHtml(short)}</span></div>
    </div>`;
  }).join("");
  // scoped to the decision buttons: a card may also hold a .reason-toggle
  for (const btn of wrap.querySelectorAll(".pending-actions button")) {
    btn.addEventListener("click", () => {
      const card = btn.closest(".pending-card");
      decidePending(card.dataset.id, card.dataset.hash, btn.dataset.action, btn);
    });
  }
  if (decisionBusy) disablePendingButtons();
}

/* How the size was set, beside the holdings chart on the proposal. Shown only
   when the sizing on hand belongs to this proposal (same holding, same value). */
function sizeFigureHtml(a) {
  const c = state.candidate, sizing = state.gateTrace && state.gateTrace.sizing;
  if (!c || !sizing || c.ticker !== a.ticker || Math.abs((c.notional || 0) - a.notional) > 0.01) return "";
  const sev = Math.round((sizing.severity || 0) * 100);
  return `<figure class="alloc size-fig">
    <figcaption>How the size was set</figcaption>
    <div class="size-line"><span>Severity of the news</span><b>${sev}% of max</b></div>
    <div class="sev-bar" role="img" aria-label="severity ${sev}% of the maximum"><div class="sev-fill" style="width:${sev}%"></div></div>
    <div class="sev-scale" aria-hidden="true"><span>0%</span><span>50%</span><span>100%</span></div>
    <div class="sev-note">Code sells ${((c.trimPercent || 0) * 100).toFixed(1)}% of the holding: the size comes from how severe the news is and how concentrated the holding is, capped at 15%. The AI's own numbers are logged, never used.</div>
  </figure>`;
}

/* What approving would do to the holding, in one line, before the click. */
function pendingEffectHtml(a) {
  const positions = (state.portfolio && state.portfolio.positions) || [];
  const pos = positions.find((p) => p.ticker === a.ticker);
  const total = positions.reduce((s, p) => s + (p.value || 0), 0);
  if (!pos || !(total > 0) || !(a.notional > 0)) return "";
  const after = Math.max(0, pos.value - a.notional) / total;
  return `<div class="pending-effect">If approved, ${escapeHtml(a.ticker)} goes from <b>${pct1(pos.value / total)}</b> to <b>${pct1(after)}</b> of your holdings.</div>`;
}

/* ---------------- signals ----------------
   One row per run: what arrived and what came of it. Built from the audit tail
   already held, so it can never disagree with the log. The headline is only
   known for runs sent from this page; older runs show their run number. This
   panel lists runs. It is not the headline feed, which stays display-only. */

const SIGNAL_OUTCOME = {
  PENDING_HUMAN_APPROVAL: "Needs your approval",
  AUTO_EXECUTED: "Traded automatically",
  APPROVED_AND_EXECUTED: "Approved and traded",
  REJECTED_BY_HUMAN: "Rejected by you",
  NO_ACTION: "No action needed",
  HALLUCINATION_BLOCKED: "Discarded: no published source",
  POLICY_BLOCKED: "Blocked by a rule",
  FUSE_FAULT: "Stopped: a service failed",
  EXPIRED: "Expired",
};
// cid -> { label, headline, publisher, more } for runs sent from this page
const signalInfo = new Map();

const runNumber = (cid) => (/^run_/.test(String(cid)) ? "Run " + (String(cid).split("_")[2] || cid) : "Setup");
const clock = (ts) => {
  const d = new Date(ts);
  return isNaN(d) ? "" : d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
};

function renderSignals(events) {
  const runs = new Map();
  for (const e of events) {
    const cid = String(e.cid || "");
    if (!/^run_/.test(cid)) continue;
    const r = runs.get(cid) || { cid, ts: e.ts, code: null };
    if (e.kind === "run.started") r.ts = e.ts;
    if (e.kind === "approval.created" && !r.code) r.code = "PENDING_HUMAN_APPROVAL";
    if (e.kind === "approval.expired") r.code = "EXPIRED";
    if (e.code) r.code = e.code;
    runs.set(cid, r);
  }
  const list = [...runs.values()].reverse();
  $("signals").innerHTML = list.length === 0
    ? '<div class="empty-state">No signals yet. A signal is a piece of news about something you hold. Each one is checked, and you are asked to approve any change it leads to.</div>'
    : list.map((r) => {
      const tone = r.code ? CODE_TONE(r.code) : "dim";
      const outcome = r.code ? (SIGNAL_OUTCOME[r.code] || r.code) : "Being checked";
      return `<div class="signal-row">
        <div class="signal-line"><span class="signal-title">${escapeHtml((signalInfo.get(r.cid) || {}).label || runNumber(r.cid))}</span>
          <span class="signal-when">${escapeHtml(clock(r.ts))}</span></div>
        <div class="signal-line"><span class="signal-outcome ${tone}">${escapeHtml(outcome)}</span>
          <span class="signal-run" title="${escapeHtml(r.cid)}">${escapeHtml(runNumber(r.cid))}</span></div>
      </div>`;
    }).join("");
}

function disablePendingButtons() {
  for (const b of $("pending").querySelectorAll(".pending-actions button")) b.disabled = true;
}
function enablePendingButtons() {
  for (const b of $("pending").querySelectorAll(".pending-actions button")) b.disabled = false;
}

const CODE_TONE = (code) => TERMINAL_TONE[code] || "dim";

/* The log in plain words. The event kind stays under each line, and the kind
   filters above still work on the kinds themselves. */
const AUDIT_PLAIN = {
  "portfolio.seeded": "Portfolio loaded",
  "run.started": "Run started",
  "signals.collected": "News and prices collected",
  "proposal.received": "The AI's proposal received",
  "gate.l1": "Check 1: sources",
  "materiality": "News judged for significance",
  "sizing": "Size calculated by code",
  "gate.l2": "Check 2: rules",
  "gate.l3": "Check 3: sign-off",
  "approval.created": "Approval requested",
  "revalidation": "Rechecked before trading",
  "decision.authorized": "Decision authorized",
  "fill.appended": "Trade recorded",
  "approval.approved": "Approved by you",
  "approval.rejected": "Rejected by you",
  "approval.expired": "Approval expired",
  "run.finished": "Run finished",
};

/* The tail is filtered in memory over the snapshot already held — no round trip. */
function renderAudit(events) {
  renderAuditChips(events);
  const wrap = $("audit");
  const shown = auditKinds.size === 0 ? events : events.filter((e) => auditKinds.has(e.kind));
  if (shown.length === 0) {
    wrap.innerHTML = events.length === 0
      ? '<div class="empty-state">No activity yet. Every check and decision is recorded here, and entries can&#39;t be edited or removed.</div>'
      : '<div class="empty-state">No entries of the selected kinds. Clear a filter to see the rest.</div>';
    return;
  }
  let lastCid = null;
  wrap.innerHTML = shown.map((e) => {
    const tone = e.code ? CODE_TONE(e.code) : null;
    const cid = String(e.cid || "");
    // one heading per run, so the tail reads as runs rather than one long list
    const time = e.ts ? String(e.ts).slice(11, 19) + " UTC" : "";
    const head = cid === lastCid ? "" : `<div class="audit-group">${escapeHtml(runNumber(cid))}<span class="ts mono">${escapeHtml(time)}</span></div>`;
    lastCid = cid;
    return `${head}<div class="audit-row" title="${escapeHtml(String(e.ts || ""))}">
      <span class="seq mono">${escapeHtml(String(e.seq))}</span>
      <span class="kind"><span class="kind-plain">${escapeHtml(AUDIT_PLAIN[e.kind] || e.kind)}</span><span class="kind-id">${escapeHtml(e.kind)}</span></span>
      <span class="cid" title="${escapeHtml(cid)}">${escapeHtml(middleTruncate(cid))}</span>
      <button class="copy-btn" type="button" data-copy="${escapeHtml(cid)}"
        aria-label="copy full correlation id ${escapeHtml(cid)}" title="${escapeHtml(cid)}">copy</button>
      ${e.code ? `<span class="code ${tone}">${escapeHtml(e.code)}</span>` : ""}
    </div>`;
  }).join("");
  for (const btn of wrap.querySelectorAll(".copy-btn")) {
    btn.addEventListener("click", () => copyText(btn.dataset.copy));
  }
}

function renderAuditChips(events) {
  const box = $("audit-chips");
  const kinds = [...new Set(events.map((e) => e.kind))];
  if (kinds.length === 0) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  for (const k of [...auditKinds]) if (!kinds.includes(k)) auditKinds.delete(k);
  box.classList.remove("hidden");
  box.innerHTML = `<button class="audit-chip" type="button" data-all="1"
      aria-pressed="${auditKinds.size === 0}">All</button>` +
    kinds.map((k) => `<button class="audit-chip" type="button" data-kind="${escapeHtml(k)}"
      aria-pressed="${auditKinds.has(k)}">${escapeHtml(k)}</button>`).join("");
  for (const chip of box.querySelectorAll(".audit-chip")) {
    chip.addEventListener("click", () => {
      if (chip.dataset.all) auditKinds.clear();
      else if (auditKinds.has(chip.dataset.kind)) auditKinds.delete(chip.dataset.kind);
      else auditKinds.add(chip.dataset.kind);
      renderAudit(events);
    });
  }
}

function copyText(text) {
  const done = () => toast("Full id copied to the clipboard");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, () => toast("The browser blocked the clipboard", "amber"));
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); done(); } catch { toast("Clipboard unavailable", "amber"); }
  ta.remove();
}

/* ---------------- run stage ---------------- */

/* Chip state words are for assistive tech only — the same state the class encodes,
   spelled out so the live region reads "L3 human: waiting on a human". */
const GATE_NAME = { L1: "sources", L2: "rules", L3: "sign-off", L4: "record" };
const CHIP_STATE = {
  "": "pending",
  waiting: "in flight",
  pass: "pass",
  fail: "fail",
  skip: "skipped",
};

function labelChip(chip) {
  const cls = chip.className.replace(/^chip\s*/, "").trim();
  const state = cls === "waiting" && document.querySelector("#fuse-light.amber")
    ? "waiting on you"
    : (CHIP_STATE[cls] || cls || "pending");
  const level = chip.querySelector("b").textContent;
  chip.setAttribute("aria-label", `${level} ${GATE_NAME[level] || level}: ${state}`);
}

/* The idle stage says how a signal gets here. With the simulation controls
   hidden there is nothing on the page to press, so it offers to show them. */
const HOW_CHECKS = `<ol class="how-checks">
  <li><b>Sources</b> The news must match a published article word for word.</li>
  <li><b>Rules</b> The trade must pass every one of your limits.</li>
  <li><b>Sign-off</b> A trade above the limit waits for you to approve or reject it.</li>
  <li><b>Record</b> Every step is logged, and the log can't be edited.</li>
</ol>`;

function stageEmptyHtml() {
  return simControlsOn()
    ? `<div class="stage-empty" data-idle="1">Send a signal. You'll watch an AI propose a trade and four code checks decide what happens to it.${HOW_CHECKS}</div>`
    : `<div class="stage-empty" data-idle="1">No signal has arrived yet. When one does, the AI's proposal appears here with the four code checks that decide what happens to it.${HOW_CHECKS}
        <button class="btn" type="button" data-show-sim="1">Show simulation controls</button></div>`;
}

function resetStage() {
  $("terminal").classList.add("hidden");
  $("terminal").classList.remove("fault");
  $("stage").innerHTML = stageEmptyHtml();
  for (const chip of ["L1", "L2", "L3", "L4"]) {
    $(`chip-${chip}`).className = "chip";
    $(`chip-${chip}`).querySelector("span").textContent = GATE_NAME[chip];
    labelChip($(`chip-${chip}`));
  }
}

const CHIP_TITLE = {
  L1: "Sources: is the news real?",
  L2: "Rules: is the trade within limits?",
  L3: "Sign-off: does a person need to approve?",
  L4: "Record: is it in the log?",
};
const SKIP_REASON = "Skipped: the run stopped before this check, so there was nothing for it to test.";

function setChip(id, cls, subtext) {
  const chip = $(`chip-${id}`);
  chip.className = "chip " + cls;
  chip.title = cls === "skip" ? SKIP_REASON : CHIP_TITLE[id];
  if (subtext) chip.querySelector("span").textContent = subtext;
  labelChip(chip);
}

function setTerminal(run, extra) {
  const el = $("terminal");
  const tone = CODE_TONE(run.code);
  // FUSE_FAULT shares the red tone with the blocked verdicts — the fault modifier
  // keeps "the gate said no" and "the system fell over" from looking identical.
  const isFault = run.code === "FUSE_FAULT";
  el.className = "terminal " + tone + (isFault ? " fault" : "");
  const detail = [
    run.approvalId ? `approval ${run.approvalId} · hash ${String(run.candidateHash || "").slice(0, 12)}…` : "",
    run.failedRules ? `failed rules: ${run.failedRules.join(", ")}` : "",
    run.stage ? `stage ${run.stage}` : "",
    run.fault ? `fault ${run.fault.service}/${run.fault.kind}` : "",
    extra || "",
  ].filter(Boolean).join(" · ");
  const sentence = resultSentence(run);
  // a run blocked only because a trade is already waiting points at that trade
  const openLink = (run.failedRules || []).includes("single_open_proposal")
    ? ' <a class="verdict-link" href="#pending">Review the open proposal</a>' : "";
  el.innerHTML = `<span class="visually-hidden">result: </span>` +
    `${isFault ? '<span class="fault-kicker">⚡ system fault — failed closed</span>' : ""}` +
    `${sentence ? `<span class="verdict-sentence">${escapeHtml(sentence)}${openLink}</span>` : ""}` +
    `<span class="verdict-code">${run.code}</span>${detail ? `<small>${detail}</small>` : ""}`;
  el.classList.remove("hidden");
}

function cidShort(cid) {
  const tail = String(cid || "").replace(/^run_/, "");
  return tail.length > 16 ? tail.slice(0, 16) + "…" : tail;
}

function evidenceHtml(claim) {
  const hit = (state.evidence || []).find((h) => h.url === claim.url);
  if (claim.reason === "url_not_retrieved" || !hit) {
    // nothing retrieved backs this claim — show the claim's quoted text orphaned
    return `<div class="snippet-card claim-fail">
      <div class="snippet-head"><span class="snippet-pub">Source not found in the retrieved results</span></div>
      <div class="snippet-text">"${escapeHtml(claim.quote)}"</div>
      <div class="snippet-url">${escapeHtml(claim.url)}</div>
      <div class="fail-reason">Check 1 failed: ${claim.reason || "url_not_retrieved"}</div>
    </div>`;
  }
  // highlight the cited quote INSIDE the retrieved snippet (verbatim per C6)
  const idx = hit.snippets.findIndex((s) => s.includes(claim.quote));
  const shown = idx >= 0 ? hit.snippets[idx] : (hit.snippets[0] || "");
  let text;
  if (idx >= 0) text = escapeHtml(shown).replace(escapeHtml(claim.quote), `<mark>${escapeHtml(claim.quote)}</mark>`);
  else text = escapeHtml(shown) + `<mark>${escapeHtml(claim.quote)}</mark>`;
  const when = hit.publishedAt ? new Date(hit.publishedAt).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "no timestamp";
  return `<div class="snippet-card ${claim.ok ? "" : "claim-fail"}">
    <div class="snippet-head"><span class="snippet-pub">${escapeHtml(hit.publisher)}</span>
      <span class="snippet-time">${when}</span></div>
    <div class="snippet-text">${text}</div>
    <div class="snippet-url">${escapeHtml(hit.url)}</div>
    ${claim.ok ? "" : `<div class="fail-reason">Check 1 failed: ${claim.reason}</div>`}
  </div>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ---------------- reason component (F-2) ----------------
   The model's stated rationale. UNVERIFIED text: labelled as such in words
   (never colour alone), escaped through escapeHtml() like every other model or
   retrieved string, never styled as evidence, and clamped with a real button
   when long. A missing reason (legacy record) reads "no reason recorded". */

const REASON_LABEL = "model's stated reason · unverified";
const REASON_CLAMP_CHARS = 180; // ~3 lines at the card width

function renderReason(rationale) {
  const text = typeof rationale === "string" ? rationale.trim() : "";
  const label = `<div class="reason-label">${REASON_LABEL}</div>`;
  if (!text) {
    return `<div class="reason legacy">${label}<div class="reason-text">no reason recorded</div></div>`;
  }
  const clamp = text.length > REASON_CLAMP_CHARS;
  return `<div class="reason">${label}
    <div class="reason-text${clamp ? " clamped" : ""}">${escapeHtml(text)}</div>
    ${clamp ? '<button class="reason-toggle" type="button" aria-expanded="false">show more</button>' : ""}
  </div>`;
}

/* One delegated listener: reason blocks are injected by several renderers. */
function toggleReason(btn) {
  const text = btn.closest(".reason").querySelector(".reason-text");
  const expanded = text.classList.toggle("clamped") === false;
  btn.setAttribute("aria-expanded", String(expanded));
  btn.textContent = expanded ? "show less" : "show more";
}

function renderCitations(L1) {
  const claims = (L1.claims || []);
  const cards = claims.length === 0
    ? '<div class="card"><h3>L1 · Sources: nothing to check</h3><div class="snippet-text">The AI proposed a trade with no claims it could cite. One made-up citation discredits everything, and zero claims are worse.</div></div>'
    : `<div class="card"><h3>L1 · Sources: every claim is matched word for word to a published source</h3>
       <div class="evidence">${claims.map(evidenceHtml).join("")}</div></div>`;
  $("stage").insertAdjacentHTML("beforeend", cards);
}

function renderSeverity(sizing, candidate) {
  if (!sizing) return;
  const sev = Math.round((sizing.severity || 0) * 100);
  $("stage").insertAdjacentHTML("beforeend", `<div class="card">
    <h3>Trade size: calculated by code, not by the AI (${CATEGORY_LABEL[sizing.category] || sizing.category})</h3>
    <div class="sev-grid">
      <div class="k">Severity</div><div class="v">${sev}% <span class="muted">of max 100%</span></div>
      <div class="k">Sell</div><div class="v">${((candidate && candidate.trimPercent) * 100 || 0).toFixed(1)}% of the holding</div>
      <div class="k">Publishers that agree</div><div class="v">${candidate ? candidate.publisherCount + " publisher" + (candidate.publisherCount === 1 ? "" : "s") : "—"}</div>
      <div class="k">The AI's own numbers</div><div class="v muted">logged, never used</div>
      <div class="sev-bar" role="img" aria-label="severity ${sev}% of the maximum"><div class="sev-fill" style="width:${sev}%"></div></div>
    </div>
    <div class="sev-scale" aria-hidden="true"><span>0%</span><span>50%</span><span>100%</span></div>
    <div class="sev-note">The size comes from how severe the news is and how concentrated the holding is. It is capped at 15% of the holding.</div>
  </div>`);
}

/* How much of a numeric limit this trade uses, 0 to 1 and beyond. Read from the
   rule's own limit text and the sized candidate, so the bar can never disagree
   with the rule. Rules that are yes-or-no return null and get no bar. */
function limitUsed(rule, candidate) {
  if (!candidate) return null;
  if (rule.id === "trim_percent_max_15" && typeof candidate.trimPercent === "number") {
    const m = /≤\s*([\d.]+)\s*%/.exec(String(rule.limit));
    return m && Number(m[1]) > 0 ? (candidate.trimPercent * 100) / Number(m[1]) : null;
  }
  if (rule.id === "max_notional_25000" && typeof candidate.notional === "number") {
    const m = /\$\s*([\d,]+)/.exec(String(rule.limit));
    const cap = m ? Number(m[1].replace(/,/g, "")) : 0;
    return cap > 0 ? candidate.notional / cap : null;
  }
  if (rule.id === "position_coverage" && typeof candidate.sellQty === "number") {
    // only while the trade is still waiting: afterwards the holding on screen is already smaller
    const pos = ((state.portfolio && state.portfolio.positions) || []).find((p) => p.ticker === candidate.ticker);
    const waiting = (state.pending || []).some((p) => p.ticker === candidate.ticker);
    return pos && waiting && pos.qty > 0 ? candidate.sellQty / pos.qty : null;
  }
  return null;
}

/* What this trade puts against a rule, where the candidate has a figure for it. */
function ruleTrade(rule, candidate) {
  if (!candidate) return "—";
  if (rule.id === "trim_percent_max_15" && typeof candidate.trimPercent === "number") return pct1(candidate.trimPercent);
  if (rule.id === "max_notional_25000" && typeof candidate.notional === "number") return money(candidate.notional);
  if (rule.id === "position_coverage" && typeof candidate.sellQty === "number") return candidate.sellQty + " shares";
  if (rule.id === "target_whitelist" && candidate.target) return escapeHtml(candidate.target);
  return "—";
}

function ruleUseHtml(rule, candidate) {
  const used = limitUsed(rule, candidate);
  if (used === null || !isFinite(used)) return "";
  const pct = Math.round(used * 100);
  return `<span class="rule-use"><span class="rule-meter" role="img" aria-label="${pct}% of the limit used"><span class="rule-meter-fill" style="width:${Math.min(100, pct)}%"></span></span><span class="rule-used">${pct}% of the limit used</span></span>`;
}

function renderChecklist(L2, candidate) {
  if (!L2 || L2.status === "not_reached") return;
  const rows = [...(L2.rules || [])].sort((x, y) => Number(x.passed) - Number(y.passed)).map((r) => {
    const obs = String(r.observed === undefined ? "" : r.observed);
    // the rule's own wording stays visible when it says more than passed or failed
    const more = /^(passed|failed)?$/i.test(obs.trim()) ? "" : `<span class="obs">${escapeHtml(obs)}</span>`;
    return `<div class="rules-row ${r.passed ? "pass" : "fail"}" role="row">
        <span class="rule-main" role="cell"><span class="rname">${escapeHtml(ruleName(r.id))}</span><span class="rid">${r.id}</span></span>
        <span class="lim" role="cell">${r.limit}</span>
        <span class="rule-trade" role="cell">${ruleTrade(r, candidate)}</span>
        <span role="cell">${ruleUseHtml(r, candidate)}</span>
        <span class="rule-result" role="cell"><span class="signal-outcome ${r.passed ? "green" : "red"}">${r.passed ? "Passed" : "Failed"}</span>${more}</span>
      </div>`;
  }).join("");
  $("stage").insertAdjacentHTML("beforeend", `<div class="card">
    <h3>L2 · Rules: all of them run every time, even after one fails</h3>
    <div class="rules-table" role="table" aria-label="Rules">
      <div class="rules-row rules-head" role="row"><span role="columnheader">Rule</span><span role="columnheader">Limit</span>
        <span role="columnheader">This trade</span><span role="columnheader">Share of limit used</span><span role="columnheader">Result</span></div>
      ${rows}
    </div>
  </div>`);
}

function renderCandidate(candidate) {
  if (!candidate) return "";
  return `<div class="cand-grid">
    <div class="stat"><div class="k">Sell</div><div class="v">${candidate.ticker}</div><div class="u">${candidate.sellQty} shares @ ${candidate.refPrice}</div></div>
    <div class="stat"><div class="k">Trade value</div><div class="v">${money(candidate.notional)}</div><div class="u">sized by code</div></div>
    <div class="stat"><div class="k">Move into</div><div class="v">${candidate.target}</div><div class="u">an approved Treasury fund</div></div>
    <div class="stat"><div class="k">AI's numbers</div><div class="v">—</div><div class="u">ignored by design</div></div>
  </div>`;
}

function renderRouting(L3, candidate) {
  if (!L3 || L3.status === "not_reached") return;
  if (L3.status === "human") {
    const appr = L3.approval || {};
    $("stage").insertAdjacentHTML("beforeend", `<div class="card approval-card">
      <h3>L3 · Sign-off: a person must approve, because ${money(L3.notional)} is at or above the ${money(L3.threshold)} limit</h3>
      ${renderCandidate(candidate)}
      <div class="hash" style="margin-top:8px">approval ${appr.id} is tied to proposal ${String(appr.candidateHash || "").slice(0, 16)}…</div>
      ${renderReason(candidate && candidate.rationale)}
    </div>`);
  } else {
    $("stage").insertAdjacentHTML("beforeend", `<div class="card exec-card">
      <h3>L3 · Sign-off: none needed, because more than one publisher agrees and the trade is under ${money(L3.threshold)}</h3>
      ${renderCandidate(candidate)}
      ${renderAllocation(candidate, true)}
      ${renderReason(candidate && candidate.rationale)}
    </div>`);
  }
}

function renderExecution(stateSnapshot) {
  const fills = (stateSnapshot.fills || []).slice(-1);
  const f = fills[0];
  if (!f) return;
  const legs = f.legs.map((l) =>
    `<div class="stat ${l.side === "sell" ? "accent" : ""}"><div class="k">${l.side}</div>
     <div class="v">${l.qty}</div><div class="u">${l.ticker} @ ${l.price}</div></div>`).join("");
  $("stage").insertAdjacentHTML("beforeend", `<div class="card exec-card">
    <h3>Trade placed: a simulated sell and buy, logged before they ran</h3>
    <div class="cand-grid" style="grid-template-columns:repeat(3,1fr)">${legs}
      <div class="stat"><div class="k">Cash change</div><div class="v">${money(f.cashDelta)}</div><div class="u">portfolio recalculated</div></div>
    </div>
  </div>`);
}

async function finishRun(gateTrace, run, snapshot, terminalExtra) {
  // remaining chips resolve quickly to keep the story intact
  const l2 = gateTrace.L2.status === "not_reached" ? "skip" : gateTrace.L2.status === "pass" ? "pass" : "fail";
  const l3 = gateTrace.L3.status === "not_reached" ? "skip" : gateTrace.L3.status;
  setChip("L2", l2 === "skip" ? "skip" : l2, l2 === "skip" ? "skipped" : "rules");
  await sleep(120);
  setChip("L3", l3 === "skip" ? "skip" : l3 === "human" ? "waiting" : l3, l3 === "skip" ? "skipped" : l3 === "human" ? "you" : "automatic");
  await sleep(120);
  setChip("L4", gateTrace.L4.status === "pass" ? "pass" : "fail", "record");
  setTerminal(run, terminalExtra);
  state = snapshot;
  renderShell();
  runBusy = false;
  setDemoButtons(true);
}

async function runScenario(fixtureId, label) {
  if (runBusy || decisionBusy) return toast("One run at a time. The last one is still finishing.", "amber");
  runBusy = true;
  setDemoButtons(false);
  resetStage();
  $("stage").innerHTML = '<div class="stage-empty">Collecting the signal…</div>';
  for (const chip of ["L1", "L2", "L3", "L4"]) setChip(chip, "waiting", $(`chip-${chip}`).querySelector("span").textContent);
  $("stage-title").textContent = "Checks on this run: " + label;
  // hold the fuse where it is while a trade is still waiting on a person
  if (!((state && state.pending) || []).length) renderFuse("green");

  const { status, json } = await api("/api/runs", { method: "POST", body: JSON.stringify({ fixture: fixtureId }) });
  if (status !== 200 && status !== 409) {
    runBusy = false;
    setDemoButtons(true);
    return toast(json && json.error === "FUSE_FAULT" ? "A service failed, so the fuse stopped the run (FUSE_FAULT)" : "The request failed", "red");
  }
  if (json.run && json.run.code === "RUN_BUSY") {
    runBusy = false;
    setDemoButtons(true);
    return toast("Already running. Only one run at a time (RUN_BUSY).", "amber");
  }
  const { run, gateTrace, state: snapshot } = json;
  state = snapshot; // evidence/citation rendering reads state immediately below
  // remember what this signal was, for the Signals panel
  const runCid = run.cid || (snapshot.lastRun && snapshot.lastRun.cid);
  if (runCid) {
    const ev = snapshot.evidence || [];
    signalInfo.set(runCid, {
      label,
      headline: ev[0] ? ev[0].title : "",
      publisher: ev[0] ? ev[0].publisher : "",
      more: Math.max(0, ev.length - 1),
    });
  }

  // ---- L1 ----
  await sleep(BEAT);
  if (gateTrace.L1.status === "not_reached") {
    // The model proposed no action on this evidence — the gates were never reached.
    setChip("L1", "skip");
    // The model's own stated reason for proposing nothing, not a canned line.
    $("stage").innerHTML = '<div class="card"><h3>The AI proposed no trade</h3>' +
      renderReason((snapshot.proposal || {}).rationale) + "</div>";
    return finishRun(gateTrace, run, snapshot);
  }
  const l1ok = gateTrace.L1.status === "pass";
  setChip("L1", l1ok ? "pass" : "fail");
  renderCitations(gateTrace.L1);
  if (!l1ok) return finishRun(gateTrace, run, snapshot);

  // ---- sizing ----
  await sleep(BEAT);
  renderSeverity(gateTrace.sizing, snapshot.candidate);
  if (!gateTrace.sizing) {
    // NO_ACTION before sizing: nothing more to show
    return finishRun(gateTrace, run, snapshot);
  }

  // ---- L2 ----
  await sleep(BEAT);
  const l2ok = gateTrace.L2.status === "pass";
  setChip("L2", l2ok ? "pass" : "fail");
  renderChecklist(gateTrace.L2, snapshot.candidate);
  if (!l2ok) return finishRun(gateTrace, run, snapshot);

  // ---- L3 ----
  await sleep(BEAT);
  if (gateTrace.L3.status === "human") {
    setChip("L3", "waiting", "you");
    await sleep(BEAT); // the approval card slides in amber
    renderRouting(gateTrace.L3, snapshot.candidate);
  } else {
    setChip("L3", "pass");
    renderRouting(gateTrace.L3, snapshot.candidate);
    await sleep(BEAT);
    renderExecution(snapshot);
  }

  // ---- L4 ----
  await sleep(BEAT);
  setChip("L4", gateTrace.L4.status === "pass" ? "pass" : "fail");
  setTerminal(run);
  state = snapshot;
  renderShell();
  runBusy = false;
  setDemoButtons(true);
}

/* ---------------- decisions ---------------- */

/* Approve/reject echo the frozen candidateHash — the CAS gate at the UI's edge. */
async function decidePending(id, candidateHash, action, btn) {
  if (decisionBusy || runBusy) return;
  decisionBusy = true;
  disablePendingButtons();
  if (btn) btn.classList.add("busy");
  const { status, json } = await api(`/api/approvals/${id}/${action}`, {
    method: "POST",
    body: JSON.stringify(action === "approve" ? { candidateHash } : {}),
  });
  decisionBusy = false;
  if (btn) btn.classList.remove("busy");
  if (status === 404) {
    renderShell();
    renderFuse("green");
    toast("That proposal no longer exists. Nothing changed (APPROVAL_NOT_FOUND).", "red");
    return;
  }
  state = json.state;
  await handleDecisionOutcome(json.run);
}

async function handleDecisionOutcome(run) {
  const tone = CODE_TONE(run.code);
  setChip("L4", tone === "red" ? "fail" : "pass", "record");
  if (run.code === "PENDING_HUMAN_APPROVAL" && run.http === 409) {
    renderShell();
    setTerminal(run, "the proposal changed, so the approval was not applied (hash mismatch)");
    renderFuse("amber");
    toast("The proposal changed, so the approval was not applied. It is still waiting.", "amber");
    return;
  }
  if (run.code === "APPROVED_AND_EXECUTED") {
    setChip("L3", "pass", "you");
    await sleep(BEAT);
    renderExecution(state);
    renderShell();
    setTerminal(run);
    renderFuse("green");
    return;
  }
  renderShell();
  setTerminal(run);
  renderFuse(state.fuse);
}

/* ---------------- reset ---------------- */

async function resetSession() {
  if (runBusy || decisionBusy) return;
  const { json } = await api("/api/reset", { method: "POST" });
  state = json.state;
  auditKinds.clear();
  seriesOf.clear();
  signalInfo.clear();
  resetStage();
  $("stage-title").textContent = "How a proposal is checked";
  renderShell();
  // the feed panel is display-only and reads the CURRENT portfolio — a reset
  // changes the holdings, so ask ui/feed.js to re-fetch GET /api/feed
  if (globalThis.alphafuseFeed) globalThis.alphafuseFeed.refresh();
  toast("Started over. Clean portfolio, clean log.");
}

/* ---------------- simulation controls layer ----------------
   One bar holds everything that drives the demo: the signal buttons, start over
   and the stress tests. It can be shown or hidden; hiding it changes nothing
   else on the page, and the hotkeys keep working either way. The choice lasts
   for the browser session; ?sim=1 or ?sim=0 on the URL overrides it. */

const SIM_KEY = "alphafuse.simControls";

function simControlsOn() {
  return !$("sim-controls").classList.contains("hidden");
}

function setSimControls(on, remember) {
  $("sim-controls").classList.toggle("hidden", !on);
  $("sim-toggle").setAttribute("aria-checked", String(on));
  $("sim-toggle-word").textContent = on ? "On" : "Off";
  if (remember) {
    try { sessionStorage.setItem(SIM_KEY, on ? "1" : "0"); } catch { /* storage unavailable */ }
  }
  // keep the idle stage's hint in step with what is on the page
  if ($("stage").querySelector(".stage-empty[data-idle]")) $("stage").innerHTML = stageEmptyHtml();
}

function initSimControls() {
  let on = false;
  const q = new URLSearchParams(location.search).get("sim");
  if (q === "1" || q === "0") on = q === "1";
  else {
    try { on = sessionStorage.getItem(SIM_KEY) === "1"; } catch { /* storage unavailable */ }
  }
  setSimControls(on, false);
}

/* ---------------- demo buttons + hotkeys ---------------- */

let demoScenarios = [];

/* What each demo signal is, in a judge's words. Keyed by scenario id; an id not
   listed here falls back to the scenario's own title from the API. */
const DEMO_LABEL = {
  "verified-shock": "Real news, two sources",
  "unverified-rumor-url": "Rumor, no source",
  "quiet-day": "Nothing happened",
};
const shortTitle = (s) => String(s.title || s.id).split("—")[0].trim();
const demoLabel = (s) => DEMO_LABEL[s.id] || shortTitle(s);

function setDemoButtons(enabled) {
  for (const b of $("demo-buttons").querySelectorAll("button")) b.disabled = !enabled;
  $("btn-reset").disabled = !enabled;
}

async function loadDemoButtons() {
  const { json } = await api("/api/lab");
  demoScenarios = ((json && json.scenarios) || [])
    .filter((s) => s.demo)
    .sort((a, b) => a.demoOrder - b.demoOrder);
  $("demo-buttons").innerHTML = demoScenarios.map((s, i) =>
    `<button class="btn hot" data-fixture="${s.id}" title="${escapeHtml(s.title)}">${i + 1} · ${escapeHtml(demoLabel(s))}</button>`
  ).join("");
  for (const b of $("demo-buttons").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      const s = demoScenarios.find((x) => x.id === b.dataset.fixture);
      runScenario(b.dataset.fixture, s ? demoLabel(s) : b.dataset.fixture);
    });
  }
}

function demoByOrder(n) {
  const s = demoScenarios[n - 1];
  if (s) runScenario(s.id, demoLabel(s));
}

/* ---------------- crash lab ---------------- */

async function loadLabList() {
  const { json } = await api("/api/lab");
  const list = ((json && json.scenarios) || []);
  $("lab-list").innerHTML = list.map((s) =>
    `<button class="lab-btn ${s.demo ? "demo-tag" : ""}" data-id="${s.id}"
      title="${escapeHtml(s.title)} · expected ${escapeHtml(s.expected)}"><span class="lab-name">${escapeHtml(shortTitle(s))}<span class="lab-id">${escapeHtml(s.id)}</span></span></button>`).join("");
  for (const b of $("lab-list").querySelectorAll("button")) {
    b.addEventListener("click", () => runLabScenario(b.dataset.id, b));
  }
}

async function runLabScenario(id, btn) {
  if (labBusy) return;
  labBusy = true;
  btn.disabled = true;
  $("lab-report").innerHTML = '<span class="muted">Running from a clean start…</span>';
  const { status, json } = await api(`/api/lab/${id}`, { method: "POST" });
  btn.disabled = false;
  labBusy = false;
  if (status !== 200) return toast("The stress test failed to run", "red");
  renderLabReport(json.report);
}

const TONE_PILL = (code) => `terminal-pill ${CODE_TONE(code)}`;

function renderLabReport(r) {
  if (!r) return;
  // one aligned row per invariant: dot · name · detail · the state in words
  const checks = Object.entries(r.invariantChecks).map(([k, v]) => `
    <div class="check ${v.ok ? "pass" : "fail"}"><span class="dot"></span>
      <span class="ck">${k}</span><span class="dt">${escapeHtml(v.detail)}</span>
      <span class="st">${v.ok ? "PASS" : "FAIL"}</span></div>`).join("");
  const fills = (r.fills || []).length === 0 ? '<div class="muted">no trades</div>'
    : r.fills.map((f) => `<div class="lab-list-simple">${f.correlationId} · ${f.legs.map((l) =>
        `${l.side} ${l.qty} ${l.ticker} @ ${l.price}`).join(" + ")} · cash ${money(f.cashDelta)}</div>`).join("");
  const gate = r.gateTrace ? `
    <div class="block"><h4>The four checks (last run)</h4><div class="checks">
      <div class="check ${r.gateTrace.L1.status === "pass" ? "pass" : "fail"}"><span class="dot"></span><span class="ck">L1 sources</span><span class="dt">${r.gateTrace.L1.status}</span><span class="st">${r.gateTrace.L1.status === "pass" ? "PASS" : "FAIL"}</span></div>
      <div class="check ${r.gateTrace.L2.status === "pass" ? "pass" : r.gateTrace.L2.status === "not_reached" ? "fail" : "fail"}"><span class="dot" style="background:${r.gateTrace.L2.status === "not_reached" ? "var(--dim)" : r.gateTrace.L2.status === "pass" ? "var(--green)" : "var(--red)"}"></span><span class="ck">L2 rules</span><span class="dt">${r.gateTrace.L2.status}</span><span class="st">${r.gateTrace.L2.status === "pass" ? "PASS" : r.gateTrace.L2.status === "not_reached" ? "—" : "FAIL"}</span></div>
      <div class="check pass"><span class="dot" style="background:${r.gateTrace.L3.status === "not_reached" ? "var(--dim)" : "var(--hold)"}"></span><span class="ck">L3 sign-off</span><span class="dt">${r.gateTrace.L3.status}</span><span class="st">${r.gateTrace.L3.status === "not_reached" ? "—" : "ROUTED"}</span></div>
      <div class="check ${r.gateTrace.L4.status === "pass" ? "pass" : "fail"}"><span class="dot"></span><span class="ck">L4 record</span><span class="dt">${r.gateTrace.L4.appended} entries</span><span class="st">${r.gateTrace.L4.status === "pass" ? "PASS" : "FAIL"}</span></div>
    </div></div>` : "";
  $("lab-report").innerHTML = `
    <div class="block"><div class="lab-head">
      <span class="mono"><b>${escapeHtml(r.scenarioId)}</b></span>
      <span class="ok-badge ${r.ok ? "pass" : "fail"}">${r.ok ? "PASS" : "FAIL"}</span>
      <span class="${TONE_PILL(r.terminalCode)}">${r.terminalCode}</span>
      <span class="muted">clean start · digest ${String(r.scenarioDigest).slice(0, 12)}…</span>
    </div></div>
    <div class="block"><h4>The AI's stated reason</h4>${renderReason(r.proposalReason)}</div>
    <div class="block"><h4>Invariant checks</h4><div class="checks">${checks}</div></div>
    ${r.mismatches.length ? `<div class="block"><h4>Mismatches (expected vs actual)</h4>${r.mismatches.map((m) => `<div class="mismatch">✗ ${escapeHtml(m)}</div>`).join("")}</div>` : ""}
    ${r.warnings.length ? `<div class="block"><h4>Warnings</h4>${r.warnings.map((w) => `<div class="warning">! ${escapeHtml(w)}</div>`).join("")}</div>` : ""}
    <div class="block"><h4>Trades</h4>${fills}</div>
    ${gate}
    <div class="block"><h4>Steps</h4><div class="lab-list-simple">${r.steps.map((s) =>
      `${s.op}${s.code ? " → " + s.code : ""}${s.cid ? " [" + cidShort(s.cid) + "]" : ""}`).join("<br>")}</div></div>`;
}

/* ---------------- boot ---------------- */

$("btn-reset").addEventListener("click", resetSession);
$("sim-toggle").addEventListener("click", () => setSimControls(!simControlsOn(), true));
initSimControls();

/* Reason blocks are re-rendered constantly; one delegated listener covers all. */
document.addEventListener("click", (e) => {
  const btn = e.target.closest && e.target.closest(".reason-toggle");
  if (btn) toggleReason(btn);
  if (e.target.closest && e.target.closest("[data-show-sim]")) setSimControls(true, true);
});

window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (["1", "2", "3"].includes(e.key)) demoByOrder(Number(e.key));
  if (e.key === "r" || e.key === "R") resetSession();
});

(async function boot() {
  await refreshState();
  await loadDemoButtons();
  await loadLabList();
})();

async function refreshState() {
  const { json } = await api("/api/state");
  state = json;
  renderShell();
}
