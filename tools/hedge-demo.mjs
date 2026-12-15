// Isolated demonstration. All account keys live only in this process.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { Asset, Operation } from "@stellar/stellar-sdk";
import { buyUsdc, client, explorer, friendbot } from "./stellar.mjs";
import {
  test,
  post,
  deploy,
  submit,
  id,
  setup,
  open,
  cycle,
  settle,
  toggle,
  scale,
  json,
  limits,
} from "./hedge-core.mjs";
import factory from "../deployments/factory-testnet.json" with { type: "json" };

export async function demo(out) {
  const maker = id(),
    trader = id(),
    owner = maker.publicKey(),
    user = trader.publicKey();
  const transactions = {};
  const trace = (step, tx) => {
    transactions[step] = tx;
    console.log(step, explorer(tx));
  };
  const source = await client(test, factory.guard);
  const components = ["NVDA", "MSFT"];
  if ((await source.verdict({ assets: components })).result.reason !== 0)
    throw Error("Demo requires the stock feed session to be open");
  const cfg = {
    admin: owner,
    usd: factory.usd,
    guard: factory.guard,
    components,
    launch_nav: 100n * 100000000n,
    fee_bps: 30,
    fill_delay: 20n,
    max_trade: 1000n * scale,
    cap_bps: 8000,
    rebalance_interval: 86400n,
  };
  await friendbot(owner);
  trace("fund", await buyUsdc(test, maker, 300));
  const asset = new Asset(test.usdc.code, test.usdc.issuer);
  trace(
    "trader",
    await post(
      maker,
      [
        Operation.createAccount({ destination: user, startingBalance: "80" }),
        Operation.changeTrust({ asset, source: user }),
        Operation.payment({ asset, destination: user, amount: "100" }),
      ],
      [trader],
    ),
  );
  const newVault = await deploy(maker, { cfg }, factory.vaultHash);
  trace("vault", newVault.tx);
  const vault = newVault.address;
  const [lp, trade] = await Promise.all([
    client(test, vault, maker.secret()),
    client(test, vault, trader.secret()),
  ]);
  trace("launch", (await submit(await lp.start_weighted({ symbol: "sHDG", weights_bps: [6000, 4000] }))).tx);
  trace("lp", (await submit(await lp.lp_deposit({ user: owner, usd_in: 150n * scale }))).tx);
  trace("otherLp", (await submit(await trade.lp_deposit({ user, usd_in: 50n * scale }))).tx);
  trace("buy", (await submit(await trade.place_buy({ user, usd_in: 40n * scale }))).tx);
  const [book, filled] = await Promise.all([
    setup(maker, vault, owner, limits(7500, 100, 300), trace),
    settle(trade, user),
  ]);
  trace("buySettle", filled);
  const ctx = await open(book, maker);
  trace("resume", await toggle(ctx.venue, false));
  const initial = await cycle(ctx, true);
  assert.equal(initial.action, "trade");
  trace("open", initial.tx);
  const duplicate = await cycle(ctx, true);
  assert.equal(duplicate.action, "balanced");
  const shares = (await trade.balance({ id: user })).result;
  trace("sell", (await submit(await trade.place_sell({ user, shares }))).tx);
  trace("sellSettle", await settle(trade, user));
  const close = await cycle(ctx, true);
  assert.equal(close.action, "trade");
  trace("close", close.tx);
  assert.ok(close.legs.every((l) => l.after === 0n));
  trace("halt", await toggle(ctx.venue, true));
  const stopped = await cycle(ctx, true);
  assert.equal(stopped.action, "halted");
  const proof = {
    ...book,
    user,
    completedAt: new Date().toISOString(),
    open: initial,
    close,
    transactions,
    duplicateSkipped: true,
    halted: true,
  };
  writeFileSync(out, json(proof) + "\n");
  console.log("Verified open, balanced retry, close and halted retry", out);
}
