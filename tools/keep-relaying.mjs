// Keeps one relay posted for the length of a GitHub Actions job, and keeps an eye on the other two.
//
//   RELAY_SOURCE=backup RELAYER_SECRET=... node keep-relaying.mjs [--minutes 55]
//
// It runs relay.mjs --loop for its own relay and, every two minutes, reads from the chain when each
// of the three relays was last confirmed (no key needed for that):
//   - its own relay went quiet, or relay.mjs stopped: relay.mjs is killed if needed and started again;
//   - another relay went quiet: it asks GitHub to start that relay's job (relayer.yml with
//     source=that relay), at most once in ten minutes. It never touches another job's key.
// Asking is safe to repeat: jobs of one relay share a concurrency group, so while that relay's job
// is running the new one only takes the place of the one already waiting behind it. A source that
// is down (Binance refusing requests, say) therefore causes no pile of runs, only a waiting one.
//
// So a stopped relay does not wait for GitHub's scheduler, which can be hours late: any one relayer
// job still running brings the others back. If none is left, the schedules of relayer.yml and
// watchdog.yml are the fallback.
//
// Env: what relay.mjs takes, plus GH_TOKEN, GITHUB_REPOSITORY and GITHUB_REF_NAME to start jobs
// (without them it only logs). GH_TOKEN is not passed on to relay.mjs.
// Exit code: 0 after --minutes · 2 the key is not this relay's relayer (relay.mjs refused it).
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { stretchOpen } from "./session.mjs";
import { deployment } from "./stellar.mjs";
import { JOB, readRelays } from "./watchdog.mjs";

const CHECK_EVERY = 120;
/** While the market is open the relayer confirms every 30 s and the guard drops a price after 300. */
export const QUIET_OPEN = 240;
/** While it is closed there is a heartbeat every 5 minutes: two missed. */
export const QUIET_CLOSED = 660;
const ASK_EVERY = 600;

/** How long a relay may go unconfirmed at `now`: the closed-market allowance also covers the first
 *  minutes after a reopening. */
export function quietLimit(now) {
  const open = stretchOpen(now);
  return open !== null && now - open > QUIET_OPEN ? QUIET_OPEN : QUIET_CLOSED;
}

/**
 * What to do, from the seconds since each relay's last confirmation. `own` is this job's relay,
 * `upFor` how long its relay.mjs has been running, `asked` when each other relay's job was last
 * asked for. Returns `{ restart, ask }`: whether to restart relay.mjs, and the relays to start.
 */
export function decide({ ages, own, upFor, asked = {}, now }) {
  const limit = quietLimit(now);
  const quiet = (k) => ages[k] == null || ages[k] > limit;
  return {
    restart: quiet(own) && upFor > limit,
    ask: Object.keys(ages).filter((k) => k !== own && quiet(k) && now - (asked[k] ?? 0) >= ASK_EVERY),
  };
}

const now = () => Math.floor(Date.now() / 1000);
const log = (...a) => console.log(new Date().toISOString(), ...a);
const short = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 160);

async function startJob(source) {
  const { GH_TOKEN, GITHUB_REPOSITORY, GITHUB_REF_NAME, GITHUB_API_URL = "https://api.github.com" } = process.env;
  if (!GH_TOKEN || !GITHUB_REPOSITORY || !GITHUB_REF_NAME) return "not started: no GitHub token here";
  const r = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/workflows/relayer.yml/dispatches`, {
    method: "POST",
    headers: { authorization: `Bearer ${GH_TOKEN}`, accept: "application/vnd.github+json", "content-type": "application/json" },
    body: JSON.stringify({ ref: GITHUB_REF_NAME, inputs: { source } }),
    signal: AbortSignal.timeout(20_000),
  });
  return r.ok ? "asked GitHub to start its job" : `GitHub refused: HTTP ${r.status}`;
}

async function main() {
  const source = process.env.RELAY_SOURCE || "primary";
  const own = Object.keys(JOB).find((k) => JOB[k] === source);
  if (!own) throw new Error(`RELAY_SOURCE must be primary, backup or check, not "${source}"`);
  const at = process.argv.indexOf("--minutes");
  const end = now() + 60 * Number(at > 0 ? process.argv[at + 1] : 55);
  const { GH_TOKEN: _, ...env } = process.env;
  let child, startedAt, backoff = 15, timer, stopping = false;

  const start = () => {
    timer = undefined;
    startedAt = now();
    child = spawn(process.execPath, [new URL("relay.mjs", import.meta.url).pathname, "--loop"], { stdio: "inherit", env });
    child.on("exit", (code, signal) => {
      child = undefined;
      if (stopping) return;
      if (code === 2) {
        log("relay.mjs refused this key; stopping");
        process.exit(2);
      }
      // Long enough up: the next failure starts from a short wait again.
      if (now() - startedAt > 300) backoff = 15;
      log(`relay.mjs stopped (${signal ?? `code ${code}`}); starting it again in ${backoff} s`);
      timer = setTimeout(start, backoff * 1000);
      backoff = Math.min(backoff * 2, 120);
    });
  };
  const stop = (code) => {
    stopping = true;
    clearTimeout(timer);
    child?.kill("SIGTERM");
    process.exit(code);
  };
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => stop(143));
  start();

  const d = deployment();
  const asked = {};
  while (now() < end) {
    await new Promise((r) => setTimeout(r, 1000 * Math.min(CHECK_EVERY, Math.max(1, end - now()))));
    if (now() >= end) break;
    // An unreadable chain says nothing about the relays: leave everything as it is.
    const seen = await readRelays(d).catch((e) => log("could not read the relays:", short(e)));
    if (!seen) continue;
    const todo = decide({ ages: seen.ages, own, upFor: child ? now() - startedAt : 0, asked, now: now() });
    if (todo.restart) {
      log(`own relay not confirmed for ${seen.ages[own]} s: restarting relay.mjs`);
      child?.kill("SIGKILL");
    }
    for (const k of todo.ask) {
      asked[k] = now();
      log(`${JOB[k]} relay not confirmed for ${seen.ages[k]} s:`, await startJob(JOB[k]).catch(short));
    }
  }
  log("end of this job's time");
  stop(0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
