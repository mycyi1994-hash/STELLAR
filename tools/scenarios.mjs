// The price guard refusing, on-chain, with a transaction for every step.
//
// Deploys a private copy of the guard and the vault on two price relays that this script controls,
// from the code already on testnet (the same wasm as the live deployment; no Rust needed), and plays
// scripted prices through it:
//
//   1. a price from before the session opened  -> the order waits (held: stale)
//   2. fresh prices that agree                 -> it fills
//   3. the second source 5% away on one stock  -> the next order waits (held: sources disagree)
//   4. the sources back within 3%              -> it fills
//   5. no relayer confirmation for 60 s        -> the next order waits (held: stale)
//   6. confirmed again                         -> it fills
//   7. a buy that would push holder claims past 80% of the LPs' equity -> refunded (cap)
//   8. a buy above the per-order limit         -> refused before it is sent
//   9. USDC at $0.96 on the dollar oracle      -> the next order waits (held: USDC off peg)
//  10. back at $1                              -> it fills
//  11. the relay admin rotates a relayer       -> the next order waits (held: relay changed)
//  12. the relayer is put back                 -> it fills
//
// The live guard reads USDC from Reflector's oracle; here a third scripted relay stands in for it, so
// the dollar can be moved on purpose.
//
// The prices are scripted: they are real Chainlink prices copied from the live relay, then changed
// on purpose. Nothing here touches the live deployment, whose relays take prices only from its
// relayer. The run is written to deployments/scenarios-testnet.json. Needs no key; takes ~3 minutes
// and only works while the US equity feeds are in session (Sunday 20:00 to Friday 20:00 New York).
//
//   node scenarios.mjs
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Keypair, contract, rpc, scValToNative } from "@stellar/stellar-sdk";
import { SYMBOLS } from "./feeds.mjs";
import { buyUsdc, client, deployment, explorer, friendbot, send } from "./stellar.mjs";

const d = deployment();
const server = new rpc.Server(d.rpcUrl);
const D = 10_000_000n;
const FILL_DELAY = 5;
const MAX_AGE = 60;
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const REASON = { 4: "market closed", 5: "stale price", 8: "order too large", 9: "sources disagree", 10: "exposure cap", 19: "USDC off peg", 20: "relay changed" };

const kp = Keypair.random();
const me = kp.publicKey();
const log = [];
const record = (step, expect, got, hash) => {
  const ok = expect === got;
  log.push({ step, expect, got, ok, tx: hash ?? null });
  console.log(`${ok ? "ok " : "BAD"} ${step}\n    ${got}${hash ? `\n    ${explorer(hash)}` : ""}`);
  if (!ok) console.log(`    expected: ${expect}`);
};

const clock = await client(d, d.contracts.clock);
const st = (await clock.status()).result;
if (st.state !== 0) {
  console.log(`The US equity feeds are not in session now (next open ${new Date(Number(st.next_open) * 1000).toISOString()}).`);
  console.log("Every order would wait for the market, so there is nothing to show. Run this between Sunday 20:00 and Friday 20:00 New York.");
  process.exit(0);
}

// Step 1 launches the copy at prices from before this session opened, and a vault launches only at
// prices under four days old (LAUNCH_MAX_AGE): late in the week the session is older than that.
if (Date.now() / 1000 - Number(st.stretch_open) > 4 * 86_400 - 3600) {
  console.log("This session opened more than four days ago, so step 1 cannot launch the copy. Run it Monday to Thursday.");
  process.exit(0);
}

console.log(`account ${me}`);
await friendbot(me);
await buyUsdc(d, kp, 700);
console.log("funded: 10,000 test XLM (Friendbot), 700 USDC bought on the Stellar DEX\n");

// The live deployment's code, by hash.
const hashOf = async (id) => createHash("sha256").update(await server.getContractWasmByContractId(id)).digest("hex");
const signer = contract.basicNodeSigner(kp, d.passphrase).signTransaction;
const opts = { rpcUrl: d.rpcUrl, networkPassphrase: d.passphrase, publicKey: me, signTransaction: signer };
async function deploy(fromId, args) {
  const tx = await contract.Client.deploy(args, { ...opts, wasmHash: await hashOf(fromId) });
  const sent = await tx.signAndSend();
  return sent.result; // a client for the new contract
}

const relayArgs = (source) => ({ admin: me, relayer: me, source, assets: SYMBOLS, max_move_bps: 3000 });
const primary = await deploy(d.contracts.indexRelay, relayArgs("scenario: scripted copy of the index prices"));
const check = await deploy(d.contracts.checkRelay, relayArgs("scenario: scripted check prices"));
const dollar = await deploy(d.contracts.indexRelay, { ...relayArgs("scenario: scripted USDC/USD, standing in for Reflector"), assets: ["USDC"] });
const guard = await deploy(d.contracts.guard, {
  cfg: {
    clock: d.contracts.clock,
    primary: primary.options.contractId,
    check: check.options.contractId,
    max_gap_bps: 300,
    off_hours_gap_bps: 800,
    max_age: MAX_AGE,
    check_max_age: 3600,
    pins: { tag: "Pinned", values: [{ relayer: me, max_move_bps: 3000 }] },
    dollar: { tag: "Checked", values: [{ oracle: dollar.options.contractId, asset: "USDC", max_depeg_bps: 200, max_age: 3600 }] },
  },
});
const vault = await deploy(d.contracts.vault, {
  cfg: {
    admin: me,
    usd: d.contracts.usd,
    guard: guard.options.contractId,
    components: SYMBOLS,
    launch_nav: 100n * 100_000_000n,
    fee_bps: 30,
    fill_delay: FILL_DELAY,
    max_trade: 200n * D,
    cap_bps: 8000,
    rebalance_interval: 2592000,
  },
});
const ids = {
  primary: primary.options.contractId,
  check: check.options.contractId,
  dollar: dollar.options.contractId,
  guard: guard.options.contractId,
  vault: vault.options.contractId,
};
console.log(`private copy: guard ${ids.guard}, vault ${ids.vault}\n`);

// Real prices to start from: the live index relay's.
const live = (await (await client(d, d.contracts.indexRelay)).quotes({ assets: SYMBOLS })).result.map((q) => BigInt(q.price));
let round = 0n;
let lastTime = 0;
const last = { primary: null, check: null };
async function post(which, prices, sourceTime) {
  const c = which === "primary" ? primary : check;
  const t = sourceTime ?? Math.max(lastTime + 1, Math.floor(Date.now() / 1000) - 15);
  if (!sourceTime) lastTime = t;
  round += 1n;
  last[which] = { prices, t, round };
  const posts = SYMBOLS.map((asset, i) => ({ asset, price: prices[i], source_time: t, round }));
  return send(await c.post({ posts }));
}
/** USDC/USD on the scripted dollar oracle, 8 decimals, as of now. */
let dollarTime = 0;
async function setDollar(price) {
  dollarTime = Math.max(dollarTime + 1, Math.floor(Date.now() / 1000) - 5);
  round += 1n;
  return send(await dollar.post({ posts: [{ asset: "USDC", price, source_time: dollarTime, round }] }));
}
/** The relayer's heartbeat: the same rounds, confirmed now. */
async function heartbeat() {
  for (const which of ["primary", "check"]) {
    const l = last[which];
    const c = which === "primary" ? primary : check;
    await send(await c.post({ posts: SYMBOLS.map((asset, i) => ({ asset, price: l.prices[i], source_time: l.t, round: l.round })) }));
  }
}

/** Events of one contract in one transaction: [{name, data}]. */
async function events(hash, id) {
  const tx = await server.getTransaction(hash);
  const r = await server.getEvents({ startLedger: tx.ledger, endLedger: tx.ledger + 1, filters: [{ type: "contract", contractIds: [id] }], limit: 100 });
  return r.events.filter((e) => e.txHash === hash).map((e) => ({ name: scValToNative(e.topic[0]), data: scValToNative(e.value) }));
}

const buyer = await client(d, ids.vault, kp.secret());
/** "accepted" if a call simulates cleanly, else the contract error it is refused with. */
const ERRORS = { 4: "MarketClosed", 5: "StalePrice", 8: "TradeTooLarge", 9: "PriceMismatch", 19: "DollarOffPeg", 20: "RelayChanged" };
async function attempt(call) {
  try {
    const err = (await call).simulation?.error;
    if (!err) return "accepted";
    const code = String(err).match(/Error\(Contract, #(\d+)\)/)?.[1];
    return code ? `refused: #${code} ${ERRORS[code] ?? ""}`.trim() : String(err).slice(0, 120);
  } catch (e) {
    return String(e?.message ?? e).slice(0, 120);
  }
}
async function place(dollars) {
  return send(await buyer.place_buy({ user: me, usd_in: BigInt(dollars) * D }));
}
/** Wait out the fill delay, confirm prices (unless told not to), settle; describe what happened. */
async function settle({ confirm = true, wait = FILL_DELAY + 3 } = {}) {
  await sleep(wait);
  if (confirm) await heartbeat();
  // A settle that only records why orders wait writes no state, so the SDK takes it for a read call;
  // send it anyway so the reason is on-chain.
  const tx = await buyer.settle({ max: 10 });
  const sent = await tx.signAndSend({ force: true });
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash;
  const ev = await events(hash, ids.vault);
  const held = ev.find((e) => e.name === "held");
  if (held) return { hash, got: `held: ${REASON[held.data[0]]}` };
  const refund = ev.find((e) => e.name === "refund");
  if (refund) return { hash, got: `refunded: ${REASON[refund.data[2]]}` };
  if (ev.find((e) => e.name === "fill")) return { hash, got: "filled" };
  return { hash, got: "nothing" };
}

// 1. Prices from before this session opened: Friday's close, confirmed now. USDC is at $1.
await setDollar(100_000_000n);
const before = Number(st.stretch_open) - 3600;
await post("primary", live, before);
await post("check", live, before);
await send(await (await client(d, ids.vault, kp.secret())).start());
await place(50);
let r = await settle();
record("1. a price from before the session opened", "held: stale price", r.got, r.hash);

// 2. Fresh prices that agree. An LP funds the pool first.
await post("primary", live);
await post("check", live);
await send(await buyer.lp_deposit({ user: me, usd_in: 300n * D }));
r = await settle();
record("2. fresh prices, both sources agree", "filled", r.got, r.hash);

// 3. The second source puts NVDA 10% higher: past both the regular-hours 3% and the off-hours 8%.
const nvda = SYMBOLS.indexOf("NVDA");
const apart = live.map((p, i) => (i === nvda ? (p * 110n) / 100n : p));
await post("check", apart);
await place(50);
r = await settle();
const v = (await guard.verdict({ assets: SYMBOLS })).result;
record("3. second source 10% away on NVDA", "held: sources disagree", r.got, r.hash);
const lim = Number((await guard.gap_limit()).result);
console.log(`    guard: gap ${(v.max_gap_bps / 100).toFixed(2)}% > ${(lim / 100).toFixed(2)}% (${lim > 300 ? "outside" : "in"} regular hours)`);
let refused = await attempt(guard.prices({ assets: SYMBOLS }));
record("   guard.prices(), as any app would call it", "refused: #9 PriceMismatch", refused);

// 4. Back within 3%.
await post("check", live.map((p, i) => (i === nvda ? (p * 102n) / 100n : p)));
r = await settle();
record("4. second source back within 3%", "filled", r.got, r.hash);

// 5. The relayer goes quiet for longer than the guard allows.
await place(50);
r = await settle({ confirm: false, wait: MAX_AGE + 5 });
record(`5. no confirmation for ${MAX_AGE + 5}s`, "held: stale price", r.got, r.hash);

// 6. Confirmed again.
r = await settle();
record("6. confirmed again", "filled", r.got, r.hash);

// 7. Holders would own more than 80% of the LPs' equity.
await place(150);
r = await settle();
record("7. a buy past the exposure cap", "refunded: exposure cap", r.got, r.hash);

// 8. Above the per-order limit ($200 here): refused before anything is sent.
refused = await attempt(buyer.place_buy({ user: me, usd_in: 250n * D }));
record("8. a $250 order above the $200 limit", "refused: #8 TradeTooLarge", refused);

// 9. USDC slips to $0.96 on the dollar oracle: prices are in dollars, buyers pay in USDC.
await setDollar(96_000_000n);
await place(50);
r = await settle();
record("9. USDC at $0.96 on the dollar oracle", "held: USDC off peg", r.got, r.hash);
refused = await attempt(guard.prices({ assets: SYMBOLS }));
record("   guard.prices(), as any app would call it", "refused: #19 DollarOffPeg", refused);

// 10. Back at $1.
await setDollar(99_950_000n);
r = await settle();
record("10. USDC back at $1", "filled", r.got, r.hash);

// 11. The check relay's admin hands it to another relayer: the guard stops every price.
const relayAdmin = await client(d, ids.check, kp.secret());
await place(25);
const rotated = await send(await relayAdmin.set_relayer({ relayer: Keypair.random().publicKey() }));
r = await settle({ confirm: false });
record("11. the relay admin rotates the check relayer", "held: relay changed", r.got, r.hash ?? rotated);

// 12. Put back: the same relayer the guard was deployed with.
await send(await relayAdmin.set_relayer({ relayer: me }));
r = await settle();
record("12. the relayer is put back", "filled", r.got, r.hash);

const out = new URL("../deployments/scenarios-testnet.json", import.meta.url);
writeFileSync(
  out,
  JSON.stringify({ ranAt: new Date().toISOString(), account: me, contracts: ids, liveCodeFrom: { guard: d.contracts.guard, vault: d.contracts.vault }, steps: log }, null, 2) + "\n",
);
const bad = log.filter((s) => !s.ok).length;
console.log(bad ? `\n${bad} step(s) did not go as expected` : `\nevery step went as expected; written to ${out.pathname}`);
process.exit(bad ? 1 : 0);
