// A second timer, outside GitHub: restarts the posters when none is left to do it.
//
// The three posters run as GitHub Actions jobs that queue their own successors and restart each
// other (keep-relaying.mjs). If all three are gone, what brings them back is a schedule, and
// GitHub starts scheduled runs when it has room: from 19 to 21 Dec 2026 the watchdog's runs were
// 2 to 10 hours apart. This is the same check on a clock that keeps time: a Cloudflare Worker
// with a cron trigger (worker.mjs), or `node run.mjs --loop` on any machine.
//
// Every five minutes it reads from the chain, with no key, when each source was last confirmed.
// For one that went unconfirmed for STALE_AFTER seconds it asks GitHub whether a job of that
// source is running or waiting. If none is, it starts one (relayer.yml with source=its name).
// If one is, it leaves it alone: that job restarts its own process, or what it reads is down.
//
// It holds no Stellar key and posts no price. Its one secret is GH_TOKEN, a GitHub token that may
// read and start this repository's Actions runs and nothing else. Without it the run is dry: it
// reads and says what it would start.
//
// No dependency, so it fits a free Worker: the three read-only calls are built ahead by
// build.mjs (calls.json), and the answer is read with the few XDR types it is made of.
import CALLS from "./calls.json" with { type: "json" };

/** The token a command-line run may use: only when it was asked to start jobs (run.mjs --start). */
export const tokenFor = (argv, env) => (argv.includes("--start") ? env.GH_TOKEN || undefined : undefined);

/** Seconds without a confirmation before a source counts as stopped: tools/watchdog.mjs has the same. */
export const STALE_AFTER = 900;
const WORKFLOW = "relayer.yml";

// ---- the answer of `quotes`, read from XDR ----------------------------------------------------
// ScVal: a 4-byte type, then the value. Only what a Vec of Quote records is made of.
const SCV = { BOOL: 0, VOID: 1, U32: 3, I32: 4, U64: 5, I64: 6, U128: 9, I128: 10, SYMBOL: 15, VEC: 16, MAP: 17 };

/** One ScVal from `bytes` at `at`: [value, the offset after it]. Maps become objects, numbers bigints. */
export function scval(bytes, at = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (o) => view.getUint32(o);
  const type = u32(at);
  let o = at + 4;
  const many = (one) => {
    if (u32(o) !== 1) throw new Error("an empty optional where a list was expected");
    const n = u32(o + 4);
    o += 8;
    return Array.from({ length: n }, one);
  };
  const next = () => {
    const [v, after] = scval(bytes, o);
    o = after;
    return v;
  };
  switch (type) {
    case SCV.VOID:
      return [null, o];
    case SCV.BOOL:
      return [u32(o) === 1, o + 4];
    case SCV.U32:
      return [BigInt(u32(o)), o + 4];
    case SCV.I32:
      return [BigInt(view.getInt32(o)), o + 4];
    case SCV.U64:
      return [view.getBigUint64(o), o + 8];
    case SCV.I64:
      return [view.getBigInt64(o), o + 8];
    case SCV.U128:
      return [(view.getBigUint64(o) << 64n) | view.getBigUint64(o + 8), o + 16];
    case SCV.I128:
      return [(view.getBigInt64(o) << 64n) | view.getBigUint64(o + 8), o + 16];
    case SCV.SYMBOL: {
      const n = u32(o);
      const text = new TextDecoder().decode(bytes.subarray(o + 4, o + 4 + n));
      return [text, o + 4 + Math.ceil(n / 4) * 4];
    }
    case SCV.VEC:
      return [many(next), o];
    case SCV.MAP:
      return [Object.fromEntries(many(() => [next(), next()])), o];
    default:
      throw new Error(`a value of type ${type}, which a quote does not hold`);
  }
}

const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// ---- the chain --------------------------------------------------------------------------------

/** Seconds since `source` was last confirmed, or null if it has no price at all. Throws when the
 *  chain cannot be read. */
async function age(call, fetch, now) {
  const r = await fetch(CALLS.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: { transaction: call.transaction } }),
  });
  if (!r.ok) throw new Error(`RPC answered ${r.status}`);
  const { result, error } = await r.json();
  const xdr = result?.results?.[0]?.xdr;
  if (error || result?.error || !xdr) throw new Error(`RPC: ${String(error?.message ?? result?.error ?? "no result").slice(0, 120)}`);
  const [quotes] = scval(fromBase64(xdr));
  const times = quotes.filter(Boolean).map((q) => Number(q.checked_at)).filter((t) => t > 0);
  return times.length ? now - Math.max(...times) : null;
}

export async function ages(fetch, now) {
  const names = Object.keys(CALLS.sources);
  const read = await Promise.all(names.map((k) => age(CALLS.sources[k], fetch, now)));
  return Object.fromEntries(names.map((k, i) => [k, read[i]]));
}

/** The sources that stopped. */
export const stale = (a) => Object.keys(a).filter((k) => a[k] == null || a[k] > STALE_AFTER);

// ---- GitHub -----------------------------------------------------------------------------------

const github = (token) => ({ accept: "application/vnd.github+json", "user-agent": "orbit7-timer", "x-github-api-version": "2022-11-28", ...(token ? { authorization: `Bearer ${token}` } : {}) });
const api = (path) => `https://api.github.com/repos/${CALLS.repo}/actions/workflows/${WORKFLOW}/${path}`;

/** The sources that have a job running or waiting: a run named for the source, or for all three. */
export async function running(fetch, token) {
  const r = await fetch(api("runs?per_page=40"), { headers: github(token) });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for the list of runs`);
  const live = (await r.json()).workflow_runs.filter((w) => w.status !== "completed").map((w) => w.display_title);
  return Object.keys(CALLS.sources).filter((k) => live.includes(`relayer (${k})`) || live.includes("relayer (all)"));
}

async function start(source, fetch, token) {
  const r = await fetch(api("dispatches"), { method: "POST", headers: { ...github(token), "content-type": "application/json" }, body: JSON.stringify({ ref: CALLS.ref, inputs: { source } }) });
  if (r.status !== 204) throw new Error(`GitHub answered ${r.status} when asked to start ${source}`);
}

/**
 * One look. Returns what it read and did: `ages`, the sources that are `stale`, those that have a
 * job (`busy`), those it `started`, those it `wouldStart` without a token, and an `error` if the
 * chain or GitHub could not be read: then nothing is started, since a guess could only add runs.
 */
export async function tick({ token, fetch = globalThis.fetch, now = Math.floor(Date.now() / 1000) } = {}) {
  const out = { at: new Date(now * 1000).toISOString(), ages: null, stale: [], busy: [], started: [], wouldStart: [] };
  try {
    out.ages = await ages(fetch, now);
    out.stale = stale(out.ages);
    if (!out.stale.length) return out;
    out.busy = (await running(fetch, token)).filter((k) => out.stale.includes(k));
    const idle = out.stale.filter((k) => !out.busy.includes(k));
    if (!token) return { ...out, wouldStart: idle };
    for (const k of idle) {
      await start(k, fetch, token);
      out.started.push(k);
    }
  } catch (e) {
    out.error = String(e?.message ?? e).slice(0, 200);
  }
  return out;
}
