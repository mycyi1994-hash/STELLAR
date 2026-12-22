// The price guard refusing, on-chain, with a transaction for every step.
//
// Deploys a private copy of the guard and the vault on three price relays that this script controls
// (standing in for Coinbase, Binance and Arbitrum), from the code already on testnet (the same wasm
// as the live deployment; no Rust needed), and plays scripted prices through it:
//
//   1. a price from before the session opened  -> the order waits (held: stale)
//   2. fresh prices, all three agree           -> it fills
//   3. Coinbase 10% away on NVDA               -> in regular hours Binance and Arbitrum outvote it and
//                                                 the order fills at the middle price; outside them
//                                                 only two vote, so it waits (held: disagree)
//   4. all three apart on NVDA                 -> the next order waits (held: sources disagree)
//   5. back within 1%                          -> it fills
//   6. no relayer confirmation for 60 s        -> the next order waits (held: stale)
//   7. Coinbase silent, the others confirmed   -> in regular hours it fills on Binance and
//                                                 Arbitrum; outside them it waits (held: stale)
//   8. a buy that would push holder claims past 80% of the LPs' equity -> refunded (cap)
//   9. a buy above the per-order limit         -> refused before it is sent (and, on a vault with
//                                                 the $1 minimum, a 50-cent buy is refused too)
//  10. USDC at $0.96 on the dollar oracle      -> the next order waits (held: USDC off peg)
//  11. back at $1                              -> it fills
//  12. one relay's admin hands it to another   -> that relay loses its vote; the order still fills
//      key (the primary's, when the guard pins
//      one key per relay)
//  13. a second relay is rotated               -> the next order waits (held: relay changed)
//  14. both relayers are put back              -> it fills
//
// The live guard reads USDC from Reflector's oracle; here a third scripted relay stands in for it, so
// the dollar can be moved on purpose.
//
// Each relay is posted by its own key, as the live guard requires (one pinned relayer per relay, all
// different): this account posts the primary, and two generated, Friendbot-funded keys post the
// backup and the check. A live guard from before that change pins one relayer for all three; the
// copy then follows it and this account posts all three.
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
const REASON = { 4: "market closed", 5: "stale price", 8: "order too large", 9: "sources disagree", 10: "exposure cap", 19: "USDC off peg", 20: "relay changed", 90: "NAV too large to compute" };

const kp = Keypair.random();
const me = kp.publicKey();
// The live guard's pin shape decides the copy's: one relayer per relay, or one for all three.
const livePins = (await (await client(d, d.contracts.guard)).config()).result.pins;
const SPLIT = livePins?.tag === "Pinned" && !("relayer" in livePins.values[0]);
const keys = { primary: kp, backup: SPLIT ? Keypair.random() : kp, check: SPLIT ? Keypair.random() : kp };
const log = [];
const record = (step, expect, got, hash) => {
  const ok = expect === got;
  log.push({ step, expect, got, ok, tx: hash ?? null });
  console.log(`${ok ? "ok " : "BAD"} ${step}\n    ${got}${hash ? `\n    ${explorer(hash)}` : ""}`);
  if (!ok) console.log(`    expected: ${expect}`);
};

// Whether the Arbitrum feed votes now (regular NYSE hours; the guard's own calendar decides).
const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });
const regular = () => {
  const p = Object.fromEntries(NY.formatToParts(new Date()).map((x) => [x.type, x.value]));
  const m = Number(p.hour) * 60 + Number(p.minute);
  return !["Sat", "Sun"].includes(p.weekday) && m >= 570 && m < 960;
};

const clock = await client(d, d.contracts.clock);
const st = (await clock.status()).result;
if (st.state !== 0) {
  console.log(`The US equity feeds are not in session now (next open ${new Date(Number(st.next_open) * 1000).toISOString()}).`);
  console.log("Every order would wait for the market, so there is nothing to show. Run this between Sunday 20:00 and Friday 20:00 New York.");
  process.exit(0);
}

// Step 1 launches the copy at prices from before this session opened, and a vault launches only at
// prices under four days old (LAUNCH_MAX_AGE): late in the week (Friday) the session is older than
// that, so step 1 is skipped and the copy launches on fresh prices.
const OLD_SESSION = Date.now() / 1000 - Number(st.stretch_open) > 4 * 86_400 - 3600;

console.log(`account ${me}`);
await friendbot(me);
if (SPLIT) for (const k of [keys.backup, keys.check]) await friendbot(k.publicKey());
await buyUsdc(d, kp, 950);
console.log(`funded: 10,000 test XLM (Friendbot), 950 USDC bought on the Stellar DEX${SPLIT ? "; backup and check relayer keys funded" : ""}\n`);

// The live deployment's code, by hash.
const hashOf = async (id) => createHash("sha256").update(await server.getContractWasmByContractId(id)).digest("hex");
const signer = contract.basicNodeSigner(kp, d.passphrase).signTransaction;
const opts = { rpcUrl: d.rpcUrl, networkPassphrase: d.passphrase, publicKey: me, signTransaction: signer };
async function deploy(fromId, args) {
  const tx = await contract.Client.deploy(args, { ...opts, wasmHash: await hashOf(fromId) });
  const sent = await tx.signAndSend();
  return sent.result; // a client for the new contract
}

const relayArgs = (source, by = kp) => ({ admin: me, relayer: by.publicKey(), source, assets: SYMBOLS, max_move_bps: 3000 });
const primary = await deploy(d.contracts.indexRelay, relayArgs("scenario: scripted copy of the index prices", keys.primary));
const backup = await deploy(d.contracts.indexRelay, relayArgs("scenario: scripted backup prices", keys.backup));
const check = await deploy(d.contracts.checkRelay, relayArgs("scenario: scripted check prices", keys.check));
// Each relay posted by its own key.
const RELAYS = {
  primary,
  backup: SPLIT ? await client(d, backup.options.contractId, keys.backup.secret()) : backup,
  check: SPLIT ? await client(d, check.options.contractId, keys.check.secret()) : check,
};
const dollar = await deploy(d.contracts.indexRelay, { ...relayArgs("scenario: scripted USDC/USD, standing in for Reflector"), assets: ["USDC"] });
const guard = await deploy(d.contracts.guard, {
  cfg: {
    clock: d.contracts.clock,
    primary: primary.options.contractId,
    backup: backup.options.contractId,
    check: check.options.contractId,
    max_gap_bps: 100,
    max_age: MAX_AGE,
    primary_max_age: 93600,
    backup_max_age: 3600,
    check_max_age: 3600,
    pins: {
      tag: "Pinned",
      values: [
        SPLIT
          ? { primary_relayer: me, backup_relayer: keys.backup.publicKey(), check_relayer: keys.check.publicKey(), max_move_bps: 3000 }
          : { relayer: me, max_move_bps: 3000 },
      ],
    },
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
  backup: backup.options.contractId,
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
const last = { primary: null, backup: null, check: null };
async function post(which, prices, sourceTime) {
  const c = RELAYS[which];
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
/** The relayer's heartbeat: the same rounds, confirmed now (on the relays named). */
async function heartbeat(which3 = ["primary", "backup", "check"]) {
  for (const which of which3) {
    const l = last[which];
    const c = RELAYS[which];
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
const ERRORS = { 4: "MarketClosed", 5: "StalePrice", 8: "TradeTooLarge", 9: "PriceMismatch", 19: "DollarOffPeg", 20: "RelayChanged", 21: "TooSmall" };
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
async function settle({ confirm = true, wait = FILL_DELAY + 3, relays } = {}) {
  await sleep(wait);
  if (confirm) await heartbeat(relays);
  // A settle that only records why orders wait writes no state, so the SDK takes it for a read call;
  // send it anyway so the reason is on-chain.
  const tx = await buyer.settle({ max: 10 });
  const sent = await tx.signAndSend({ force: true });
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash;
  const ev = await events(hash, ids.vault);
  // Which two sources priced each stock, on a vault that records it.
  const priced = ev.find((e) => e.name === "priced");
  if (priced) console.log(`    priced by ${[...new Set(priced.data.sources)].join(", ")}`);
  const held = ev.find((e) => e.name === "held");
  if (held) return { hash, got: `held: ${REASON[held.data[0]]}` };
  const refund = ev.find((e) => e.name === "refund");
  if (refund) return { hash, got: `refunded: ${REASON[refund.data[2]]}` };
  if (ev.find((e) => e.name === "fill")) return { hash, got: "filled" };
  return { hash, got: "nothing" };
}

const NAMES = ["Coinbase", "Binance", "Arbitrum", "none"];
const all = async (prices, t) => {
  for (const w of ["primary", "backup", "check"]) await post(w, prices, t);
};

// 1. Prices from before this session opened: Friday's close, confirmed now. USDC is at $1.
await setDollar(100_000_000n);
let r;
if (OLD_SESSION) {
  await all(live);
  await send(await (await client(d, ids.vault, kp.secret())).start());
  const skip = "skipped: this session opened over 4 days ago, past the vault's launch limit (unit test: weekend_orders_wait_for_a_price_from_after_the_reopening)";
  record("1. a price from before the session opened", skip, skip);
} else {
  const before = Number(st.stretch_open) - 3600;
  await all(live, before);
  await send(await (await client(d, ids.vault, kp.secret())).start());
  await place(50);
  r = await settle();
  record("1. a price from before the session opened", "held: stale price", r.got, r.hash);
}

// 2. Fresh prices that agree. An LP funds the pool first.
await all(live);
await send(await buyer.lp_deposit({ user: me, usd_in: 450n * D }));
if (OLD_SESSION) await place(50);
r = await settle();
record("2. fresh prices, all three agree", "filled", r.got, r.hash);

// 3. Coinbase puts NVDA 10% higher; Binance and Arbitrum do not.
const nvda = SYMBOLS.indexOf("NVDA");
const scale = (pct) => live.map((p, i) => (i === nvda ? (p * BigInt(100 + pct)) / 100n : p));
const reg = regular();
await post("primary", scale(10));
await place(50);
r = await settle();
record(`3. Coinbase 10% away on NVDA (${reg ? "regular hours" : "outside regular hours"})`, reg ? "filled" : "held: sources disagree", r.got, r.hash);
const pick = (await guard.sources({ assets: SYMBOLS })).result[nvda];
if (r.got === "filled") console.log(`    guard: NVDA priced by ${NAMES[pick.price]}, agreed by ${NAMES[pick.check]}`);

// 4. All three apart on NVDA: no pair within 1%.
await post("backup", scale(5));
await post("check", scale(-5));
if (r.got === "filled") await place(50); // outside regular hours step 3's order is still waiting
r = await settle();
record("4. all three sources apart on NVDA", "held: sources disagree", r.got, r.hash);
let refused = await attempt(guard.checked_prices({ assets: SYMBOLS }));
record("   guard.checked_prices(), as any app would call it", "refused: #9 PriceMismatch", refused);

// 5. Back within 1%.
await all(scale(1));
r = await settle();
record("5. sources back within 1%", "filled", r.got, r.hash);
// Outside regular hours step 3 did not fill: buy the same $50 now, so step 8 starts from the same claims.
if (!reg) {
  await place(50);
  await settle();
}

// 6. The relayer goes quiet for longer than the guard allows.
await place(50);
r = await settle({ confirm: false, wait: MAX_AGE + 5 });
record(`6. no confirmation for ${MAX_AGE + 5}s`, "held: stale price", r.got, r.hash);

// 7. Coinbase stays silent; Binance and Arbitrum are confirmed.
const reg7 = regular();
r = await settle({ relays: ["backup", "check"] });
record(`7. Coinbase silent, the others confirmed (${reg7 ? "regular hours" : "outside regular hours"})`, reg7 ? "filled" : "held: stale price", r.got, r.hash);
if (!reg7) {
  r = await settle();
  record("   Coinbase confirmed again", "filled", r.got, r.hash);
}

// 8. Holders would own more than 80% of the LPs' equity.
await place(200);
r = await settle();
record("8. a buy past the exposure cap", "refunded: exposure cap", r.got, r.hash);

// 9. Above the per-order limit ($200 here): refused before anything is sent.
refused = await attempt(buyer.place_buy({ user: me, usd_in: 250n * D }));
record("9. a $250 order above the $200 limit", "refused: #8 TradeTooLarge", refused);
if (SPLIT) {
  // The live vault with the $1 minimum comes with the guard that pins one key per relay.
  refused = await attempt(buyer.place_buy({ user: me, usd_in: D / 2n }));
  record("   a 50-cent order below the $1 minimum", "refused: #21 TooSmall", refused);
}

// 10. USDC slips to $0.96 on the dollar oracle: prices are in dollars, buyers pay in USDC.
await setDollar(96_000_000n);
await place(50);
r = await settle();
record("10. USDC at $0.96 on the dollar oracle", "held: USDC off peg", r.got, r.hash);
refused = await attempt(guard.checked_prices({ assets: SYMBOLS }));
record("   guard.checked_prices(), as any app would call it", "refused: #19 DollarOffPeg", refused);

// 11. Back at $1.
await setDollar(99_950_000n);
r = await settle();
record("11. USDC back at $1", "filled", r.got, r.hash);

// 12. The check relay's admin hands it to another relayer: it loses its vote, two remain. With one
// key per relay, the other key is the primary's: one key may not cast two votes.
const checkAdmin = await client(d, ids.check, kp.secret());
const backupAdmin = await client(d, ids.backup, kp.secret());
await place(25);
await send(await checkAdmin.set_relayer({ relayer: SPLIT ? me : Keypair.random().publicKey() }));
r = await settle({ relays: ["primary", "backup"] });
record(`12. the Arbitrum relay is handed to ${SPLIT ? "the primary's key" : "another key"}: it loses its vote`, "filled", r.got, r.hash);

// 13. The backup relay is rotated too: one vote left, so every price stops.
await place(25);
const rotated = await send(await backupAdmin.set_relayer({ relayer: Keypair.random().publicKey() }));
r = await settle({ relays: ["primary"] });
record("13. the Binance relay is rotated too", "held: relay changed", r.got, r.hash ?? rotated);

// 14. Put back: the relayer the guard pinned for each.
await send(await checkAdmin.set_relayer({ relayer: keys.check.publicKey() }));
await send(await backupAdmin.set_relayer({ relayer: keys.backup.publicKey() }));
r = await settle();
record("14. both relayers are put back", "filled", r.got, r.hash);

const out = new URL("../deployments/scenarios-testnet.json", import.meta.url);
writeFileSync(
  out,
  JSON.stringify({ ranAt: new Date().toISOString(), account: me, contracts: ids, liveCodeFrom: { guard: d.contracts.guard, vault: d.contracts.vault }, steps: log }, null, 2) + "\n",
);
const bad = log.filter((s) => !s.ok).length;
console.log(bad ? `\n${bad} step(s) did not go as expected` : `\nevery step went as expected; written to ${out.pathname}`);
process.exit(bad ? 1 : 0);
