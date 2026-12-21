// Orbit7 watchdog: is the relayer still confirming prices on-chain?
//
// Reads, with no key, when each price relay was last confirmed, the MarketClock, the guard's
// verdict and the XLM of each relay's relayer account (one key per relay, read from the relay
// itself, so the same key is counted once). The relayer confirms every 30 s while the market is open
// and every 5 minutes while it is closed, so a relay that has gone STALE_AFTER seconds without a
// confirmation means that source, or the whole relayer, has stopped.
//
//   node watchdog.mjs [--report file.md] [--stale file]
//
// --stale writes the relays that stopped, as the names relayer.yml takes (primary backup check).
// Exit code: 0 ok · 1 down (no relay confirmed) · 2 degraded (some relay not confirmed, or the
// relayer is low on XLM) · 3 the chain could not be read.
//
// Who acts on it: the relayer's own jobs watch each other every two minutes (keep-relaying.mjs) and
// start a relay that stopped. .github/workflows/watchdog.yml is the check from outside, for when no
// relayer job is left to do that. It is scheduled every 15 minutes, but GitHub starts it when it can:
// on 19 to 21 Dec 2026 the runs were 2 to 10 hours apart.
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { SOURCES } from "./feeds.mjs";
import { client, deployment } from "./stellar.mjs";

/** Seconds without a confirmation before a relay counts as stopped (three closed-market heartbeats). */
export const STALE_AFTER = 900;
/** Warn when a relayer holds less than this; the primary's (which also settles) spends about 11 XLM a day on fees. */
export const MIN_XLM = 500;

/** The relayer job (relayer.yml's source) that posts each relay. */
export const JOB = { index: "primary", backup: "backup", check: "check" };
const NAME = { index: "Coinbase", backup: "Binance", check: "Arbitrum" };
const REASON = { 0: "prices pass", 4: "market closed", 5: "stale price", 9: "no two sources agree", 19: "USDC off its peg", 20: "a relay changed hands" };

/**
 * The verdict from what was read. `ages`: seconds since each relay's newest confirmation, or null
 * when the relay has no quote. `xlm`: each relay's relayer balance by relay (`{ index, backup,
 * check }`, a balance or null when it could not be read), or one balance for a single relayer.
 */
export function assess({ ages, xlm = null }) {
  const keys = Object.keys(ages);
  const stale = keys.filter((k) => ages[k] == null || ages[k] > STALE_AFTER);
  const problems = stale.map((k) =>
    ages[k] == null ? `${NAME[k] ?? k} relay never confirmed` : `${NAME[k] ?? k} relay not confirmed for ${Math.floor(ages[k] / 60)} min`,
  );
  const balances = xlm != null && typeof xlm === "object" ? Object.entries(xlm) : [[null, xlm]];
  for (const [k, n] of balances)
    if (n != null && n < MIN_XLM) problems.push(`${k ? `${NAME[k] ?? k} relayer` : "relayer"} holds ${Math.floor(n)} XLM, under ${MIN_XLM}`);
  const status = stale.length === keys.length ? "down" : problems.length ? "degraded" : "ok";
  return { status, problems, stale };
}

export const EXIT = { ok: 0, down: 1, degraded: 2, unknown: 3 };

async function retry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/** Per relay (`index`, `backup`, `check`): seconds since its newest confirmation (null: never) and
 *  its on-chain relayer. Throws when the chain cannot be read. */
export async function readRelays(d) {
  const symbols = SOURCES.index.feeds.map((f) => f.symbol);
  const relays = { index: d.contracts.indexRelay, backup: d.contracts.backupRelay, check: d.contracts.checkRelay };
  const now = Math.floor(Date.now() / 1000);
  const ages = {};
  const relayers = {};
  for (const [key, id] of Object.entries(relays)) {
    // A read that cannot reach the RPC throws here and ends as "unknown", never as a stopped relay.
    const relay = await retry(() => client(d, id));
    relayers[key] = (await retry(() => relay.relayer())).result;
    const call = await retry(() => relay.quotes({ assets: symbols }));
    // A relay with no quote yet refuses the call: that is "never confirmed", not a failed read.
    let quotes = null;
    try {
      if (Array.isArray(call.result) && call.result.length > 0) quotes = call.result;
    } catch {}
    ages[key] = quotes ? now - Math.max(...quotes.map((q) => Number(q.checked_at))) : null;
  }
  return { ages, relayers };
}

async function read() {
  const d = deployment();
  const symbols = SOURCES.index.feeds.map((f) => f.symbol);
  const { ages, relayers } = await readRelays(d);
  const clock = await client(d, d.contracts.clock);
  const guard = await client(d, d.contracts.guard);
  const state = Number((await retry(() => clock.status())).result.state);
  const reason = Number((await retry(() => guard.verdict({ assets: symbols }))).result.reason);
  const balance = (who) =>
    fetch(`https://horizon-testnet.stellar.org/accounts/${who}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((a) => Number(a?.balances?.find((b) => b.asset_type === "native")?.balance ?? NaN))
      .then((n) => (Number.isFinite(n) ? n : null), () => null);
  // One balance per key: relays that share a key (before they are handed over) share a balance.
  const byKey = {};
  for (const who of new Set(Object.values(relayers))) byKey[who] = await balance(who);
  const xlm = {};
  const seen = new Set();
  for (const [k, who] of Object.entries(relayers)) {
    if (seen.has(who)) continue;
    seen.add(who);
    xlm[k] = byKey[who];
  }
  return { d, ages, state, reason, xlm, relayers };
}

function report({ d, ages, state, reason, xlm, relayers }, verdict) {
  const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  const lines = [
    `**Relayer ${verdict.status}** at ${new Date().toISOString()} (guard \`${d.contracts.guard}\`)`,
    "",
    ...Object.entries(ages).map(([k, age]) => `- ${NAME[k]} relay: confirmed ${age == null ? "never" : `${age} s ago`}, relayer \`${short(relayers[k])}\``),
    `- market ${state === 0 ? "open" : "closed"}; guard: ${REASON[reason] ?? `reason ${reason}`}`,
    ...Object.entries(xlm).map(([k, n]) => `- relayer \`${short(relayers[k])}\`: ${n == null ? "balance not read" : `${Math.floor(n)} XLM`}`),
  ];
  if (verdict.problems.length) lines.push("", ...verdict.problems.map((p) => `**${p}.**`));
  return lines.join("\n") + "\n";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const flag = (name) => {
    const at = process.argv.indexOf(name);
    return at > 0 ? process.argv[at + 1] : null;
  };
  const file = flag("--report");
  let text;
  let status;
  let stale = [];
  try {
    const seen = await read();
    const verdict = assess(seen);
    ({ status, stale } = verdict);
    text = report(seen, verdict);
  } catch (e) {
    status = "unknown";
    text = `**Relayer state unknown** at ${new Date().toISOString()}: the chain could not be read (${String(e?.message ?? e).split("\n")[0].slice(0, 160)}).\n`;
  }
  if (file) writeFileSync(file, text);
  if (flag("--stale")) writeFileSync(flag("--stale"), stale.map((k) => JOB[k]).join(" "));
  console.log(text.replace(/\*\*|`/g, ""));
  process.exit(EXIT[status]);
}
