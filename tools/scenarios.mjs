// What the guard and the vault do when something is wrong, one transaction per step.
//
//   node scenarios.mjs
//   node scenarios.mjs --check     sends nothing: reads the recorded run's transactions back from the chain
//
// The live feeds take only prices that Chainlink's nodes signed, so nobody can put a wrong one on them
// for a demonstration, us included. This script deploys a private copy of the live guard and vault, by
// the code hashes on testnet, that reads `orbit7-stage` contracts instead: a clock, a price source and
// a dollar oracle that repeat whatever is put on them. The scenes are invented. It runs at any hour,
// needs no key, takes about four minutes and writes deployments/scenarios-testnet.json.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair, StrKey, contract, scValToNative } from "@stellar/stellar-sdk";
import { ERRORS, errorCode } from "./explain.mjs";
import { SYMBOLS } from "./feeds.mjs";
import { BID } from "./fee.mjs";
import { buyUsdc, client, deployed, deployment, explorer, friendbot, send, serverFor } from "./stellar.mjs";

const d = deployment();
const server = serverFor(d.rpcUrl);
const D = 10_000_000n;
const HOUR = 3600;
const FILL_DELAY = 5;
const MAX_AGE = 60;
const STAGES = ["clock", "primary", "check", "witness", "dollar"];
const PRICES = { AAPL: 340, MSFT: 460, NVDA: 140, AMZN: 270, META: 725, TSLA: 390, GOOGL: 290 };
const now = () => Math.floor(Date.now() / 1000) - 5; // no later than the ledger's clock
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const RECORD = new URL("../deployments/scenarios-testnet.json", import.meta.url);
const refused = (code) => `refused, #${code}: ${ERRORS[code]}`;
const held = (code) => `waits, #${code}: ${ERRORS[code]}`;
/** What became of the waiting order, from the vault's events in one settle. */
const outcome = (ev) => (ev.held ? held(ev.held[0]) : ev.refund ? `refunded, #${ev.refund[2]}: ${ERRORS[ev.refund[2]]}` : ev.fill ? "fills" : "nothing");

if (process.argv.includes("--check")) {
  const rec = JSON.parse(readFileSync(RECORD, "utf8"));
  console.log(`the run of ${rec.ranAt}, by ${rec.account}\n`);
  let bad = 0;
  for (const s of rec.steps.filter((x) => x.tx)) {
    const t = await server.getTransaction(s.tx);
    let got;
    if (t.status === "SUCCESS") {
      const ours = t.events.contractEventsXdr.flat().filter((e) => e.contractId && StrKey.encodeContract(Buffer.from(e.contractId.value ?? e.contractId)) === rec.contracts.vault);
      got = outcome(Object.fromEntries(ours.map((e) => [scValToNative(e.body.v0.topics[0]), scValToNative(e.body.v0.data)])));
    } else {
      // The RPC keeps a week of transactions. After that Horizon still has it, without its events.
      let h = {};
      for (let tries = 3; tries-- && !h.hash; ) h = await fetch(`https://horizon-testnet.stellar.org/transactions/${s.tx}`).then((r) => r.json(), () => ({}));
      got = h.successful && h.source_account === rec.account ? s.got : "not on chain";
      if (got === s.got) console.log("    (older than the RPC keeps: Horizon has the transaction, not its events)");
    }
    const ok = got === s.got && s.ok;
    bad += !ok;
    console.log(`${ok ? "ok " : "BAD"} ${s.scene}\n    ${got}  ${explorer(s.tx)}${ok ? "" : `\n    recorded ${s.got}`}`);
  }
  console.log(bad ? `\n${bad} step(s) are not on chain as recorded` : "\nevery recorded transaction is on chain and says what the record says");
  process.exit(bad ? 1 : 0);
}

const kp = Keypair.random();
const me = kp.publicKey();
// One account per stage, so a scene goes up in one ledger.
const hands = STAGES.map(() => Keypair.random());
console.log(`account ${me}`);
await Promise.all([kp, ...hands].map((k) => friendbot(k.publicKey())));
await buyUsdc(d, kp, 950);

const as = (k) => ({ fee: BID, rpcUrl: d.rpcUrl, server, networkPassphrase: d.passphrase, publicKey: k.publicKey(), signTransaction: contract.basicNodeSigner(k, d.passphrase).signTransaction });
const hashOf = async (id) => createHash("sha256").update(await server.getContractWasmByContractId(id)).digest("hex");
const deploy = async (like, args, k = kp) => deployed(await contract.Client.deploy(args, { ...as(k), wasmHash: await hashOf(like) }));
const stages = Object.fromEntries(await Promise.all(STAGES.map(async (s, i) => [s, await deploy(d.replay.clockStage, null, hands[i])])));
const id = (c) => c.options.contractId;
const guard = await deploy(d.contracts.guard, {
  cfg: {
    clock: id(stages.clock),
    primary: id(stages.primary),
    check: id(stages.check),
    witness: id(stages.witness),
    witness_alone: true,
    max_gap_bps: 100,
    max_spread_bps: 200,
    max_age: BigInt(MAX_AGE),
    signed_max_age: 93600n,
    witness_max_age: 3600n,
    max_still: 43200n,
    dollar: { tag: "Checked", values: [{ oracle: id(stages.dollar), asset: "USDC", max_depeg_bps: 200, max_age: 3600n }] },
    watchers: [],
  },
});
const vault = await deploy(d.contracts.vault, {
  cfg: { admin: me, usd: d.contracts.usd, guard: id(guard), components: SYMBOLS, launch_nav: 100n * 100_000_000n, fee_bps: 30, fill_delay: BigInt(FILL_DELAY), max_trade: 200n * D, cap_bps: 8000, rebalance_interval: 2592000n },
});
const contracts = { ...Object.fromEntries(STAGES.map((s) => [s, id(stages[s])])), guard: id(guard), vault: id(vault) };
console.log(`private copy: guard ${contracts.guard}, vault ${contracts.vault}\n`);

/** Put a scene up, confirmed now. `primary`, `check`, `witness`: NVDA's price there, in percent of the
 *  usual. `hours`: "regular", "extended" or "weekend". `moved`: how long ago a price last changed.
 *  `rests`: a source that has not moved since the market opened. */
async function show({ primary = 100, check = 100, witness = 100, hours = "regular", moved = 10, rests = null, usdc = 1 } = {}) {
  const t = now();
  const market = {
    state: hours === "weekend" ? 1 : 0,
    stretch_open: BigInt(hours === "weekend" ? 0 : t - 20 * HOUR),
    regular_open: BigInt(hours === "regular" ? t - 2 * HOUR : 0),
    last_regular_open: BigInt(hours === "weekend" ? 0 : t - (hours === "regular" ? 2 : 10) * HOUR),
    closes_at: BigInt(hours === "weekend" ? 0 : t + 20 * HOUR),
    next_open: BigInt(hours === "weekend" ? t + 20 * HOUR : 0),
  };
  const quote = (dollars, percent = 100) => ({ price: BigInt(Math.round(dollars * percent * 1e6)), source_time: BigInt(t - 10), round: BigInt(t), checked_at: BigInt(t) });
  // A contract map must arrive with its keys in order.
  const source = (nvda) => new Map([...SYMBOLS].sort().map((s) => [s, quote(PRICES[s], s === "NVDA" ? nvda : 100)]));
  const quotes = { clock: new Map(), primary: source(primary), check: source(check), witness: source(witness), dollar: new Map([["USDC", quote(usdc)]]) };
  await Promise.all(STAGES.map(async (s, i) => send(await stages[s].put({ by: hands[i].publicKey(), scene: { market, quotes: quotes[s], moved_at: BigInt(t - (s === rests ? 3 * HOUR : moved)) } }))));
}

const steps = [];
const step = (scene, expected, got, tx = null) => {
  const ok = got === expected;
  steps.push({ scene, expected, got, ok, tx });
  console.log(`${ok ? "ok " : "BAD"} ${scene}\n    ${got}${tx ? `  ${explorer(tx)}` : ""}${ok ? "" : `\n    expected ${expected}`}`);
};
/** What a call is answered with, without sending it. */
const answer = async (call) => {
  const code = errorCode((await call).simulation?.error);
  return code === null ? "accepted" : refused(code);
};
const buy = async (dollars) => send(await vault.place_buy({ user: me, usd_in: BigInt(dollars) * D }));
/** Settle, and say what became of the waiting order. */
async function settle() {
  // A settle that only records why an order waits writes nothing the SDK can see; send it anyway.
  const sent = await (await vault.settle({ max: 10 })).signAndSend({ force: true });
  const hash = sent.sendTransactionResponse.hash;
  const { ledger } = await server.getTransaction(hash);
  const { events } = await server.getEvents({ startLedger: ledger, endLedger: ledger + 1, filters: [{ type: "contract", contractIds: [contracts.vault] }], limit: 100 });
  const ev = Object.fromEntries(events.filter((e) => e.txHash === hash).map((e) => [scValToNative(e.topic[0]), scValToNative(e.value)]));
  return [outcome(ev), hash];
}
/** One scene with an order waiting: `now` it is put up after the order's delay, then settled. */
async function play(what, scene, expected) {
  await sleep(FILL_DELAY + 10); // a scene is confirmed at now(), five seconds back
  await show(scene);
  step(what, expected, ...(await settle()));
}

await show();
await send(await vault.start());
await send(await vault.lp_deposit({ user: me, usd_in: 400n * D }));

await buy(50);
await play("the three sources agree", {}, "fills");
await buy(50);
await play("regular hours: one signed feed is 1.5% off, the other two agree", { primary: 101.5 }, "fills");
const [{ price }] = (await guard.sources({ assets: ["NVDA"] })).result;
step("  the price used", "the other signed feed's", price === 2 ? "the other signed feed's" : `source ${price}`);
await buy(50);
await play("evening: the second signed feed does not trade, the first is 10% off", { primary: 110, hours: "extended" }, held(9));
step("  any app that asks the guard", refused(9), await answer(guard.checked_prices({ assets: SYMBOLS })));
await play("regular hours: all three say something else", { primary: 110, witness: 105, check: 95 }, held(9));
await play("one stock is halted: both signed prices stand still, Binance is 20% lower", { witness: 80 }, held(9));
await play("evening after a 10-for-1 split that the first signed feed does not follow", { check: 10, hours: "extended" }, held(9));
await play("the morning of that split: the first has not moved yet, the other two agree on a tenth", { check: 10, witness: 10, rests: "primary" }, held(9));
await play("the calendar says open, but no price has moved since 09:30", { moved: 3 * HOUR }, held(24));
await play("the evening of such a day", { moved: 11 * HOUR, hours: "extended" }, held(24));
await play("weekend", { hours: "weekend" }, held(4));
await play("USDC trades at $0.96", { usdc: 0.96 }, held(19));
await show();
await sleep(MAX_AGE + 5);
step(`nobody confirmed a price for ${MAX_AGE} seconds`, held(5), ...(await settle()));
await play("all is well again", {}, "fills");
await buy(200);
await play("a buy that would take holders' claims past 80% of the pool", {}, `refunded, #10: ${ERRORS[10]}`);
step("a $250 order where the limit is $200", refused(8), await answer(vault.place_buy({ user: me, usd_in: 250n * D })));
step("a 50-cent order", refused(21), await answer(vault.place_buy({ user: me, usd_in: D / 2n })));

writeFileSync(RECORD, JSON.stringify({ ranAt: new Date().toISOString(), scripted: true, account: me, contracts, codeOf: { guard: d.contracts.guard, vault: d.contracts.vault }, steps }, null, 2) + "\n");
const bad = steps.filter((s) => !s.ok).length;
console.log(bad ? `\n${bad} step(s) did not go as expected` : "\nevery step went as expected");
process.exit(bad ? 1 : 0);
