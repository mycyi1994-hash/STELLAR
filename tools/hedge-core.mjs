// The mock exchange handles the complete basket atomically. This worker only
// quotes and signs a bounded order. It cannot change the LP vault's accounting.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  Asset,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  contract,
  rpc,
} from "@stellar/stellar-sdk";
import { client, pad } from "./stellar.mjs";
import network from "../deployments/testnet.json" with { type: "json" };
import factory from "../deployments/factory-testnet.json" with { type: "json" };

export const scale = 10_000_000n;
export const test = Object.freeze({
  network: "testnet",
  passphrase: Networks.TESTNET,
  rpcUrl: "https://soroban-testnet.stellar.org",
  usdc: network.usdc,
});
export const server = new rpc.Server(test.rpcUrl, { timeout: 30000 });
export const wasm = () =>
  readFileSync(new URL("../target/wasm32v1-none/release/orbit7_hedge.wasm", import.meta.url));
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const json = (x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
export const options = (kp) => ({
  rpcUrl: test.rpcUrl,
  networkPassphrase: test.passphrase,
  publicKey: kp.publicKey(),
  server,
  signTransaction: contract.basicNodeSigner(kp, test.passphrase).signTransaction,
});
export const id = () => Keypair.random();
export const checkId = (x) => StrKey.isValidContract(x) || StrKey.isValidEd25519PublicKey(x);

export function limits(coverageBps, maxOrder, maxDay) {
  if (
    ![coverageBps, maxOrder, maxDay].every(Number.isSafeInteger) ||
    coverageBps < 1 ||
    coverageBps > 10000 ||
    maxOrder < 1 ||
    maxOrder > 1000 ||
    maxDay < maxOrder ||
    maxDay > 5000
  )
    throw Error("Invalid coverage or turnover limits");
  return { coverage_bps: coverageBps, max_order: BigInt(maxOrder) * scale, max_day: BigInt(maxDay) * scale };
}
export function targetUnits(plan, leg, coverageBps) {
  const supply = BigInt(plan.supply),
    lp = BigInt(plan.lp_balance),
    total = BigInt(plan.lp_supply);
  if (supply < 0n || lp < 0n || total < lp || (!total && supply) || BigInt(leg.units) <= 0n)
    throw Error("Invalid exposure");
  const shares = lp === 0n ? 0n : (supply * lp) / total;
  return (((shares * BigInt(coverageBps)) / 10000n) * BigInt(leg.units)) / 1_000_000_000_000n;
}
export function inspect(plan, cfg) {
  assert.equal(plan.legs.length, cfg.markets.length);
  let turnover = 0n,
    cash = 0n;
  for (const [i, l] of plan.legs.entries()) {
    assert.equal(l.asset, cfg.markets[i].asset);
    assert.equal(l.symbol, cfg.markets[i].symbol);
    assert.equal(BigInt(l.target), targetUnits(plan, l, cfg.coverage_bps));
    const qty = BigInt(l.target) - BigInt(l.before);
    const px = BigInt(l.price);
    assert.ok(px > 0n);
    const cost =
      qty > 0n
        ? (((qty * px + 99_999_999n) / 100_000_000n) * 10010n + 9999n) / 10000n
        : -((((-qty * px) / 100_000_000n) * 9990n) / 10000n);
    assert.equal(cost, BigInt(l.pay));
    turnover += cost < 0n ? -cost : cost;
    cash += cost;
  }
  assert.equal(BigInt(plan.turnover), turnover);
  assert.equal(BigInt(plan.cash), cash);
  assert.ok(turnover <= BigInt(cfg.max_order));
  return turnover === 0n ? "balanced" : "trade";
}

export async function submit(call) {
  const sent = await pad(call).signAndSend();
  const tx = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash;
  if (!tx || sent.getTransactionResponse?.status !== "SUCCESS")
    throw Error("Transaction not confirmed. Check ledger before continuing: " + (tx ?? "unknown"));
  return { tx, result: sent.result };
}
export async function post(kp, ops, extra = [], prepare = false) {
  const b = new TransactionBuilder(await server.getAccount(kp.publicKey()), {
    fee: "10000",
    networkPassphrase: test.passphrase,
  });
  for (const op of ops) b.addOperation(op);
  let tx = b.setTimeout(90).build();
  if (prepare) tx = await server.prepareTransaction(tx);
  tx.sign(kp, ...extra);
  const r = await server.sendTransaction(tx);
  if (r.status !== "PENDING" || (await server.pollTransaction(r.hash, { attempts: 30 })).status !== "SUCCESS")
    throw Error("Transaction not confirmed: " + r.hash);
  return r.hash;
}
export async function deploy(kp, params, wasmHash) {
  const tx = await contract.Client.deploy(params, { ...options(kp), wasmHash });
  const sent = await tx.signAndSend();
  assert.equal(sent.getTransactionResponse?.status, "SUCCESS");
  return { address: sent.result.options.contractId, tx: sent.sendTransactionResponse.hash };
}
export async function checkVault(vault) {
  assert.ok(StrKey.isValidContract(vault), "Invalid weighted vault");
  assert.equal(
    digest(await server.getContractWasmByContractId(vault)),
    factory.vaultHash,
    "Unrecognized weighted vault WASM",
  );
  const v = await client(test, vault);
  const cfg = (await v.config()).result;
  assert.equal(cfg.guard, factory.guard);
  assert.equal(cfg.usd, factory.usd);
  assert.equal((await v.risk_info()).result.enabled, true, "Expected a weighted vault");
  return cfg.components;
}
export async function setup(kp, vault, lp, policy, record) {
  assert.ok(checkId(lp), "Invalid LP address");
  const owner = kp.publicKey();
  const names = await checkVault(vault);
  const issuer = id();
  const notes = ["H7USD", ...names.map((x) => "H7" + x)].map((x) => new Asset(x, issuer.publicKey()));
  const raw = wasm();
  const wasmHash = digest(raw);
  const opts = {
    owner,
    vault,
    lp,
    quote: notes[0].contractId(test.passphrase),
    ...policy,
    markets: names.map((symbol, i) => ({ symbol, asset: notes[i + 1].contractId(test.passphrase) })),
  };
  const init = [
    Operation.createAccount({ destination: issuer.publicKey(), startingBalance: "10" }),
    ...notes.map((asset) => Operation.changeTrust({ asset })),
    ...notes.map((asset) =>
      Operation.payment({
        source: issuer.publicKey(),
        destination: owner,
        asset,
        amount: asset === notes[0] ? "20000" : "1000",
      }),
    ),
  ];
  record("mock", await post(kp, init, [issuer]));
  for (const asset of notes) {
    record("wrap" + asset.getCode(), await post(kp, [Operation.createStellarAssetContract({ asset })], [], true));
  }
  const installed = await server.getContractWasmByHash(Buffer.from(wasmHash, "hex")).catch(() => null);
  if (!installed) record("upload", await post(kp, [Operation.uploadContractWasm({ wasm: raw })], [], true));
  const book = await deploy(kp, { cfg: opts }, wasmHash);
  record("venue", book.tx);
  for (const [i, a] of notes.entries()) {
    const c = await client(test, a.contractId(test.passphrase), kp.secret());
    const { tx } = await submit(
      await c.transfer({ from: owner, to: book.address, amount: BigInt(i === 0 ? 10000 : 1000) * scale }),
    );
    record("seed" + a.getCode(), tx);
  }
  return {
    network: "testnet",
    mockAssets: true,
    contract: book.address,
    owner,
    lp,
    vault,
    issuer: issuer.publicKey(),
    wasmHash,
    coverageBps: opts.coverage_bps,
    config: opts,
  };
}
export async function open(record, kp) {
  assert.equal(record.network, "testnet");
  assert.equal(record.mockAssets, true);
  if (kp) assert.equal(kp.publicKey(), record.owner, "Operator does not own venue");
  const [bytes, symbols, venue] = await Promise.all([
    server.getContractWasmByContractId(record.contract),
    checkVault(record.vault),
    client(test, record.contract, kp?.secret()),
  ]);
  assert.equal(digest(bytes), record.wasmHash);
  if (kp) assert.equal(digest(wasm()), record.wasmHash, "Local WASM mismatch");
  const cfg = (await venue.config()).result;
  assert.equal(cfg.owner, record.owner);
  assert.equal(cfg.lp, record.lp);
  assert.equal(cfg.vault, record.vault);
  assert.equal(cfg.coverage_bps, record.coverageBps);
  assert.equal(cfg.max_day, BigInt(record.config.max_day));
  assert.equal(cfg.max_order, BigInt(record.config.max_order));
  assert.equal(cfg.quote, new Asset("H7USD", record.issuer).contractId(test.passphrase));
  assert.deepEqual(
    cfg.markets,
    symbols.map((symbol) => ({
      symbol,
      asset: new Asset("H7" + symbol, record.issuer).contractId(test.passphrase),
    })),
  );
  return { venue, cfg };
}
export async function toggle(venue, halted) {
  const state = (await venue.state()).result;
  if (state.halted === halted) return null;
  return (await submit(await venue.set_halted({ halted }))).tx;
}
// The SDK sometimes returns a typed Err in .result instead of throwing.
// Inspect the raw simulation before any signature or RPC submission.
async function simulate(build) {
  try {
    const call = await build();
    if (call.simulation?.error) throw Error(call.simulation.error);
    return call;
  } catch (e) {
    if (/Error\(Contract, #(403|404|407|408|409|410|411|412)\)/.test(String(e.message))) e.hold = true;
    throw e;
  }
}
export async function cycle(ctx, execute, shouldStop = () => false) {
  const { venue, cfg } = ctx;
  const state = (await venue.state()).result;
  if (state.halted) return { action: "halted", state };
  const plan = (await simulate(() => venue.preview())).result;
  if (inspect(plan, cfg) === "balanced") return { action: "balanced", plan };
  if (!execute || shouldStop()) return { action: "preview", plan };
  const call = await simulate(() => venue.execute({ quote: plan }));
  if (shouldStop()) return { action: "preview", plan };
  const { tx, result } = await submit(call);
  assert.equal(inspect(result, cfg), "trade");
  const legs = await Promise.all(
    result.legs.map(async (leg) => {
      const c = await client(test, leg.asset);
      const after = (await c.balance({ id: cfg.owner })).result;
      assert.equal(after, leg.target);
      return { ...leg, after };
    }),
  );
  return { action: "trade", tx, notionalUsd: result.turnover, ...result, legs };
}
export async function settle(v, user) {
  const end = Date.now() + 180_000;
  while (Date.now() < end) {
    if ((await v.order_ready({ user })).result) {
      const s = await v.settle({ max: 1 });
      if (s.result === 1) return (await submit(s)).tx;
    }
    await sleep(5000);
  }
  throw Error("Missing a qualifying fresh price");
}
