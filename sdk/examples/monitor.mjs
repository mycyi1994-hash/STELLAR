// Run with Node.js. Poll without overlapping RPC calls. Emit only state changes.
import { setTimeout as wait } from "node:timers/promises";
import { Orbit7, SYMBOLS, jsonReplacer, verifyVerdict } from "@orbit7/sdk";

const sdk = new Orbit7({ rpcUrl: process.env.STELLAR_RPC_URL });
const policy = { max_gap_bps: 300, max_age: 300n, check_max_age: 172_800n };
let previous;
do {
  let event;
  try {
    const v = await sdk.guard.verdict();
    const { accepted, reason } = verifyVerdict(v, policy);
    const affected = SYMBOLS.filter((_, i) => v.gaps[i] > policy.max_gap_bps);
    event = { accepted, reason, affected };
  } catch {
    event = { accepted: false, reason: "Read failed" };
  }
  const status = JSON.stringify(event);
  if (status !== previous) {
    console.log(JSON.stringify({ at: new Date().toISOString(), ...event }, jsonReplacer));
    previous = status;
  }
  if (process.argv.includes("--once")) break;
  await wait(30_000);
} while (true);
