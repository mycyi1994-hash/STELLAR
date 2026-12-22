// On a trading day, how long after 09:30 until both signed prices of a stock are dated after the open
// and under an hour old together? That is the soonest a split could come into force.
//
//   node split-wait.mjs [YYYY-MM-DD]
//
// It counts the 35 whole days before that day (today, without one), so the answer is the same at any hour.
import { clientFor, roundsSince } from "./chainlink.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { regularOpen } from "./session.mjs";

const TO = Date.parse(`${process.argv[2] ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`) / 1000;
const FROM = TO - 35 * 86_400;
async function times(key) {
  const client = clientFor(SOURCES[key]);
  const out = {};
  for (const f of SOURCES[key].feeds) out[f.symbol] = (await roundsSince(client, f.feed, FROM - 2 * 86_400)).map((r) => Number(r.updatedAt));
  return out;
}
const [primary, check] = await Promise.all([times("index"), times("check")]);
const all = [];
for (const s of SYMBOLS) {
  const [a, b] = [primary[s], check[s]];
  let [i, j] = [0, 0];
  const first = new Map();
  for (let t = FROM; t <= TO; t += 60) {
    const open = regularOpen(t);
    if (open === null) continue;
    while (i + 1 < a.length && a[i + 1] <= t) i++;
    while (j + 1 < b.length && b[j + 1] <= t) j++;
    const day = new Date(t * 1000).toISOString().slice(0, 10);
    if (!first.has(day)) first.set(day, null);
    if (first.get(day) === null && a[i] <= t && b[j] <= t && t - a[i] <= 3600 && t - b[j] <= 3600 && a[i] >= open && b[j] >= open) first.set(day, (t - open) / 60);
  }
  const w = [...first.values()];
  const got = w.filter((x) => x !== null).sort((x, y) => x - y);
  all.push(...got);
  console.log(`${s}: ${got.length}/${w.length} days, median ${got[got.length >> 1]} min, longest ${got.at(-1)} min`);
}
all.sort((x, y) => x - y);
console.log(`all: ${all.length} stock-days, median ${all[all.length >> 1]} min, 90th ${all[Math.floor(all.length * 0.9)]} min, longest ${all.at(-1)} min`);
