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
// One key per relay. The guard pins a different relayer key for each of the three relays, so each
// relay is posted by its own process with its own key, and RELAY_SOURCE (or --source=) says which:
//   primary  (default) posts the primary relay (Coinbase NAV) and settles the vault. It also posts
//            any other relay whose on-chain relayer() is still this same key: before the relays
//            are handed to their own keys, one key runs all three, as it always did, and says so
//            in the log. A relay handed over is no longer posted by it, from the next tick on.
//   backup   posts only the Binance relay.
//   check    posts only the Arbitrum relay.
// It refuses to start (exit code 2) when its key is not the on-chain relayer() of the relay it is for.
//
// In GitHub Actions each relay has its own job, and keep-relaying.mjs runs this script there: it
// starts it again when it stops or hangs, and starts another relay's job when that relay goes quiet.
//
// Env: RELAYER_SECRET (never logged), RELAY_SOURCE. Optional: BASE_RPC_URL, ARBITRUM_RPC_URL,
//      STELLAR_RPC_URL, BINANCE_API_URL, INTERVAL_SECONDS (default 30).
//   node relay.mjs           one tick
//   node relay.mjs --loop    forever (every 5 min while the market is closed)
//   node relay.mjs --dry     read and print, send nothing
import { SOURCES } from "./feeds.mjs";
import { checkFeeds, clientFor, readLatest } from "./chainlink.mjs";
import { binanceMode, readBinance } from "./binance.mjs";
import { Keypair } from "@stellar/stellar-sdk";
import { client, deployment, send } from "./stellar.mjs";

const MAX_READ_AGE = 15;
const WAITING = { 4: "market closed", 5: "stale price", 9: "sources disagree", 19: "USDC off peg", 20: "relay changed", 90: "NAV too large to compute" };
const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry");
const LOOP = args.has("--loop");
const INTERVAL = Number(process.env.INTERVAL_SECONDS || 30);
// The guard's name for each relay, and the key of its source here.
const ROLE = { primary: "index", backup: "backup", check: "check" };
const SOURCE = process.argv.find((a) => a.startsWith("--source="))?.slice(9) || process.env.RELAY_SOURCE || "primary";
if (!ROLE[SOURCE]) throw new Error(`RELAY_SOURCE must be primary, backup or check, not "${SOURCE}"`);
const OWN = ROLE[SOURCE];

const d = deployment();
const chainlink = (key) => {
  const evm = clientFor(SOURCES[key]);
  return { key, ...SOURCES[key], evm, load: () => readLatest(evm, SOURCES[key].feeds) };
};
const symbols = SOURCES.index.feeds.map((f) => f.symbol);
// The Binance rule is the one the relay's source() states, read once at start.
const binance = async () => {
  const label = (await (await client(d, d.contracts.backupRelay)).source()).result;
  const mode = binanceMode(label);
  return { key: "backup", name: label, load: () => readBinance(symbols, { mode }) };
};
const make = { index: () => chainlink("index"), backup: binance, check: () => chainlink("check") };
// The sources this process may post: its own, and for the primary also the others while they are
// still on its key (decided on-chain at every tick). A dry run with no source named reads all.
const mine = SOURCE === "primary" || (DRY && !process.env.RELAY_SOURCE && !process.argv.some((a) => a.startsWith("--source=")))
  ? ["index", "backup", "check"]
  : [OWN];
const sources = await Promise.all(mine.map((k) => make[k]()));
for (const s of sources) if (s.evm) await checkFeeds(s.evm, s.feeds);
const RELAY = { index: "indexRelay", backup: "backupRelay", check: "checkRelay" };
console.log(`deployment ${d.deployedAt}: ${SOURCE} relayer, vault ${d.contracts.vault}, relays ${sources.map((s) => d.contracts[RELAY[s.key]]).join(" ")}`);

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
  const me = Keypair.fromSecret(secret).publicKey();
  // Keyless clients read each relay's relayer(); the keyed ones post.
  stellar = { me, clock: await client(d, d.contracts.clock), read: {} };
  for (const s of sources) {
    stellar[s.key] = await client(d, d.contracts[RELAY[s.key]], secret);
    stellar.read[s.key] = await client(d, d.contracts[RELAY[s.key]]);
  }
  // Only the primary's process settles: one settle per tick is enough.
  if (SOURCE === "primary") stellar.vault = await client(d, d.contracts.vault, secret);
  // The primary also posts the older relays that are still on its key (legacyRelays: Studio's guard
  // reads them), with the same readings as the new ones.
  stellar.legacy = {};
  if (SOURCE === "primary")
    for (const [k, id] of Object.entries(d.legacyRelays ?? {}))
      if (k !== "note") stellar.legacy[k] = { post: await client(d, id, secret), read: await client(d, id) };
  const holder = await relayerOf(stellar.read[OWN]).catch((e) => {
    stellar = undefined;
    throw e;
  });
  if (holder !== me) {
    stellar = undefined;
    const e = new Error(`this key (${me}) is not the relayer of the ${SOURCE} relay ${d.contracts[RELAY[OWN]]}, which is ${holder}: refusing to post`);
    e.wrongKey = true;
    throw e;
  }
  return stellar;
}

const relayerOf = async (c) => (await c.relayer()).result;

/** The sources to post this tick: this process's own, plus (primary only) any still on its key. */
let posting = "";
async function postable(c) {
  const keys = [];
  for (const s of sources) if (s.key === OWN || (await relayerOf(c.read[s.key]).catch(() => null)) === c.me) keys.push(s.key);
  const set = keys.join(",");
  if (set !== posting) {
    const others = keys.filter((k) => k !== OWN);
    console.log(
      new Date().toISOString(),
      `posting ${keys.join(", ")} with the ${SOURCE} key` +
        (others.length ? ` (${others.join(" and ")} not yet handed to ${others.length > 1 ? "their" : "its"} own key)` : ""),
    );
    posting = set;
  }
  return sources.filter((s) => keys.includes(s.key));
}

async function post(c, s, snap) {
  if (now() - snap.at > MAX_READ_AGE) snap = await read(s);
  const posts = snap.reads.map((r) => ({ asset: r.symbol, price: r.price, source_time: r.sourceTime, round: r.round }));
  const hash = await send(await c.post({ posts }));
  return `${s.key} ${hash.slice(0, 10)}`;
}

/** One tick; returns how many seconds to wait before the next one. */
async function tick() {
  if (DRY) {
    const snaps = await Promise.allSettled(sources.map(read));
    sources.forEach((s, i) => {
      const r = snaps[i];
      console.log(new Date().toISOString(), s.key.padEnd(6), r.status === "fulfilled" ? fmt(r.value.reads) : `FAILED ${short(r.reason)}`);
    });
    return INTERVAL;
  }
  const c = await clients();
  const due = await postable(c);
  const snaps = await Promise.allSettled(due.map(read));
  const out = [];
  for (let i = 0; i < due.length; i++) {
    const s = due[i];
    const r = snaps[i];
    if (r.status === "rejected") out.push(`${s.key} FAILED ${short(r.reason)}`);
    else out.push(await post(c[s.key], s, r.value).catch((e) => `${s.key} FAILED ${short(e)}`));
  }
  for (const [k, l] of Object.entries(c.legacy)) {
    const s = sources.find((x) => x.key === k);
    if (!s || (await relayerOf(l.read).catch(() => null)) !== c.me) continue;
    const i = due.indexOf(s);
    const snap = i >= 0 && snaps[i].status === "fulfilled" ? snaps[i].value : await read(s).catch(() => null);
    if (snap) out.push(await post(l.post, { key: `old ${k}`, load: s.load }, snap).catch((e) => `old ${k} FAILED ${short(e)}`));
  }
  const queue = c.vault ? (await c.vault.queue()).result : [];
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

// A key that is not this relay's relayer stops here, before the loop, with a non-zero exit. A read
// that fails (the RPC) is tried again a few times first.
if (!DRY) {
  for (let i = 1; ; i++) {
    try {
      await clients();
      break;
    } catch (e) {
      if (e?.wrongKey || i >= 5) {
        console.error(new Date().toISOString(), "not starting:", short(e));
        process.exit(e?.wrongKey ? 2 : 1);
      }
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
}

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
