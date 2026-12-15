// Deterministic availability model over the two checked-in Chainlink archives.
// This isolates disagreement around round boundaries. No RPC calls or testnet TXs.
import { readFileSync } from "node:fs";
import { lastAt } from "./chainlink.mjs";
import { SYMBOLS } from "./feeds.mjs";

const load = kind => JSON.parse(readFileSync(new URL("./data/" + kind + "-history.json", import.meta.url)));
const { series, summary } = load("feed");
const { check } = load("gap");
const from = Date.parse(summary.window.from) / 1000;
const to = Date.parse(summary.window.to) / 1000;
const step = 10; // Three workers each reading every 30 s, staggered by 10 s.
const fresh = 300;
const windowSeconds = 45;

// Cache whole-snapshot equality by source and second for all modeled outages.
function snapshots(history) {
  const rows = [];
  for (let t = from; t < to; t += step) {
    const prices = SYMBOLS.map(s => lastAt(history[s], t));
    if (prices.some(p => !p)) throw new Error("History does not cover the requested window");
    rows.push(prices.map(p => [p.round, p.answer, p.updatedAt].join("/")).join("|"));
  }
  return rows;
}

const archives = [snapshots(series), snapshots(check)];
const count = archives[0].length;

function replay(off) {
  const votes = [[], []];
  const checked = [0, 0];
  let windows = 0, stale = 0, longest = 0, streak = 0;
  for (let i = 0; i < count; i++) {
    const time = from + i * step;
    const signer = i % 3;
    if (!off(signer, time)) {
      for (let j = 0; j < 2; j++) {
        const snapshot = archives[j][i];
        for (let k = 0; k < 3; k++) {
          const v = votes[j][k];
          if (k !== signer && v && time - v.time <= windowSeconds && v.snapshot === snapshot) {
            checked[j] = Math.max(checked[j], v.time);
          }
        }
        votes[j][signer] = { time, snapshot };
      }
    }
    // Same window as gap.mjs (EST, no holiday). Omit the cold-start first minute.
    const ny = new Date((time - 5 * 3600) * 1000);
    const wd = ny.getUTCDay();
    const inSession = ny.getUTCHours() >= 20 ? wd <= 4 : wd >= 1 && wd <= 5;
    if (!inSession || time < from + 60) {
      streak = 0;
      continue;
    }
    windows++;
    if (time - Math.min(...checked) > fresh) {
      stale++;
      longest = Math.max(longest, ++streak);
    } else {
      streak = 0;
    }
  }
  return { windows, stale, longestStaleSeconds: longest * step };
}

const start = Date.parse("2026-12-02T15:00:00Z") / 1000;
const result = {
  model: "10-second intervals; zero RPC and inclusion delay; confirmation liveness only",
  window: summary.window,
  allHealthy: replay(() => false),
  oneOffline: replay(signer => signer === 1),
  twoOfflineForOneHour: replay((signer, t) => signer !== 0 && t >= start && t < start + 3600),
};
console.log(JSON.stringify(result, null, 2));
