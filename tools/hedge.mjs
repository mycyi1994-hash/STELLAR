// Public testnet only. The operator should be a dedicated testnet account.
// No secret, key file or signing function is consulted until --send.
import { parseArgs } from "node:util";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { demo } from "./hedge-demo.mjs";
import { cycle, json, limits, open, setup, toggle } from "./hedge-core.mjs";

const usage = `node tools/hedge.mjs demo [--file proof.json] [--send]
node tools/hedge.mjs setup --file operator.json --vault C... --lp G... [--coverage-bps 7500 --max-order 100 --max-day 500] [--send]
node tools/hedge.mjs status|resume|halt|once|run --file operator.json [--interval 30 --journal operator.jsonl] [--send]
Testnet only. demo creates disposable testnet keys. Other writes require HEDGE_TESTNET_SECRET.
Use a fresh, dedicated operator key. All non-demo actions default to read-only.`;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    send: { type: "boolean" },
    file: { type: "string" },
    help: { type: "boolean" },
    vault: { type: "string" },
    lp: { type: "string" },
    "coverage-bps": { type: "string" },
    "max-order": { type: "string" },
    "max-day": { type: "string" },
    interval: { type: "string" },
    journal: { type: "string" },
  },
});
const action = positionals[0],
  send = !!values.send;
const file = values.file;
const previewFile = new URL("../deployments/hedge-testnet.json", import.meta.url);
function operator() {
  const path = process.env.HEDGE_TESTNET_SECRET_FILE;
  if (path && process.env.HEDGE_TESTNET_SECRET) throw Error("Configure exactly one hedge key source");
  const raw = path ? readFileSync(path, "utf8").trim() : process.env.HEDGE_TESTNET_SECRET;
  if (!raw) throw Error("Set HEDGE_TESTNET_SECRET for a dedicated, funded testnet operator");
  return Keypair.fromSecret(raw);
}
function line(entry) {
  const data = { at: new Date().toISOString(), ...entry };
  const row = JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  if (values.journal && send) appendFileSync(values.journal, row + "\n", { mode: 0o600 });
  console.log(row);
}
function message(e) {
  return String(e.message ?? e)
    .split("\n")
    .slice(0, 2)
    .join(" ")
    .slice(0, 480)
    .replace(/S[A-Z2-7]{55}/g, "[redacted]");
}
async function main() {
  if (values.help || !action) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1 || !["demo", "setup", "resume", "halt", "status", "once", "run"].includes(action))
    throw Error(usage);
  if (values.journal && (values.journal === file || !values.journal.endsWith(".jsonl")))
    throw Error("Use a separate .jsonl journal");
  if (action === "demo") {
    if (!send) {
      console.log(
        "Dry run. This opens 75% coverage of a 75% LP share and then closes the hedge, all on isolated testnet contracts.",
      );
      return;
    }
    const out = file ?? "hedge-demo.json";
    if (existsSync(out)) throw Error("Choose an unused proof path.");
    return demo(out);
  }
  if (action === "setup") {
    if (!file || !values.lp || !values.vault) throw Error(usage);
    if (existsSync(file)) throw Error("Refusing to replace an operator manifest.");
    const policy = limits(
      Number(values["coverage-bps"] ?? 7500),
      Number(values["max-order"] ?? 100),
      Number(values["max-day"] ?? 500),
    );
    if (!send) {
      console.log(json({ mode: "preview", lp: values.lp, vault: values.vault, policy }));
      return;
    }
    const transactions = {};
    const book = await setup(operator(), values.vault, values.lp, policy, (step, tx) => {
      transactions[step] = tx;
      line({ step, tx });
    });
    writeFileSync(file, json({ ...book, transactions }) + "\n", { flag: "wx" });
    line({ action, contract: book.contract, halted: true });
    return;
  }
  if (send && (!file || action === "status"))
    throw Error("Signing requires an explicit operator manifest and a write action.");
  const record = JSON.parse(readFileSync(file ?? previewFile, "utf8"));
  const ctx = await open(record, send ? operator() : null);
  if (action === "status") {
    line({ action, config: ctx.cfg, state: (await ctx.venue.state()).result });
    return;
  }
  if (action === "resume" || action === "halt") {
    if (!send) {
      line({ action: "preview", requested: action });
      return;
    }
    const tx = await toggle(ctx.venue, action === "halt");
    line({ action, tx, state: (await ctx.venue.state()).result });
    return;
  }
  const every = Number(values.interval ?? 30);
  if (!Number.isSafeInteger(every) || every < 15 || every > 3600)
    throw Error("Use an interval from 15 to 3600 seconds.");
  const ac = new AbortController();
  const stop = () => ac.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  do {
    try {
      const result = await cycle(ctx, send, () => ac.signal.aborted);
      line({ contract: record.contract, result });
      if (result.action === "halted") return;
    } catch (e) {
      // Only known preflight holds are safe to poll. Exit on signing,
      // submission and confirmation failures. Never resubmit a prepared order.
      if (action !== "run" || !e.hold) throw e;
      line({ contract: record.contract, action: "hold", why: message(e) });
    }
    if (action !== "run") return;
    await sleep(every * 1000, null, { signal: ac.signal }).catch((e) => {
      if (e.name !== "AbortError") throw e;
    });
  } while (!ac.signal.aborted);
}
main().catch((e) => {
  console.error(message(e));
  process.exitCode = 1;
});
