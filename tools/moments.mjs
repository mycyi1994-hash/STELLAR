// Real past moments, shown to a price guard again.
//
//   node moments.mjs           what the guard says to each one. Reads only: no key, no transaction
//   node moments.mjs --loan    the same moments with loans open, as testnet transactions of throwaway
//                              accounts. Writes deployments/moments-testnet.json
//
// replays/moments.json holds the Chainlink reports of those moments with the signatures their nodes
// made then, and what Binance traded at (replays.mjs collected them). The replay contract has the live
// feeds check the signatures and shows the prices to a guard that runs the live guard's code and
// rules.
//
// --loan borrows test dollars against ten test shares at 78% of their value from a private copy of
// examples/lender, which lets anyone liquidate over 80%. At the wrong price of 21 October the loan
// would be over it. The tokens are made by the script and stand for nothing.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Asset, Keypair, Operation, TransactionBuilder, contract, scValToNative } from "@stellar/stellar-sdk";
import { errorCode, explainCode } from "./explain.mjs";
import { toContract } from "../sdk/src/reports.mjs";
import { BID } from "./fee.mjs";
import { client, deployment, explorer, friendbot, send, serverFor } from "./stellar.mjs";

const data = JSON.parse(readFileSync(new URL("../replays/moments.json", import.meta.url), "utf8"));
const S7 = 10_000_000n;

/** The arguments of the replay contract's `play` for one moment of an event. */
export function scene(all, id, name) {
  const event = all.events.find((e) => e.id === id);
  const m = event.moments.find((x) => x.name === name);
  const report = (r) => toContract(event.symbol, all.reports[r]);
  return {
    at: BigInt(m.at),
    primary: [report(m.primary)],
    check: [report(m.check)],
    witness: [{ asset: event.symbol, price: BigInt(m.witness.price), time: BigInt(m.witness.time) }],
    assets: [event.symbol],
  };
}

const usd = (p) => `$${(Number(p) / 1e8).toFixed(2)}`;
const utc = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");

/** Every moment, and what the guard says to it. */
export async function play(d) {
  const replay = await client(d, d.replay.replay);
  const out = [];
  for (const e of data.events)
    for (const m of e.moments) {
      const shown = (await replay.play(scene(data, e.id, m.name))).result;
      out.push({ event: e.id, symbol: e.symbol, moment: m.name, at: m.at, signed: shown.primary[0].price, witness: BigInt(m.witness.price), reason: shown.verdict.reason, price: shown.verdict.prices[0] });
    }
  return out;
}

async function loans(d) {
  const server = serverFor(d.rpcUrl);
  const [issuer, user, keeper] = [0, 0, 0].map(() => Keypair.random());
  for (const k of [issuer, user, keeper]) await friendbot(k.publicKey());
  const submit = async (kp, ...ops) => {
    const b = new TransactionBuilder(await server.getAccount(kp.publicKey()), { fee: BID, networkPassphrase: d.passphrase });
    for (const op of ops) b.addOperation(op);
    let tx = b.setTimeout(60).build();
    if (ops[0].body?.type === "invokeHostFunction") tx = await server.prepareTransaction(tx);
    tx.sign(kp);
    const sent = await server.sendTransaction(tx);
    const r = await server.pollTransaction(sent.hash, { attempts: 30 });
    if (r.status !== "SUCCESS") throw new Error(`${r.status} ${sent.hash}`);
    return r;
  };
  const assets = Object.fromEntries(["TSLAtest", "AMZNtest", "USDtest"].map((code) => [code, new Asset(code, issuer.publicKey())]));
  for (const asset of Object.values(assets)) await submit(issuer, Operation.createStellarAssetContract({ asset }));
  const token = (code) => assets[code].contractId(d.passphrase);
  for (const k of [user, keeper]) {
    await submit(k, ...Object.values(assets).map((asset) => Operation.changeTrust({ asset })));
    await submit(issuer, ...Object.entries(assets).map(([code, asset]) => Operation.payment({ destination: k.publicKey(), asset, amount: code === "USDtest" ? "10000" : "10" })));
  }

  const as = (kp) => ({ fee: BID, rpcUrl: d.rpcUrl, server, networkPassphrase: d.passphrase, publicKey: kp.publicKey(), signTransaction: contract.basicNodeSigner(kp, d.passphrase).signTransaction });
  const record = { ranAt: new Date().toISOString(), scripted: true, replay: d.replay, accounts: { issuer: issuer.publicKey(), user: user.publicKey(), keeper: keeper.publicKey() }, tokens: Object.fromEntries(Object.keys(assets).map((c) => [c, token(c)])), lenders: {}, steps: [] };
  const step = (what, result, tx) => {
    record.steps.push({ what, result, tx });
    console.log(`${what}\n    ${result}${tx ? `  ${explorer(tx)}` : ""}`);
  };
  const replay = await client(d, d.replay.replay, keeper.secret());
  const show = async (id, name) => {
    const tx = await replay.play(scene(data, id, name));
    const { verdict, primary } = tx.result;
    const e = data.events.find((x) => x.id === id);
    const at = e.moments.find((m) => m.name === name).at;
    step(`${utc(at)} UTC: Chainlink signed ${usd(primary[0].price)} for ${e.symbol}`, verdict.reason ? `refused, #${verdict.reason}: ${explainCode(verdict.reason)}` : `priced at ${usd(verdict.prices[0])}`, await send(tx));
    return { signed: primary[0].price, reason: verdict.reason };
  };
  const wasm = readFileSync(new URL("../target/wasm32v1-none/release/orbit7_lender.wasm", import.meta.url));
  // The lender's code, so that the record names what ran. A lender from before the bonus would
  // take the terms and drop it without a word.
  if (!wasm.includes("bonus")) throw new Error("orbit7_lender.wasm is from before the bonus: build examples/lender from this checkout");
  record.lenderWasm = createHash("sha256").update(wasm).digest("hex");
  const upload = await submit(issuer, Operation.uploadContractWasm({ wasm }));
  const lender = async (ticker) => {
    const terms = { guard: d.replay.replayGuard, ticker, stock: token(`${ticker}test`), dollar: token("USDtest"), borrow: 78n, liquidate: 80n, bonus: 5n };
    const tx = await contract.Client.deploy({ terms }, { ...as(issuer), wasmHash: Buffer.from(scValToNative(upload.returnValue)).toString("hex") });
    const id = (await tx.signAndSend()).result.options.contractId;
    record.lenders[ticker] = id;
    const dollars = await client(d, token("USDtest"), issuer.secret());
    await send(await dollars.transfer({ from: issuer.publicKey(), to: id, amount: 10_000n * S7 }));
    return { borrow: await client(d, id, user.secret()), liquidate: await client(d, id, keeper.secret()) };
  };
  /** Try to liquidate. A refusal is a failed simulation, so it leaves no transaction. */
  const liquidate = async (l) => {
    const tx = await l.liquidate.liquidate({ by: keeper.publicKey(), user: user.publicKey() });
    const code = tx.simulation?.error ? errorCode(tx.simulation.error) : null;
    if (code !== null) return step("a liquidator tries to take the shares", `refused, #${code}${code === 9 ? `: ${explainCode(9)}` : ": the loan is covered"}`, null);
    step("a liquidator tries to take the shares", "liquidated", await send(tx));
  };
  const borrow = async (l, price) => {
    const dollars = (price * 78n) / 100n; // ten shares at 8 decimals, in dollars of 7
    step(`borrow $${(Number(dollars) / 1e7).toFixed(2)} against 10 shares worth $${(Number(price) / 1e7).toFixed(2)}`, "lent", await send(await l.borrow.borrow({ user: user.publicKey(), shares: 10n * S7, dollars })));
  };

  const tsla = await lender("TSLA");
  await borrow(tsla, (await show("tsla-false-drop", "before")).signed);
  await show("tsla-false-drop", "wrong");
  await liquidate(tsla);
  await show("tsla-false-drop", "after");
  await liquidate(tsla);
  const amzn = await lender("AMZN");
  await borrow(amzn, (await show("amzn-real-drop", "before")).signed);
  await show("amzn-real-drop", "dropped");
  await liquidate(amzn);
  writeFileSync(new URL("../deployments/moments-testnet.json", import.meta.url), JSON.stringify(record, null, 2) + "\n");
}

/** The network could not be reached at all, as opposed to an answer from it that says no. */
export const unreachable = (e) =>
  (e?.isAxiosError === true && !e.response) ||
  /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|fetch failed|socket hang up|tunnel|network error/i.test(`${e?.code ?? ""} ${e?.cause?.code ?? ""} ${e?.message ?? e}`);

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const d = deployment();
  try {
    if (process.argv.includes("--loan")) await loans(d);
    else
      for (const m of await play(d))
        console.log(`${utc(m.at)}  ${m.symbol} ${m.moment.padEnd(8)} Chainlink signed ${usd(m.signed)}, Binance ${usd(m.witness)}  ->  ${m.reason ? `refused, #${m.reason}: ${explainCode(m.reason)}` : `priced at ${usd(m.price)}`}`);
  } catch (e) {
    if (!unreachable(e)) throw e;
    // Every moment is judged by the contract on testnet, so without testnet there is nothing to show.
    console.error(`Stellar testnet could not be reached from here (${d.rpcUrl}), so no moment was judged.`);
    console.error("Without a network: `cargo test -p orbit7-replay -p orbit7-guard` runs the same contracts over the recorded");
    console.error("reports and 745 recorded minutes, and `npm run test:js` the same rule in TypeScript.");
    process.exit(1);
  }
}
