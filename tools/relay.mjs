// Orbit7's poster. It brings signed Chainlink prices to Stellar and says when the newest one is still
// the newest. It is trusted with neither: the contracts check every signature, and anyone may post.
//
// Three processes with three keys, chosen by RELAY_SOURCE (or --source=):
//   primary  the Coinbase NAV feeds on Base        a watcher of both signed feeds; settles the vault
//   check    the US stock price feeds on Arbitrum  a watcher of both signed feeds
//   witness  Binance's stock tokens                the one poster of the witness contract
//
// Every tick (30 s; 5 min while the market is closed) a watcher reads its feed's newest rounds,
// fetches the signed report of each one the contract does not have yet (sdk/src/reports.mjs), and sends both
// in one `confirm`. If the other feed was not confirmed for COVER seconds, it does the same for that
// one, so either process keeps both feeds alive.
//
// About every ten minutes, and as soon as the contract refuses a report, it also compares the node
// lists the contract accepts with the ones Chainlink uses. If Chainlink replaced its nodes it shows
// the contract a report in which the old nodes signed for the new list, which counts at once. If
// Chainlink moved the feed to another contract it announces the new list, which counts a week later.
// If somebody announced a list that Chainlink does not use, it calls that off.
//
// In GitHub Actions each process has its own job, kept running by keep-relaying.mjs.
//
// Env: RELAYER_SECRET (never logged), RELAY_SOURCE. Optional: BASE_RPC_URL, ARBITRUM_RPC_URL,
//      STELLAR_RPC_URL, BINANCE_API_URL, INTERVAL_SECONDS (default 30).
//   node relay.mjs           one tick
//   node relay.mjs --loop    forever
//   node relay.mjs --dry     read and print, send nothing, needs no key
// Exit code 2: the key may not do what this process is for.
import { pathToFileURL } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { checkFeeds, clientFor, readLatest } from "./chainlink.mjs";
import { FLOOR_USD, readBinance } from "./binance.mjs";
import { demoRecords, postDemo } from "./demo-stocks.mjs";
import { aggregator, config, signedReport, toContract } from "../sdk/src/reports.mjs";
import { configurationOf, fromNodes, handOver, provable, toNodes } from "./nodes.mjs";
import { errorCode } from "./explain.mjs";
import { applyDue } from "./split.mjs";
import { client, deployment, send } from "./stellar.mjs";
import { existsSync, readFileSync } from "node:fs";

/** What each process looks after: its contract in deployments/testnet.json and its source. */
export const ROLES = {
  primary: { contract: "primaryFeed", source: "index" },
  check: { contract: "checkFeed", source: "check" },
  witness: { contract: "witness" },
};
const COVER = 120;
const MAX_READ_AGE = 15;
const NODES_EVERY = 600;
/** The vaults of deployments/products-testnet.json, read once: `[{ symbol, vault }]`, or none. */
let others;
export function otherVaults(file = new URL("../deployments/products-testnet.json", import.meta.url)) {
  if (others) return others;
  try {
    others = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).products.filter((p) => p.vault && p.started).map((p) => ({ symbol: p.symbol, vault: p.vault })) : [];
  } catch {
    others = [];
  }
  return others;
}

/** Fill the ready orders of the vaults beside sMAG7's: each has a queue of its own. One that fails
 *  is said and does not hold up the others. `cache` keeps the clients between ticks. */
export async function settleOthers(d, secret, cache = {}, vaults = otherVaults()) {
  const out = [];
  for (const p of vaults) {
    try {
      const vault = (cache[p.vault] ??= await client(d, p.vault, secret));
      if (!(await vault.queue()).result.length) continue;
      const tx = await vault.settle({ max: 10 });
      if (tx.result > 0) out.push(`${p.symbol} settled ${tx.result} ${(await send(tx)).slice(0, 10)}`);
    } catch (e) {
      out.push(`${p.symbol} FAILED ${short(e)}`);
    }
  }
  return out.join("; ") || null;
}

const WAITING = { 4: "market closed", 5: "stale price", 9: "sources disagree", 19: "USDC off peg", 23: "split unclear", 24: "not trading", 90: "NAV too large to compute" };

const now = () => Math.floor(Date.now() / 1000);
const log = (...a) => console.log(new Date().toISOString(), ...a);
const short = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 160);
const hex = (b) => Buffer.from(b).toString("hex");

/** Stocks whose newest round the contract does not have. `stored` is null for a stock without a price. */
export const missing = (newest, stored) => newest.filter((n, i) => !stored[i] || n.time > Number(stored[i].source_time));

/**
 * What to do about a stock's node list, given the digests Chainlink's contract uses now (`live`), the
 * feed accepts (`present`) and somebody announced (`next`, or null), and whether the present nodes can
 * show the change themselves (`proof`).
 */
export function nodeStep({ live, present, next, proof = false }) {
  if (next && next !== live) return "withdraw";
  if (live === present) return null;
  if (proof) return "replace";
  return next ? null : "propose";
}

/** The feed's quotes, one per stock, null where there is none yet. */
export async function stored(feed, symbols = SYMBOLS) {
  const all = await feed.quotes({ assets: symbols });
  try {
    return all.result;
  } catch {
    return Promise.all(symbols.map(async (s) => {
      const one = await feed.quotes({ assets: [s] });
      try {
        return one.result[0];
      } catch {
        return null;
      }
    }));
  }
}

/** The signed reports of `rounds`, as the contract takes them. One that cannot be fetched is left out. */
export async function fetchReports(source, rounds) {
  const got = await Promise.allSettled(
    rounds.map((r) => signedReport(source, SOURCES[source].feeds.find((f) => f.symbol === r.symbol).feed, r)),
  );
  const reports = [];
  const failed = [];
  got.forEach((g, i) => (g.status === "fulfilled" ? reports.push(toContract(rounds[i].symbol, g.value)) : failed.push(`${rounds[i].symbol}: ${short(g.reason)}`)));
  return { reports, failed };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const DRY = args.has("--dry");
  const INTERVAL = Number(process.env.INTERVAL_SECONDS || 30);
  const role = process.argv.find((a) => a.startsWith("--source="))?.slice(9) || process.env.RELAY_SOURCE || "primary";
  if (!ROLES[role]) throw new Error(`RELAY_SOURCE must be primary, check or witness, not "${role}"`);
  const d = deployment();
  const evm = { index: clientFor(SOURCES.index), check: clientFor(SOURCES.check) };

  if (DRY) {
    for (const key of ["index", "check"]) {
      const r = await readLatest(evm[key], SOURCES[key].feeds).catch((e) => short(e));
      log(key.padEnd(7), Array.isArray(r) ? r.map((x) => `${x.symbol} ${(Number(x.price) / 1e8).toFixed(2)}`).join(" ") : r);
    }
    const b = await readBinance(SYMBOLS).catch((e) => short(e));
    log("binance", b.quotes ? b.quotes.map((x) => `${x.symbol} ${(Number(x.price) / 1e8).toFixed(2)} ($${Math.round(Number(x.volume) / 1e8)} in the hour)`).join(" ") : b);
    return;
  }

  const secret = process.env.RELAYER_SECRET;
  if (!secret) throw new Error("missing env RELAYER_SECRET");
  const me = Keypair.fromSecret(secret).publicKey();
  const c = {};
  const connect = async (name) => (c[name] ??= await client(d, d.contracts[name], secret));

  /** Refuse to run with a key the contract does not know. */
  async function allowed() {
    const own = await connect(ROLES[role].contract);
    const who = role === "witness" ? [(await own.poster()).result] : (await own.watchers()).result;
    if (who.includes(me)) return;
    console.error(new Date().toISOString(), `not starting: this key (${me}) is not ${role === "witness" ? "the poster" : "a watcher"} of ${d.contracts[ROLES[role].contract]}, which has ${who.join(", ")}`);
    process.exit(2);
  }

  const looked = {};
  /** Bring one signed feed up to date. */
  async function watch(name) {
    const { contract, source } = ROLES[name];
    const feed = await connect(contract);
    let [newest, have] = await Promise.all([readLatest(evm[source], SOURCES[source].feeds), stored(feed)]);
    let at = now();
    const { reports: fetched, failed } = await fetchReports(source, missing(newest, have));
    // One report the contract refuses would refuse the whole call, and with it the other six stocks.
    const reports = [];
    for (const report of fetched) {
      const error = (await feed.verify({ report })).simulation?.error;
      if (!error) reports.push(report);
      else {
        failed.push(`${report.asset} refused, #${errorCode(error)}`);
        looked[name] = 0; // its nodes may have changed
      }
    }
    // What is said to be the newest round must have been read just now.
    if (now() - at > MAX_READ_AGE) [newest, at] = [await readLatest(evm[source], SOURCES[source].feeds), now()];
    const tx = await feed.confirm({ by: me, reports, newest: newest.map((n) => ({ asset: n.symbol, price: n.price, source_time: BigInt(n.time) })) });
    const confirmed = tx.result;
    const hash = await send(tx);
    return `${name} ${reports.length} new, ${confirmed} confirmed ${hash.slice(0, 10)}${failed.length ? ` (left out: ${failed.join("; ")})` : ""}`;
  }

  async function witness() {
    const own = await connect("witness");
    const { until, quotes } = await readBinance(SYMBOLS);
    if (!quotes.length) return "witness: no stock traded in three hours";
    const posts = quotes.map((r) => ({ asset: r.symbol, price: r.price, source_time: r.sourceTime, round: r.round, volume: r.volume }));
    // The contract leaves a stock under its floor as it was; say which, so the log explains the guard.
    const thin = quotes.filter((r) => r.volume < BigInt(FLOOR_USD) * 100_000_000n).map((r) => r.symbol);
    const hash = await send(await own.post({ posts, until: BigInt(until) }));
    return `witness ${hash.slice(0, 10)}${thin.length ? ` (under $${FLOOR_USD} in the hour: ${thin.join(" ")})` : ""}`;
  }

  /** Follow Chainlink's node lists for one feed. */
  async function followNodes(name) {
    if (now() - (looked[name] ?? 0) < NODES_EVERY) return;
    const { contract, source } = ROLES[name];
    const feed = await connect(contract);
    for (const f of SOURCES[source].feeds) {
      const live = (await config(source, await aggregator(source, f.feed))).digest;
      const mine = fromNodes((await feed.nodes({ asset: f.symbol })).result);
      const p = (await feed.next_nodes({ asset: f.symbol })).result;
      if (live === mine.digest && !p) continue;
      const { nodes, config: configuration } = await configurationOf(source, f.feed);
      let step = nodeStep({ live, present: mine.digest, next: p ? hex(p.nodes.digest) : null, proof: provable(mine, nodes) });
      // The right digest with other signers is as wrong as another digest.
      if (!step && JSON.stringify(p.nodes.signers.map(hex)) !== JSON.stringify(nodes.signers)) step = "withdraw";
      if (step === "withdraw") log(`${name} ${f.symbol}: called off a node list Chainlink does not use`, await send(await feed.withdraw({ by: me, asset: f.symbol })));
      if (step === "replace") log(`${name} ${f.symbol}: Chainlink replaced its nodes; the old ones signed for the new list`, (await handOver(feed, source, f, configuration)) ?? "in none of the last ten rounds, so the next look tries again");
      if (step === "propose") log(`${name} ${f.symbol}: the old nodes cannot hand over; announced Chainlink's new ones`, await send(await feed.propose({ by: me, asset: f.symbol, nodes: toNodes(nodes) })));
    }
    looked[name] = now();
  }

  /** A split a watcher announced a week ago counts from the moment the signed prices show it. */
  async function splits() {
    if (now() - (looked.splits ?? 0) < NODES_EVERY) return null;
    const done = await applyDue(d, secret);
    looked.splits = now();
    return done.join("; ") || null;
  }

  /** How long ago a feed was last confirmed. */
  async function quiet(name) {
    const q = (await stored(await connect(ROLES[name].contract))).filter(Boolean);
    return q.length ? now() - Math.max(...q.map((x) => Number(x.checked_at))) : Infinity;
  }

  async function settle() {
    const vault = await connect("vault");
    const waiting = (await vault.queue()).result.length;
    if (!waiting) return null;
    const tx = await vault.settle({ max: 10 });
    if (tx.result > 0) return `settled ${tx.result} ${(await send(tx)).slice(0, 10)}`;
    const why = (await vault.nav_info()).result.blocked_by;
    return `${waiting} waiting${why ? ` (${WAITING[why] ?? why})` : ""}`;
  }

  const settleProducts = () => settleOthers(d, secret, c);

  /** The testnet demo's tokens (demo-stocks.mjs): their prices, copied from the market this role
   *  copies for the guard, and then their queues, read all at once: there are sixty. */
  const shelves = demoRecords().filter((r) => r.posters.includes(me));
  async function demoPrices() {
    const said = [];
    for (const r of shelves) said.push(`demo ${(await postDemo(d, secret, r, (c[r.prices] ??= await client(d, r.prices, secret)))).slice(0, 10)}`);
    return said.join(" ") || null;
  }
  async function settleDemo() {
    const waiting = await Promise.all(shelves.flatMap((r) => r.tokens).map(async (e) => {
      const vault = (c[e.vault] ??= await client(d, e.vault, secret));
      return (await vault.queue()).result.length ? { symbol: e.symbol, vault: e.vault } : null;
    }));
    return waiting.some(Boolean) ? settleOthers(d, secret, c, waiting.filter(Boolean)) : null;
  }

  /** One tick; returns how many seconds to wait before the next one. */
  async function tick() {
    const out = [];
    const run = async (name, f) => {
      const r = await f().catch((e) => `${name} FAILED ${short(e)}`);
      if (r) out.push(r);
    };
    const market = (await (await connect("clock")).status()).result;
    const open = Number(market.state) === 0;
    if (role === "witness") {
      await run("witness", witness);
      await run("demo", demoPrices);
      await run("demo orders", settleDemo);
    } else {
      await run(role, () => watch(role));
      const other = role === "primary" ? "check" : "primary";
      if (open && (await quiet(other).catch(() => 0)) > COVER) await run(other, () => watch(other));
      await run("nodes", () => followNodes(role));
      await run("splits", splits);
      if (role === "primary") await run("settle", settle);
      if (role === "primary") await run("products", settleProducts);
    }
    log(out.join(" | "));
    // Closed: a heartbeat every 5 minutes, and one a second after the next open. The feed counts the
    // first move of a session only if the old price was confirmed inside it, and that move can come
    // ten seconds in.
    const untilOpen = Number(market.next_open) - now();
    return !open && untilOpen > 0 ? Math.min(300, untilOpen + 1) : INTERVAL;
  }

  // A failing read (the RPC) is tried again a few times before giving up.
  for (let i = 1; ; i++) {
    try {
      await allowed();
      if (role !== "witness") await checkFeeds(evm[ROLES[role].source], SOURCES[ROLES[role].source].feeds);
      break;
    } catch (e) {
      if (i >= 5) throw e;
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  log(`deployment ${d.deployedAt}: ${role}, ${d.contracts[ROLES[role].contract]}`);
  if (!args.has("--loop")) return void (await tick());
  for (;;) {
    const wait = await tick().catch((e) => {
      log("tick failed:", short(e));
      return INTERVAL;
    });
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  await main().catch((e) => {
    console.error(new Date().toISOString(), short(e));
    process.exit(1);
  });
