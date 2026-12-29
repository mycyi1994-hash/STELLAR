// Orbit7 watchdog: are the prices on Stellar still being confirmed?
//
// Reads, with no key, when each of the three sources was last confirmed, the MarketClock, the guard's
// verdict, whether somebody announced a node list for a stock (a person should look at each one), and
// the XLM of the three keys that post. A source is confirmed every 30 s while the market
// is open and every 5 minutes while it is closed, so STALE_AFTER seconds without one means that its
// process has stopped, or that what it reads has.
//
//   node watchdog.mjs [--report file.md] [--stale file]
//
// --stale writes the sources that stopped, as the names relayer.yml takes (primary check witness).
// Exit code: 0 ok · 1 down (nothing confirmed) · 2 degraded (a source not confirmed, a node
// list announced, or a key low on XLM) · 3 the chain could not be read.
//
// Who acts on it: the three jobs watch each other every two minutes (keep-relaying.mjs) and start one
// that stopped. .github/workflows/watchdog.yml is the check from outside, for when no job is left to
// do that. It is scheduled every 15 minutes, but GitHub starts it when it can: on 19 to 21 Dec 2026
// the runs were 2 to 10 hours apart.
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { SYMBOLS } from "./feeds.mjs";
import { ROLES, stored } from "./relay.mjs";
import { whyShort } from "./short.mjs";
import { client, deployment, serverFor } from "./stellar.mjs";

/** Seconds without a confirmation before a source counts as stopped (three closed-market heartbeats). */
export const STALE_AFTER = 900;
/** Warn when a key holds less than this. */
export const MIN_XLM = 500;

const NAME = { primary: "Coinbase", check: "Arbitrum", witness: "Binance" };
const REASON = { 0: "prices pass", 4: "market closed", 5: "too few sources", 9: "no two sources agree", 19: "USDC off its peg", 24: "no price has moved since the market should have opened" };

/**
 * The verdict from what was read. `ages`: seconds since each source's newest confirmation, or null
 * when it has no price. `xlm`: the balance of each source's key, or null when it could not be read.
 * `announced`: the node lists that wait to count, as { role, symbol, from }.
 */
export function assess({ ages, xlm = {}, announced = [] }) {
  const keys = Object.keys(ages);
  const stale = keys.filter((k) => ages[k] == null || ages[k] > STALE_AFTER);
  const problems = stale.map((k) => (ages[k] == null ? `${NAME[k]} prices never confirmed` : `${NAME[k]} prices not confirmed for ${Math.floor(ages[k] / 60)} min`));
  for (const [k, n] of Object.entries(xlm)) if (n != null && n < MIN_XLM) problems.push(`the ${k} key holds ${Math.floor(n)} XLM, under ${MIN_XLM}`);
  for (const a of announced) problems.push(`new nodes for ${a.symbol} on ${NAME[a.role]} are announced and count from ${new Date(a.from * 1000).toISOString().slice(0, 16)}Z. Compare them with Chainlink's contract`);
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

/** Seconds since each source (`primary`, `check`, `witness`) was last confirmed, null for never.
 *  Throws when the chain cannot be read. */
export async function readAges(d) {
  const now = Math.floor(Date.now() / 1000);
  const ages = {};
  for (const [role, { contract }] of Object.entries(ROLES)) {
    const quotes = await retry(async () => stored(await client(d, d.contracts[contract])));
    const times = quotes.filter(Boolean).map((q) => Number(q.checked_at));
    ages[role] = times.length ? now - Math.max(...times) : null;
  }
  return ages;
}

async function read() {
  const d = deployment();
  const ages = await readAges(d);
  const clock = await client(d, d.contracts.clock);
  const guard = await client(d, d.contracts.guard);
  const state = Number((await retry(() => clock.status())).result.state);
  const [verdict, picks] = (await retry(() => guard.verdict_and_sources({ assets: SYMBOLS }))).result;
  const reason = Number(verdict.reason);
  // A thin stock is the market's doing, not the relayers': the report names it, and nothing restarts.
  const thin = reason === 5 && state === 0 ? await whyShort(d, SYMBOLS, picks).catch(() => []) : [];
  const balance = (who) => serverFor(d.rpcUrl).getAccountEntry(who).then((a) => Number(a.balance) / 1e7, () => null);
  const announced = [];
  for (const [role, { contract, source }] of Object.entries(ROLES)) {
    if (!source) continue;
    const feed = await client(d, d.contracts[contract]);
    const next = await Promise.all(SYMBOLS.map((asset) => retry(() => feed.next_nodes({ asset }))));
    next.forEach(({ result: p }, i) => p && announced.push({ role, symbol: SYMBOLS[i], from: Number(p.from) }));
  }
  const xlm = {};
  for (const [role, who] of Object.entries(d.keys)) xlm[role] = await balance(who);
  return { d, ages, state, reason, thin, xlm, announced };
}

function report({ d, ages, state, reason, thin, xlm }, verdict) {
  const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  const lines = [
    `**Prices ${verdict.status}** at ${new Date().toISOString()} (guard \`${d.contracts.guard}\`)`,
    "",
    ...Object.entries(ages).map(([k, age]) => `- ${NAME[k]}: confirmed ${age == null ? "never" : `${age} s ago`}`),
    `- market ${state === 0 ? "open" : "closed"}; guard, asked for all seven: ${REASON[reason] ?? `reason ${reason}`}`,
    ...thin.map((s) => `- ${s}`),
    ...Object.entries(xlm).map(([k, n]) => `- ${k} key \`${short(d.keys[k])}\`: ${n == null ? "balance not read" : `${Math.floor(n)} XLM`}`),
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
    text = `**Prices unknown** at ${new Date().toISOString()}: the chain could not be read (${String(e?.message ?? e).split("\n")[0].slice(0, 160)}).\n`;
  }
  if (file) writeFileSync(file, text);
  if (flag("--stale")) writeFileSync(flag("--stale"), stale.join(" "));
  console.log(text.replace(/\*\*|`/g, ""));
  process.exit(EXIT[status]);
}
