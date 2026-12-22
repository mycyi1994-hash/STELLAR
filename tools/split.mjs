// A stock split, on both guards. The guard's price is in the unit of the primary source (Coinbase's
// wrapped stock, which keeps its value through a split); a per-stock ratio brings the check's and the
// witness's prices into that unit. A ratio takes two things, and neither is enough alone:
//   1. a watcher announces it. It waits a week (SPLIT_DELAY in contracts/guard) and lapses a week
//      after that (SPLIT_WINDOW). A ratio changes by the step a split makes or not at all: a whole
//      number for one up to twenty, either way round, or three for two;
//   2. anyone applies it, which the contract allows only in regular hours, at a moment when both
//      signed prices are of that session and of the last hour, both vote, the stock passes under
//      the new ratios, and each changed source is near the primary under it: the check within
//      1%, the witness within 2%. The witness's ratio goes in only at a moment when the witness
//      votes too, with the check's or after it.
// A number that went in one off can be put right: where the last step was k for one, k - 1 or k + 1
// for one can be announced from the ratio before it, for two weeks after that step (MEND_WINDOW).
// Nobody knows ahead how Binance's token will count a split, so name the same ratio for both: the
// check's goes in on the split's morning, the witness's with it or later if Binance shows it, and
// never if Binance keeps the token's value (then `withdraw` the rest, or let it lapse).
// Announce between two weeks and one week before the split's day and the stock keeps its price.
//
//   node split.mjs                               the ratios in force, what is announced, what the prices show
//   node split.mjs announce AAPL 4/1 [1/1]       a watcher (RELAYER_SECRET): the check's ratio, then the
//                                                witness's (default: the same). Each is the ratio to be in
//                                                force, so after a 2/1 a three-for-one is 6/1
//   node split.mjs withdraw AAPL                 a watcher calls the announcement off
//   node split.mjs apply AAPL                    anyone (RELAYER_SECRET or SECRET of any funded account)
import { SYMBOLS } from "./feeds.mjs";
import { client, deployment, explorer, send } from "./stellar.mjs";

/** The guards that read the stock feeds: the 24/5 one and the one for regular hours. */
export const guards = (d) => ["guard", "strictGuard"].filter((name) => d.contracts[name]).map((name) => [name, d.contracts[name]]);

/** "4/1" as the contract's Ratio. */
export function ratio(text = "1/1") {
  const m = /^(\d+)\/(\d+)$/.exec(text);
  if (!m || !Number(m[1]) || !Number(m[2])) throw new Error(`a ratio is two whole numbers, like 4/1, not "${text}"`);
  return { n: Number(m[1]), d: Number(m[2]) };
}
const shown = (r) => `${r.n}/${r.d}`;

/** Seconds an announcement can be applied in, from its day (SPLIT_WINDOW in contracts/guard). */
export const SPLIT_WINDOW = 7 * 86400;

/** Whether `next` is the split next to the one that made `old` out of `before` (`next_to` in
 *  contracts/guard): k - 1 or k + 1 for one where that was k for one, and likewise one for k. */
export function nextTo(next, old, before) {
  const lowest = (a, b) => [(a.n * b.d) / gcd(a.n * b.d, a.d * b.n), (a.d * b.n) / gcd(a.n * b.d, a.d * b.n)];
  const [[n0, d0], [n1, d1]] = [lowest(old, before), lowest(next, before)];
  const beside = (a, b) => a >= 2 && Math.abs(a - b) === 1 && b >= 2 && b <= MAX_SPLIT;
  return (d0 === 1 && d1 === 1 && beside(n0, n1)) || (n0 === 1 && n1 === 1 && beside(d0, d1));
}

/** How long after a stock's last step the split next to it can be announced (MEND_WINDOW). */
export const MEND_WINDOW = 14 * 86400;
/** The largest step a ratio takes at once (MAX_SPLIT in contracts/guard). */
export const MAX_SPLIT = 20;
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Whether the step from ratio `old` to `new` is one a split makes, as the guard counts it: a whole
 *  number for one up to twenty, either way round, or three for two. */
export function aSplit(next, old) {
  const [x, y] = [next.n * old.d, next.d * old.n];
  const [large, small] = [Math.max(x, y) / gcd(x, y), Math.min(x, y) / gcd(x, y)];
  return (small === 1 && large >= 2 && large <= MAX_SPLIT) || (large === 3 && small === 2);
}

/**
 * Apply every announced ratio whose day has come, as far as the prices show it. One announcement can
 * go in in two steps (the check's ratio, later the witness's), so it is tried for as long as it is
 * there. Returns what it did.
 */
export async function applyDue(d, secret, now = Math.floor(Date.now() / 1000)) {
  const done = [];
  for (const [name, id] of guards(d)) {
    const guard = await client(d, id, secret);
    for (const asset of SYMBOLS) {
      const next = (await guard.next_split({ asset })).result;
      if (!next || Number(next.from) > now) continue;
      const tx = await guard.apply_split({ asset });
      if (tx.simulation?.error) continue; // the prices do not show it now
      const hash = await send(tx);
      const is = (await guard.scales({ asset })).result;
      done.push(`${name} ${asset}: check × ${shown(is.check)}, witness × ${shown(is.witness)} in force ${hash}`);
    }
  }
  return done;
}

async function main() {
  const d = deployment();
  const [action, asset, check, witness] = process.argv.slice(2);
  const secret = process.env.RELAYER_SECRET || process.env.SECRET;
  if (!action) {
    for (const [name, id] of guards(d)) {
      const guard = await client(d, id);
      console.log(`${name} ${id}`);
      for (const s of SYMBOLS) {
        const [now, was, next] = [(await guard.scales({ asset: s })).result, (await guard.was({ asset: s })).result, (await guard.next_split({ asset: s })).result];
        const day = (t) => new Date(Number(t) * 1000).toISOString().slice(0, 16) + "Z";
        const said = next ? `; announced ${shown(next.scales.check)} and ${shown(next.scales.witness)}, from ${day(next.from)} to ${day(Number(next.from) + SPLIT_WINDOW)}` : "";
        const before = shown(was.check) === shown(now.check) && shown(was.witness) === shown(now.witness) ? "" : ` (before: ${shown(was.check)} and ${shown(was.witness)})`;
        console.log(`  ${s.padEnd(6)}check × ${shown(now.check)}, witness × ${shown(now.witness)}${before}${said}`);
      }
    }
    // What a split looks like before any ratio: the check's price a whole multiple away.
    const [primary, other] = await Promise.all(["primaryFeed", "checkFeed"].map(async (c) => (await (await client(d, d.contracts[c])).quotes({ assets: SYMBOLS })).result));
    console.log("\nprimary price / check price, as the feeds hold them now");
    SYMBOLS.forEach((s, i) => console.log(`  ${s.padEnd(6)}${(Number(primary[i].price) / Number(other[i].price)).toFixed(4)}`));
    return;
  }
  if (!SYMBOLS.includes(asset)) throw new Error(`which stock? one of ${SYMBOLS.join(" ")}`);
  if (!secret) throw new Error("missing env RELAYER_SECRET (a watcher's key) or, to apply, SECRET of any funded account");
  if (action === "apply") {
    const done = await applyDue(d, secret);
    return void console.log(done.length ? done.join("\n") : "nothing to apply: no announcement in its week, or the prices do not show it now (regular hours, both signed prices of the last hour)");
  }
  if (!["announce", "withdraw"].includes(action)) throw new Error(`announce, withdraw or apply, not "${action}"`);
  for (const [name, id] of guards(d)) {
    const guard = await client(d, id, secret);
    const by = guard.options.publicKey;
    let tx;
    if (action === "announce") {
      const scales = { check: ratio(check), witness: ratio(witness || check) };
      const [now, was, stepped] = [(await guard.scales({ asset })).result, (await guard.was({ asset })).result, Number((await guard.stepped({ asset })).result)];
      const mend = stepped > 0 && Date.now() / 1000 <= stepped + MEND_WINDOW;
      for (const k of ["check", "witness"]) {
        const [a, b, w] = [scales[k], now[k], was[k]];
        if (a.n * b.d !== b.n * a.d && !aSplit(a, b) && !(mend && nextTo(a, b, w))) throw new Error(`${name}: the ${k}'s ratio is ${shown(b)} and was ${shown(w)} before. ${shown(a)} is no split's step from it (a whole number for one up to ${MAX_SPLIT}, either way round, or three for two), nor the split next to the last one within two weeks of it`);
      }
      tx = await guard.announce_split({ by, asset, scales });
    } else tx = await guard.withdraw_split({ by, asset });
    console.log(`${name}: ${action} ${asset}  ${explorer(await send(tx))}`);
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) await main();
