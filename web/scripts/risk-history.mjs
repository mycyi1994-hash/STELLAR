// Derive compact hourly marks from the checked-in seven Chainlink Base histories.
// This November–December window is entirely EST and has no market holiday.
// A mark uses the last answer published by that hour, never a later round.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const raw = readFileSync(new URL("../../tools/data/feed-history.json", import.meta.url));
const { series, summary } = JSON.parse(raw);
const from = Date.parse(summary.window.from) / 1000;
const to = Date.parse(summary.window.to) / 1000;
const names = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"];
const marks = [],
  closures = [];
let first;
for (let t = from + 3600; t < to; t += 3600) {
  const phase = (t - from) % (7 * 86400);
  if (phase === 0 || phase >= 5 * 86400) {
    if (phase === 5 * 86400) closures.push([t, t + 2 * 86400]);
    continue;
  }
  const prices = names.map((s) => {
    const r = series[s].findLast((r) => r.updatedAt <= t);
    if (!r || r.updatedAt < t - phase || !(+r.answer > 0)) throw Error("Missing this session: " + s);
    return +r.answer;
  });
  first ??= prices;
  const legs = prices.map((v, i) => +(v / first[i]).toFixed(9));
  const ratio = legs.reduce((sum, v) => sum + v, 0) / names.length;
  marks.push({ t, r: +ratio.toFixed(9), legs });
}
export const history = { names, sha256: createHash("sha256").update(raw).digest("hex"), closures, marks };
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  writeFileSync(new URL("../src/riskHistory.json", import.meta.url), JSON.stringify(history) + "\n");
}
