// Verify order arithmetic without network access. --rpc also checks the contracts,
// original transaction arguments, signed identity, ledger outputs and zero inventory.
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Address, Asset, scValToNative, TransactionBuilder, Keypair } from "@stellar/stellar-sdk";
import { client } from "./stellar.mjs";
import { inspect, json, open, server, test } from "./hedge-core.mjs";

export function verify(record) {
  const { config: cfg, open: a, close: b } = record;
  assert.equal(record.network, "testnet");
  assert.equal(record.mockAssets, true);
  assert.equal(record.halted, true);
  assert.equal(record.duplicateSkipped, true);
  assert.equal(cfg.owner, record.owner);
  assert.equal(cfg.lp, record.lp);
  assert.equal(cfg.vault, record.vault);
  assert.equal(record.coverageBps, cfg.coverage_bps);
  assert.equal(record.coverageBps, 7500);
  assert.equal(cfg.quote, new Asset("H7USD", record.issuer).contractId(test.passphrase));
  assert.equal(cfg.markets.length, 2);
  for (const market of cfg.markets)
    assert.equal(market.asset, new Asset("H7" + market.symbol, record.issuer).contractId(test.passphrase));
  assert.equal(BigInt(a.lp_balance) * 4n, BigInt(a.lp_supply) * 3n);
  assert.ok(BigInt(a.supply) > 0n);
  assert.equal(BigInt(b.supply), 0n);
  assert.ok(BigInt(a.cash) > 0n && BigInt(b.cash) < 0n);
  assert.equal(BigInt(b.nonce), BigInt(a.nonce) + 1n);
  assert.ok(BigInt(b.at) - BigInt(a.at) >= 15n);
  for (const row of [a, b]) {
    assert.equal(inspect(row, cfg), "trade");
    assert.equal(row.notionalUsd, row.turnover);
    for (const l of row.legs) assert.equal(l.after, l.target);
    assert.match(row.tx, /^[0-9a-f]{64}$/);
  }
  for (let i = 0; i < a.legs.length; i++) {
    assert.equal(a.legs[i].before, "0");
    assert.equal(b.legs[i].before, a.legs[i].after);
    assert.equal(b.legs[i].after, "0");
  }
  assert.equal(record.transactions.open, a.tx);
  assert.equal(record.transactions.close, b.tx);
  assert.notEqual(a.tx, b.tx);
  // The deployed binary is not compared here: it was built from the Studio commit, and a build of
  // this checkout is newer. `npm run build:deployed` rebuilds that commit and compares the hash.
}

export async function verifyRpc(record) {
  const ctx = await open(record);
  const state = (await ctx.venue.state()).result;
  assert.equal(state.halted, true);
  assert.equal(state.nonce, BigInt(record.close.nonce) + 2n);
  const receipts = await Promise.all(
    [record.open, record.close].map(async (row) => {
      const r = await server.getTransaction(row.tx);
      assert.equal(r.status, "SUCCESS", "RPC transaction unavailable or unsuccessful: " + row.tx);
      assert.equal(r.txHash, row.tx);
      const envelope = r.envelopeXdr.v1.tx;
      const signed = TransactionBuilder.fromXDR(r.envelopeXdr, test.passphrase);
      assert.equal(signed.source, record.owner);
      const actor = Keypair.fromPublicKey(record.owner);
      assert.ok(signed.signatures.some((s) => actor.verify(signed.hash(), s.signature.toBytes())));
      assert.equal(envelope.operations.length, 1);
      const fn = envelope.operations[0].body.value.hostFunction.value;
      assert.equal(Address.fromScAddress(fn.contractAddress).toString(), record.contract);
      assert.equal(fn.functionName.toString(), "execute");
      const [quote] = fn.args.map((a) => scValToNative(a));
      const result = scValToNative(r.returnValue);
      assert.equal(inspect(quote, ctx.cfg), "trade");
      assert.equal(quote.nonce, result.nonce);
      assert.ok(quote.at <= result.at && result.at - quote.at <= 90n);
      const expected = {
        ...row,
        legs: row.legs.map((l) => {
          const copy = { ...l };
          delete copy.after;
          return copy;
        }),
      };
      for (const key of ["action", "tx", "notionalUsd"]) delete expected[key];
      assert.deepEqual(JSON.parse(json(result)), expected);
      return r.ledger;
    }),
  );
  assert.ok(receipts[0] < receipts[1]);
  await Promise.all(
    ctx.cfg.markets.map(async (m) => {
      const token = await client(test, m.asset);
      assert.equal((await token.balance({ id: record.owner })).result, 0n);
    }),
  );
  return receipts;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const record = JSON.parse(readFileSync(new URL("../deployments/hedge-testnet.json", import.meta.url), "utf8"));
  verify(record);
  console.log("Hedge math, LP share, mock asset IDs, holdings and no duplicate verified.");
  if (process.argv.includes("--rpc"))
    console.log(
      "Verified signed hedge swaps, halted venue and flat inventory at ledgers",
      await verifyRpc(record),
    );
}
