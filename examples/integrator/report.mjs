// Standalone watchlist. These are application pins, independent of the SDK's returned metadata.
import { Orbit7, verifyVerdict, jsonReplacer, formatPrice } from "@orbit7/sdk";
import assert from "node:assert/strict";

const pins = {
  creator: "GCLTCOLK2NLUQVQWABE5M4M2MVELPL74KY7XOYKEMFTEUFUOKBKUSRJG",
  symbol: "sAI",
  vault: "CBXTK6W5G5TDPNTSVHTO76MRMCUKUQVVTEZDNTVXTGHZDDRRJQ3GKBD2",
  components: ["NVDA", "MSFT", "GOOGL"],
  weights: [5000, 3000, 2000],
  quorumDemo: "CDMCHU7SEMFE4GI6BUXCGTMS7LHOAEL7CAW554Q7PGVNEK52OO2HSQF3",
  backingDemo: "CAC572QQO5J5SANIA5IJJVF7SORJYPUVT56ECEPTH762A6YRJK7DEZYV",
  backingTokens: [
    "CAFJLR5BFFAWX3OLFU5E6QV4IRW43CIA6FPSNYY6UZKGR4ZXD3TVJK5N",
    "CCFHMHFB2WZ3ORIAVQ3QZWNIDQTINN4KV237YRUMQAAYAVMGOWMQLYZ2",
  ],
};
const orbit = new Orbit7({ network: "testnet", rpcUrl: process.env.STELLAR_RPC_URL, timeoutMs: 30_000 });
const policy = { max_gap_bps: 150, max_age: 180n, check_max_age: 172800n };

async function read() {
  const [vault, reserve, relay] = await Promise.all([
    orbit.factory.verify(pins.creator, pins.symbol, pins.vault),
    orbit.backing.reserves(pins.backingDemo),
    orbit.quorum.health(pins.quorumDemo),
  ]);
  assert.deepEqual(vault.config.components, pins.components);
  assert.deepEqual(vault.weights_bps, pins.weights);
  assert.equal(vault.config.guard, orbit.contracts.guard);
  assert.deepEqual(
    reserve.legs.map((r) => r.leg.token),
    pins.backingTokens,
  );
  assert.equal(reserve.hybrid, false);
  const [guard, nav] = await Promise.all([
    orbit.guard.verdict(vault.config.components),
    orbit.index.info(vault.vault),
  ]);
  const decision = verifyVerdict(guard, policy);
  const visible = decision.accepted && nav.live && nav.blocked_by === 0 && nav.nav > 0n;
  return {
    network: "Stellar testnet",
    at: new Date().toISOString(),
    watchlist: {
      id: vault.vault,
      ticker: vault.symbol,
      target_bps: Object.fromEntries(pins.components.map((s, i) => [s, pins.weights[i]])),
      quote: visible ? formatPrice(nav.nav) : null,
      status: visible ? "Display quote" : decision.accepted ? "Vault withholds NAV" : decision.reason,
      next_buy_fee_bps: vault.risk.buy_fee_bps,
      locked_reserve_base_units: vault.risk.reserve_usd,
    },
    separate_test_fixtures: {
      scripted_relay: { status: relay.status, confirmation_age_seconds: relay.age },
      mock_basket: { status: reserve.status, outstanding_lots: reserve.lots },
    },
  };
}
try {
  console.log(JSON.stringify(await read(), jsonReplacer, 2));
} catch (error) {
  console.error("Report unavailable. No quote published.", error.message);
  process.exitCode = 1;
}
