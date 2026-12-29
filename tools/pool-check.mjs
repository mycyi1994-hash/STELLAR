// Checks a Blend pool's oracle before the pool is made, or after. Blend fixes a pool's oracle for good
// when the pool is deployed, and one oracle has to price every token in it. Reads only: no key, nothing sent.
//
//   npm run pool-check -- --pool <Blend pool>
//   npm run pool-check -- --oracle <contract> --token <collateral> --token <dollar>
//
// It works for any SEP-40 oracle on testnet. Of ours (NavFeed, FeedRouter) it also reads what they are
// made of: the guard behind them, whether each stock token is counted in the right unit, and what is
// refused right now and why. Ends with exit code 1 if something would make the pool unusable or unsafe.
import { pathToFileURL } from "node:url";
import { explainCode, nyTime, stateText } from "./explain.mjs";
import { client, deployment } from "./stellar.mjs";

const DAY = 86_400;
const pct = (x) => `${(Math.round(x * 10) / 10).toString()}%`;
const short = (id) => `${id.slice(0, 4)}…${id.slice(-4)}`;
/** The largest fall of each stock from a close to the next opening since May 2012, in percent (docs/market.md). */
export const WORST_NIGHT = { META: 24.5, NVDA: 19.3, TSLA: 14.9, AAPL: 13.0, MSFT: 11.9, AMZN: 11.8, GOOGL: 11.7 };
/** Functions by which somebody could change what an oracle answers. */
const CHANGES = /^(set_|add_|remove_|update_|upgrade|pause|unpause|propose_|accept_|transfer_|migrate)/;

/**
 * What to say of a pool, from what was read of it. Each line is [state, text]: `ok`, `note` for what its
 * maker should know, `STOP` for what has to be changed before the pool is made.
 *
 * oracle:   { sep40, functions, decimals }
 * reserves: [{ token, name, decimals, price, time, functions, guarded, listed?, ratio?, collateral? }]
 *           guarded: its price comes from the guard; collateral: what the pool was told of it;
 *           listed: NavFeed's entry for the token; ratio: shares a token, 7 decimals, as its contract reports
 * guard:    { reason, state, regular, nextOpen, strict, coins } or null; state: 0 while the market is open;
 *           regular: it is between 09:30 and 16:00 New York; coins: it prices coins, at every hour
 */
export function judge({ oracle, reserves, guard, now }) {
  const out = [];
  const say = (state, text) => out.push([state, text]);
  if (!oracle.sep40) {
    say("STOP", "the oracle does not answer SEP-40's lastprice(asset) and decimals(), which is all Blend asks");
    return out;
  }
  say("ok", `the oracle answers SEP-40, with ${oracle.decimals} decimals`);
  const levers = oracle.functions.filter((f) => CHANGES.test(f));
  if (levers.length) say("note", `the oracle can be changed after the pool is made: ${levers.join(", ")}. Find out who holds that`);
  else say("ok", "the oracle has no function that changes it");

  // A guard refuses on purpose while its market is shut. In open hours the same silence may be a source
  // that stopped, and a pool should not be made on an oracle that has not answered once.
  const shut = !!guard && (guard.state !== 0 || (guard.strict && !guard.regular));
  for (const r of reserves) {
    const name = `${r.name} (${short(r.token)})`;
    if (r.price === null && r.guarded && guard?.reason && shut) {
      const opens = guard.nextOpen > now ? `. Opens ${nyTime(guard.nextOpen)}` : "";
      say("note", `${name}: no price now, on purpose: #${guard.reason}, ${explainCode(guard.reason)}${opens}`);
    } else if (r.price === null && r.guarded && guard?.reason && (!r.listed || r.ratio === undefined || within(r))) {
      say("STOP", `${name}: no price now, although the market is open: #${guard.reason}, ${explainCode(guard.reason)} Ask again before the pool is made. If it lasts, a source has stopped or the stock trades too little`);
    } else if (r.price === null && r.listed && r.ratio !== undefined && !within(r)) {
      say("STOP", `${name}: no price, because its contract reports ${Number(r.ratio) / 1e7} shares a token and the oracle takes ${Number(r.listed.min) / 1e7} to ${Number(r.listed.max) / 1e7}. A split that only one side has counted looks like this`);
    } else if (r.price === null) {
      say("STOP", `${name}: the oracle has no price for it. Blend then fails every loan, withdrawal and liquidation of an account that holds it, whatever else the account holds`);
    } else if (now - r.time > DAY) {
      say("STOP", `${name}: its price is ${Math.floor((now - r.time) / 3600)} hours old, and Blend refuses one older than 24`);
    } else {
      say("ok", `${name}: $${r.price < 10 ? r.price.toFixed(4) : r.price.toFixed(2)}, ${Math.max(0, now - r.time)} s old`);
    }
    if (r.decimals !== undefined && r.collateral?.decimals !== undefined && r.decimals !== r.collateral.decimals) say("STOP", `${name}: the token has ${r.decimals} decimals and the pool was told ${r.collateral.decimals}`);

    // The unit. A right share price times the wrong number of shares is a wrong price, by the whole split.
    const reports = r.functions.includes("convert_to_assets");
    if (r.listed) {
      if (reports && r.listed.shares === "One") say("STOP", `${name}: its contract reports how many shares a token stands for, and the oracle counts one. After a ten for one split it would be worth ten times too much or too little`);
      else if (r.listed.unit === "Share") say("ok", `${name}: counted in the shares its contract reports${r.ratio !== undefined ? `, ${Number(r.ratio) / 1e7} now` : ""}; no price while only one side has counted a split`);
      else if (r.listed.ticker in WORST_NIGHT) say("note", `${name}: counted as one share for good. Right only if a token keeps its count and its value through a split`);
      if (r.collateral?.lends > 0) {
        const worst = WORST_NIGHT[r.listed.ticker];
        const fall = 100 - r.collateral.lends;
        if (worst) say(fall > worst + 5 ? "ok" : "STOP", `${name}: lends up to ${pct(r.collateral.lends)}, so bad debt starts after a fall of ${pct(fall)}. The largest since 2012 while the market was shut is ${pct(worst)}${fall > worst + 5 ? "" : ", and the liquidator needs about 5 more"}`);
      }
    } else if (reports) say("note", `${name}: its contract reports how many shares a token stands for. Find out whether this oracle multiplies by it`);
  }

  if (guard?.coins) say("note", "while the oracles behind the guard disagree or stop, nobody borrows, withdraws collateral or liquidates. Paying back and adding collateral go on");
  else if (guard) {
    say("note", `while the guard has no price${guard.strict ? " (every hour outside 09:30 to 16:00 New York)" : ""}, nobody borrows, withdraws collateral or liquidates. Paying back and adding collateral go on`);
    say(guard.strict ? "ok" : "note", guard.strict ? "both prices the guard needs are signed by Chainlink's nodes" : "at night the second price is one our own key posts. For real money use the strict guard");
  } else if (!out.some(([s]) => s === "STOP")) say("note", "nothing here says whether this oracle knows when the stock market is shut. Ask it on a Sunday");
  return out;
}
const within = (r) => r.ratio >= r.listed.min && r.ratio <= r.listed.max;

const read = async (call) => {
  try {
    const tx = await call;
    return tx.simulation?.error ? undefined : tx.result;
  } catch {
    return undefined;
  }
};
const functions = (c) => c.spec.funcs().map((f) => String(f.name));

/** Everything `judge` needs, read from the chain. */
export async function look(d, { pool, oracle, tokens }) {
  let lent = {};
  if (pool) {
    const p = await client(d, pool);
    if (!functions(p).includes("get_reserve_list")) throw new Error(`${pool} is not a Blend pool`);
    oracle = (await p.get_config()).result.oracle;
    tokens = (await p.get_reserve_list()).result;
    const all = await Promise.all(tokens.map(async (asset) => (await p.get_reserve({ asset })).result.config));
    const most = Math.max(...all.map((c) => Number(c.l_factor))) / 1e7;
    lent = Object.fromEntries(tokens.map((t, i) => [t, { decimals: Number(all[i].decimals), lends: (Number(all[i].c_factor) / 1e7) * most * 100 }]));
  }
  const o = await client(d, oracle);
  const has = functions(o);
  const sep40 = has.includes("lastprice") && has.includes("decimals");
  const decimals = sep40 ? Number(await read(o.decimals())) : 0;
  // A router hands each token to a feed of its own.
  const routes = has.includes("routes") ? ((await read(o.routes())) ?? []) : [];
  const feeds = new Map();
  const feedOf = async (token) => {
    const id = routes.find((r) => r.token === token)?.feed ?? oracle;
    if (!feeds.has(id)) feeds.set(id, id === oracle ? o : await client(d, id));
    const f = feeds.get(id);
    const own = functions(f);
    if (!own.includes("stocks") || !own.includes("guard")) return {};
    const stock = (await read(f.stocks()))?.find((x) => x.token === token);
    return { guard: stock || (await read(f.vault())) === token ? await read(f.guard()) : undefined, stock };
  };
  const listing = new Map();
  for (const token of tokens) listing.set(token, await feedOf(token));

  const reserves = await Promise.all(tokens.map(async (token) => {
    const t = await client(d, token);
    const own = functions(t);
    const p = sep40 ? await read(o.lastprice({ asset: { tag: "Stellar", values: [token] } })) : null;
    const { stock, guard } = listing.get(token);
    const by = stock?.shares.tag === "Reported" ? stock.shares.values[0] : null;
    const reported = by ? await client(d, by.by) : null;
    const ratio = reported ? await read(functions(reported).includes("convert_to_assets") ? reported.convert_to_assets({ shares: 10_000_000n }) : reported.per_token()) : undefined;
    return {
      token,
      name: (await read(t.symbol())) ?? "a token",
      decimals: Number(await read(t.decimals())),
      functions: own,
      price: p ? Number(p.price) / 10 ** decimals : null,
      time: p ? Number(p.timestamp) : 0,
      ...(stock ? { listed: { ticker: String(stock.ticker), shares: stock.shares.tag, unit: stock.unit?.tag ?? "Token", min: by?.min, max: by?.max } } : {}),
      ...(ratio === undefined ? {} : { ratio }),
      guarded: !!guard,
      collateral: lent[token],
    };
  }));

  const id = [...listing.values()].find((x) => x.guard)?.guard;
  let guard = null;
  if (id) {
    const g = await client(d, id);
    // A basket's token is priced through its vault, from some of the seven.
    const named = [...listing.values()].flatMap((x) => (x.stock ? [String(x.stock.ticker)] : []));
    const basket = [...listing.values()].some((x) => x.guard && !x.stock);
    const v = await read(g.verdict({ assets: basket || !named.length ? Object.keys(WORST_NIGHT) : named }));
    const cfg = await read(g.config());
    guard = { id, reason: Number(v.reason), state: Number(v.market.state), regular: Number(v.market.regular_open) > 0, nextOpen: Number(v.market.next_open), strict: cfg.witness_alone === false, coins: named.length > 0 && !named.some((t) => t in WORST_NIGHT) };
  }
  return { oracle: { id: oracle, sep40, functions: has, decimals }, reserves, guard, now: Math.floor(Date.now() / 1000) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const a = process.argv;
  const all = (name) => a.flatMap((x, i) => (x === name && a[i + 1] ? [a[i + 1]] : []));
  const [pool] = all("--pool");
  const [oracle] = all("--oracle");
  const tokens = all("--token");
  if (!pool && !(oracle && tokens.length)) {
    console.log("npm run pool-check -- --pool <Blend pool>\nnpm run pool-check -- --oracle <contract> --token <collateral> --token <dollar>");
    process.exit(2);
  }
  const facts = await look(deployment(), { pool, oracle, tokens }).catch((e) => {
    console.log(`Not checked: ${String(e.message).split("\n")[0]}`);
    process.exit(2);
  });
  console.log(`oracle ${facts.oracle.id}${facts.guard ? `\nguard  ${facts.guard.id}, the market is ${stateText(facts.guard.state)}` : ""}\n`);
  const said = judge(facts);
  for (const [state, text] of said) console.log(`  ${state.padEnd(4)}  ${text}`);
  const stops = said.filter(([s]) => s === "STOP").length;
  console.log(stops ? `\nNot ready: ${stops} to fix. The oracle of a pool cannot be changed once it is made.` : "\nReady to try on testnet.");
  if (stops) process.exitCode = 1;
}
