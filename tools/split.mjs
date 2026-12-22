// A stock split, on both guards. The guard's price is in the unit of the primary source (Coinbase's
// wrapped stock, which keeps its value through a split); a per-stock ratio brings the check's and the
// witness's prices into that unit. A ratio takes two things, and neither is enough alone:
//   1. a watcher announces it, and it waits a week (SPLIT_DELAY in contracts/guard);
//   2. anyone applies it, which the contract allows only at a moment when both signed prices vote and
//      are closer to each other under the announced ratio than under the one in force.
// Announce a week before the split's day and the stock keeps its price through it.
//
//   node split.mjs                               the ratios in force, what is announced, what the prices show
//   node split.mjs announce AAPL 4/1 [4/1]       a watcher (RELAYER_SECRET): check ratio, witness ratio (default 1/1)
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

/** Apply every announced ratio whose day has come and that the signed prices show. Returns what it did. */
export async function applyDue(d, secret, now = Math.floor(Date.now() / 1000)) {
  const done = [];
  for (const [name, id] of guards(d)) {
    const guard = await client(d, id, secret);
    for (const asset of SYMBOLS) {
      const next = (await guard.next_split({ asset })).result;
      if (!next || Number(next.from) > now) continue;
      const tx = await guard.apply_split({ asset });
      if (tx.simulation?.error) continue; // the prices do not show it now
      done.push(`${name} ${asset}: ratios ${shown(next.scales.check)} and ${shown(next.scales.witness)} in force ${await send(tx)}`);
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
        const [now, next] = [(await guard.scales({ asset: s })).result, (await guard.next_split({ asset: s })).result];
        const said = next ? `; announced ${shown(next.scales.check)} and ${shown(next.scales.witness)}, from ${new Date(Number(next.from) * 1000).toISOString()}` : "";
        console.log(`  ${s.padEnd(6)}check × ${shown(now.check)}, witness × ${shown(now.witness)}${said}`);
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
    return void console.log(done.length ? done.join("\n") : "nothing to apply: no announcement whose week has passed, or the signed prices do not show it now");
  }
  for (const [name, id] of guards(d)) {
    const guard = await client(d, id, secret);
    const by = guard.options.publicKey;
    const tx = action === "announce" ? await guard.announce_split({ by, asset, scales: { check: ratio(check), witness: ratio(witness) } }) : action === "withdraw" ? await guard.withdraw_split({ by, asset }) : null;
    if (!tx) throw new Error(`announce, withdraw or apply, not "${action}"`);
    console.log(`${name}: ${action} ${asset}  ${explorer(await send(tx))}`);
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) await main();
