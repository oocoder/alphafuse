// Tag / label — .leg, the fill legs in the Fills panel. This is the only
// tag-shaped primitive in ui/style.css; no separate .tag class exists, so the
// story documents the real one instead of inventing a parallel class.

const leg = ({ side = "buy", qty = 120, ticker = "AAPL" }) =>
  `<span class="leg ${side}">${side.toUpperCase()} ${qty} ${ticker}</span>`;

const fillRow = (inner, time = "14:02:11") =>
  `<div class="fill-row">${inner}<span class="muted">${time}</span></div>`;

export default {
  title: "Base/Tag (fill leg)",
  render: (args) => `<div class="fills mono">${fillRow(leg(args))}</div>`,
  argTypes: {
    side: {
      control: { type: "radio" },
      options: ["buy", "sell"],
      description: "tone modifier on .leg",
    },
    qty: { control: "number" },
    ticker: { control: "text" },
  },
  args: { side: "buy", qty: 120, ticker: "AAPL" },
};

export const Buy = { args: { side: "buy", qty: 120, ticker: "AAPL" } };

export const Sell = { args: { side: "sell", qty: 60, ticker: "TSLA" } };

export const AllTones = {
  render: () =>
    `<div class="fills mono">${
      fillRow(leg({ side: "buy", qty: 120, ticker: "AAPL" }), "14:02:11") +
      fillRow(leg({ side: "sell", qty: 60, ticker: "TSLA" }), "14:02:12") +
      fillRow(
        leg({ side: "buy", qty: 40, ticker: "MSFT" }) +
          leg({ side: "sell", qty: 40, ticker: "NVDA" }),
        "14:02:13",
      )
    }</div>`,
};
