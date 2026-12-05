/**
 * Story-side mirror of renderReason() in ui/app.js.
 *
 * ui/app.js is a classic <script> (no modules, no build step) so it cannot be
 * imported here; the markup and class names below are the same ones the app
 * emits, and tests/ui_reason_test.ts asserts them against the real source.
 */

export const REASON_LABEL = "model's stated reason · unverified";
export const REASON_CLAMP_CHARS = 180;

/** The reason block: labelled, escaped, clamped past ~3 lines. */
export function reasonHtml(rationale) {
  const text = typeof rationale === "string" ? rationale.trim() : "";
  const label = `<div class="reason-label">${REASON_LABEL}</div>`;
  if (!text) {
    return `<div class="reason legacy">${label}<div class="reason-text">no reason recorded</div></div>`;
  }
  const clamp = text.length > REASON_CLAMP_CHARS;
  return `<div class="reason">${label}
    <div class="reason-text${clamp ? " clamped" : ""}">${escapeHtml(text)}</div>
    ${
    clamp
      ? '<button class="reason-toggle" type="button" aria-expanded="false">show more</button>'
      : ""
  }
  </div>`;
}

export function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (
      c,
    ) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]),
  );
}

/** Wires the expand toggle inside a rendered story fragment. */
export function mount(html) {
  const host = document.createElement("div");
  host.innerHTML = html;
  for (const btn of host.querySelectorAll(".reason-toggle")) {
    btn.addEventListener("click", () => {
      const body = btn.closest(".reason").querySelector(".reason-text");
      const expanded = body.classList.toggle("clamped") === false;
      btn.setAttribute("aria-expanded", String(expanded));
      btn.textContent = expanded ? "show less" : "show more";
    });
  }
  return host;
}

export const SHORT_REASON =
  "Two independent publishers carried the cited guidance cut; trimming reduces concentration risk ahead of the ruling.";

export const LONG_REASON =
  "Three independent publishers reported a coordinated regulatory inquiry across two jurisdictions touching the company's core advertising business within the past six hours; the cited filings describe preliminary findings of non-compliance with a disclosure rule, and while no fine has been levied yet, the near-simultaneous reporting from unrelated outlets corroborates the claim strongly enough to warrant de-risking the position ahead of further developments, rotating the proceeds into the standard short-duration treasury sleeve rather than leaving them exposed to single-name headline risk.";

export const NO_ACTION_REASON =
  "Reviewed the latest headlines for every held ticker; no publisher reported material negative news in the lookback window, and the two borderline supplier-delay mentions did not meet the corroboration bar, so no trim is warranted today.";
