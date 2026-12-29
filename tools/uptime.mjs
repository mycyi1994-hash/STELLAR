// The relayers' record, counted from Stellar's own history: every confirmation the three posting keys
// sent to this deployment's contracts, as Horizon lists them, and from those the share of open minutes
// in which each source had been confirmed recently enough for the guard to count it (`max_age`), for
// all seven stocks. A post of Binance's confirms only the stocks that traded the witness's floor in the
// hour before it, as in contracts/witness: the others are not counted, though the post arrived.
//
//   node uptime.mjs [--days 7]      writes ../web/public/uptime.json (the Guard tab shows it)
//
// The count starts at the relayers' first confirmations on this deployment (`from`), a few minutes
// after the contracts went up. Nothing here is the relayers' own account of themselves: a
// confirmation counts if the network applied it. It measures whether prices arrived, not whether they
// agreed; what the guard would have answered minute by minute over four months of prices is limits.mjs.
import { writeFileSync } from "node:fs";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { SYMBOLS } from "./feeds.mjs";
import { ROLES } from "./relay.mjs";
import { regularOpen, stretchOpen } from "./session.mjs";
import { client, deployment } from "./stellar.mjs";

const HORIZON = "https://horizon-testnet.stellar.org";
const days = Number(/--days[= ](\d+)/.exec(process.argv.slice(2).join(" "))?.[1] ?? 7);

async function page(url) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (r.ok) return (await r.json())._embedded.records;
      if (r.status !== 429 && r.status < 500) throw Object.assign(new Error(`Horizon: HTTP ${r.status}`), { final: true });
    } catch (e) {
      if (e.final || i >= 5) throw e;
    }
    await new Promise((r) => setTimeout(r, i * 3000));
  }
}

/** Every contract call `account` made since `from` (unix seconds): { contract, fn, args, time, ok }. */
async function calls(account, from) {
  const out = [];
  for (let cursor = ""; ; ) {
    const records = await page(`${HORIZON}/accounts/${account}/operations?order=desc&limit=200&include_failed=true${cursor && `&cursor=${cursor}`}`);
    for (const r of records) {
      const time = Date.parse(r.created_at) / 1000;
      if (time < from) return out;
      if (r.type !== "invoke_host_function" || !r.parameters?.[1]) continue;
      const [contract, fn, ...args] = r.parameters.map((p) => scValToNative(xdr.ScVal.fromXDR(p.value, "base64")));
      out.push({ contract: String(contract), fn: String(fn), args, time, ok: r.transaction_successful });
    }
    if (records.length < 200) return out;
    cursor = records.at(-1).paging_token;
  }
}

/** The open minutes of [from, to), the share of them with a confirmation at most `maxAge` old, and
 *  the longest wait for one inside an open stretch. Pure. */
export function record(times, from, to, isOpen, maxAge) {
  let [open, fresh, i, longest, until, opened] = [0, 0, -1, 0, null, null];
  for (let t = Math.ceil(from / 60) * 60; t < to; t += 60) {
    if (!isOpen(t)) {
      opened = null;
      continue;
    }
    opened ??= t;
    while (i + 1 < times.length && times[i + 1] <= t) i++;
    open++;
    if (i >= 0 && t - times[i] <= maxAge) fresh++;
    const wait = t - Math.max(times[i] ?? 0, opened);
    if (wait > longest) [longest, until] = [wait, t];
  }
  return { open_minutes: open, fresh_pct: open ? Math.round((fresh / open) * 100_000) / 1000 : null, longest_wait_s: longest, longest_wait_until: until && new Date(until * 1000).toISOString() };
}

/** For each time, the oldest of the stocks' newest confirmations at that time: [time, oldest], a time
 *  for every post. Before each stock has had one, nothing. `posts`: [{ time, stocks }], oldest first. Pure. */
export function together(posts, symbols) {
  const last = Object.fromEntries(symbols.map((s) => [s, null]));
  const out = [];
  for (const { time, stocks } of posts) {
    for (const s of stocks) last[s] = time;
    const each = Object.values(last);
    if (!each.includes(null)) out.push([time, Math.min(...each)]);
  }
  return out;
}

/** The stocks a witness post confirms: those that traded the floor in its hour. Pure. */
export const over = (posts, floor) => posts.filter((p) => BigInt(p.volume) >= BigInt(floor)).map((p) => String(p.asset));

/** Every whole hour that [from, to) touches: the percent of its open minutes with a price, never rounded
 *  up, or null when none was open. `minutes`: [time, had a price] for each open minute. Pure. */
export function byHour(minutes, from, to) {
  const start = Math.floor(from / 3600) * 3600;
  const n = Array.from({ length: Math.max(0, Math.ceil((to - start) / 3600)) }, () => [0, 0]);
  for (const [t, ok] of minutes) {
    const h = n[Math.floor((t - start) / 3600)];
    h[1]++;
    if (ok) h[0]++;
  }
  return { from: start, pct: n.map(([a, b]) => (b ? Math.floor((a / b) * 100) : null)) };
}

async function main() {
  const d = deployment();
  const to = Math.floor(Date.now() / 1000);
  const deployed = Math.max(Math.floor(Date.parse(d.deployedAt) / 1000), to - days * 86_400);
  const all = (await Promise.all(Object.values(d.keys).map((k) => calls(k, deployed)))).flat();
  const maxAge = d.guard.max_age;
  const sources = {};
  const times = {};
  const sent = (role) => all.filter((c) => c.contract === d.contracts[ROLES[role].contract] && c.fn === (role === "witness" ? "post" : "confirm"));
  const landed = (role) => sent(role).filter((c) => c.ok).sort((a, b) => a.time - b.time);
  for (const role of Object.keys(ROLES)) times[role] = landed(role).map((c) => c.time);
  const floor = (await (await client(d, d.contracts.witness)).floor()).result;
  // The times at which all seven had been confirmed: a source's own posts, or for Binance the oldest
  // of the seven stocks' newest posts over the floor.
  const seven = together(landed("witness").map((c) => ({ time: c.time, stocks: over(c.args[0], floor) })), SYMBOLS);
  const all7 = { ...times, witness: [...new Set(seven.map(([, oldest]) => oldest))] };
  // The record starts when the relayers do: the contracts are deployed first, and the posters are
  // pointed at them by the commit that follows. From the first confirmation of both sources that a
  // price needs at any open hour.
  const from = Math.max(deployed, times.primary[0] ?? deployed, times.witness[0] ?? deployed);
  for (const [role, { contract }] of Object.entries(ROLES)) {
    const mine = sent(role);
    const isOpen = (t) => (role === "check" ? regularOpen(t) : stretchOpen(t)) !== null;
    sources[role] = { contract: d.contracts[contract], confirmations: times[role].length, not_applied: mine.length - times[role].length, ...record(all7[role], from, to, isOpen, maxAge) };
  }
  // Enough for a price of all seven: the primary, and the witness or (in regular hours) the check.
  const at = Object.fromEntries(Object.keys(times).map((r) => [r, -1]));
  const count = { regular: [0, 0], other: [0, 0] };
  const minutes = [];
  for (let t = Math.ceil(from / 60) * 60; t < to; t += 60) {
    if (stretchOpen(t) === null) continue;
    const ok = (role) => {
      while (at[role] + 1 < all7[role].length && all7[role][at[role] + 1] <= t) at[role]++;
      return at[role] >= 0 && t - all7[role][at[role]] <= maxAge;
    };
    const [primary, check, witness] = [ok("primary"), ok("check"), ok("witness")];
    const hours = count[regularOpen(t) === null ? "other" : "regular"];
    hours[1]++;
    const enough = primary && (witness || (check && regularOpen(t) !== null));
    if (enough) hours[0]++;
    minutes.push([t, enough]);
  }
  const share = (n, of) => ({ open_minutes: of, pct: of ? Math.round((n / of) * 100_000) / 1000 : null });
  const [r, o] = [count.regular, count.other];
  const out = {
    generated: new Date(to * 1000).toISOString(),
    from: new Date(from * 1000).toISOString(),
    deployment: d.deployedAt,
    max_age_s: maxAge,
    source: `${HORIZON}/accounts/<key>/operations`,
    keys: d.keys,
    sources,
    // Of all seven stocks at once. A stock asked for alone has a price more often.
    enough_for_a_price: { ...share(r[0] + o[0], r[1] + o[1]), regular_hours: share(...r), other_hours: share(...o) },
    hours: byHour(minutes, from, to),
  };
  writeFileSync(new URL("../web/public/uptime.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
  console.log(JSON.stringify(out, null, 1));
}

if (import.meta.url === new URL(process.argv[1], "file:").href) await main();
