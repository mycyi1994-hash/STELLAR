// Orbit7 relayer.
//
// Every tick it reads the latest round of the index feeds (NAV, Base), the backup market (Binance
// bStocks, last traded minute) and the check feeds (US stock price, Arbitrum), posts each set to
// its PriceRelay on Stellar, then settles any orders in the vault that are ready. One source failing
// does not stop the others: the guard needs two that agree. A post carries each feed's own round id and updatedAt; an unchanged round is
// a heartbeat that refreshes checked_at. The relay contract only accepts newer source times and
// bounded moves, so this process is trusted to be live and to copy prices faithfully (anyone can
// check the copy with `npm run verify`).
//
// An order fills at the first index price confirmed fill_delay (20 s) after it was placed. A price
// read here must therefore land within that delay, or someone who saw it move on Base could order
// against a stale Stellar price: a set read more than MAX_READ_AGE seconds before it is sent is
// read again.
//
// Env: RELAYER_SECRET (never logged). Optional: BASE_RPC_URL, ARBITRUM_RPC_URL, STELLAR_RPC_URL,
//      BINANCE_API_URL, INTERVAL_SECONDS (default 30).
//   node relay.mjs           one tick
//   node relay.mjs --loop    forever (every 5 min while the market is closed)
//   node relay.mjs --dry     read and print, send nothing
import { SOURCES } from "./feeds.mjs";
import { checkFeeds, clientFor, readLatest } from "./chainlink.mjs";
import { readBinance, BINANCE_NAME } from "./binance.mjs";
import { client, deployment, send } from "./stellar.mjs";

const MAX_READ_AGE = 15;
const WAITING = { 4: "market closed", 5: "stale price", 9: "sources disagree" };
const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry");
const LOOP = args.has("--loop");
const INTERVAL = Number(process.env.INTERVAL_SECONDS || 30);

const d = deployment();
const chainlink = (key) => {
  const evm = clientFor(SOURCES[key]);
  return { key, ...SOURCES[key], evm, load: () => readLatest(evm, SOURCES[key].feeds) };
};
const symbols = SOURCES.index.feeds.map((f) => f.symbol);
const sources = [
  chainlink("index"),
  { key: "backup", name: BINANCE_NAME, load: () => readBinance(symbols) },
  chainlink("check"),
];
for (const s of sources) if (s.evm) await checkFeeds(s.evm, s.feeds);
const RELAY = { index: "indexRelay", backup: "backupRelay", check: "checkRelay" };
console.log(`deployment ${d.deployedAt}: vault ${d.contracts.vault}, relays ${sources.map((s) => d.contracts[RELAY[s.key]]).join(" ")}`);

const now = () => Math.floor(Date.now() / 1000);
const fmt = (reads) => reads.map((r) => `${r.symbol} ${(Number(r.price) / 1e8).toFixed(2)}`).join(" ");

async function read(s) {
  return { at: now(), reads: await s.load() };
}

let stellar;
async function clients() {
  if (stellar) return stellar;
  const secret = process.env.RELAYER_SECRET;
  if (!secret) throw new Error("missing env RELAYER_SECRET");
  stellar = {
    index: await client(d, d.contracts.indexRelay, secret),
    backup: await client(d, d.contracts.backupRelay, secret),
    check: await client(d, d.contracts.checkRelay, secret),
    vault: await client(d, d.contracts.vault, secret),
    clock: await client(d, d.contracts.clock),
  };
  return stellar;
}

async function post(c, s, snap) {
  if (now() - snap.at > MAX_READ_AGE) snap = await read(s);
  const posts = snap.reads.map((r) => ({ asset: r.symbol, price: r.price, source_time: r.sourceTime, round: r.round }));
  const hash = await send(await c.post({ posts }));
  return `${s.key} ${hash.slice(0, 10)}`;
}

/** One tick; returns how many seconds to wait before the next one. */
async function tick() {
  const snaps = await Promise.allSettled(sources.map(read));
  if (DRY) {
    sources.forEach((s, i) => {
      const r = snaps[i];
      console.log(new Date().toISOString(), s.key.padEnd(6), r.status === "fulfilled" ? fmt(r.value.reads) : `FAILED ${short(r.reason)}`);
    });
    return INTERVAL;
  }
  const c = await clients();
  const out = [];
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    const r = snaps[i];
    if (r.status === "rejected") out.push(`${s.key} FAILED ${short(r.reason)}`);
    else out.push(await post(c[s.key], s, r.value).catch((e) => `${s.key} FAILED ${short(e)}`));
  }
  const queue = (await c.vault.queue()).result;
  if (queue.length > 0) {
    const tx = await c.vault.settle({ max: 10 });
    const filled = tx.result;
    if (filled > 0) out.push(`settled ${filled} ${(await send(tx)).slice(0, 10)}`);
    else {
      const why = (await c.vault.nav_info()).result.blocked_by;
      out.push(`${queue.length} waiting${why ? ` (${WAITING[why] ?? why})` : ""}`);
    }
  }
  console.log(new Date().toISOString(), out.join(" | "));
  // Closed: a heartbeat every 5 minutes, but wake at the next open so the first post is not late.
  const status = (await c.clock.status()).result;
  if (Number(status.state) === 0) return INTERVAL;
  const untilOpen = Number(status.next_open) - now();
  return untilOpen > 0 ? Math.min(300, Math.max(INTERVAL, untilOpen)) : INTERVAL;
}

const short = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 160);

if (LOOP) {
  for (;;) {
    const wait = await tick().catch((e) => {
      console.error(new Date().toISOString(), "tick failed:", short(e));
      return INTERVAL;
    });
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
} else {
  await tick();
}
