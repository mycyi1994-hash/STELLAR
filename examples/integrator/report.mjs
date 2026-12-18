// Standalone watchlist. These are application pins, independent of the SDK's returned metadata.
import { Orbit7, verifyVerdict, jsonReplacer, formatPrice } from "@orbit7/sdk";
import assert from "node:assert/strict";

const pins = {
  creator: "GDY4Z3CC7KMYEE7JQTPO3BJCAKPFZHHIPTWX43VVCUUTGXCVSMOWIFJB",
  symbol: "sAI",
  vault: "CAZYJUHGA2VCNV7RKDEFGDEGO5NCPUOS3P4PN3KIAJK4BMP7SZD5ZDMI",
  // The guard this vault was launched on (17 Dec 2026). The sMAG7 market has since moved to a newer one.
  guard: "CCMCGKCG2TJ27XZM7PQXMWKANVMJHB2TZRUEEVCLM2QB2QMZQZVOMJ2C",
  components: ["NVDA", "MSFT", "GOOGL"],
  weights: [5000, 3000, 2000],
  quorumDemo: "CCSNL3K4LOI6SQ5BHHUKT23AT4NF23M72HLTEZRALGDZMLLNSJBIOA26",
  backingDemo: "CAOBA4YT7NW2IO5JOOJCJKKQZQYOH57SR5KBM7RAFDURZPP5GZ52354A",
  backingTokens: [
    "CDVO5AKANOHJUNBY5O5XDRZFVNLXIF3FIOAIVBETGY3FMJ4AB3NZGM25",
    "CCACQU4ZXFOH7AHH3PSD76WPL5W7MSBDUDWIHLZLRWYLF4Q5QZOKIN2H",
  ],
};
// Guard reads go to the vault's own guard, not the SDK's default (the sMAG7 market's).
const orbit = new Orbit7({
  network: "testnet",
  rpcUrl: process.env.STELLAR_RPC_URL,
  timeoutMs: 30_000,
  contracts: { guard: pins.guard },
});
const policy = { max_gap_bps: 150, max_age: 180n, check_max_age: 172800n };

async function read() {
  const [vault, reserve, relay] = await Promise.all([
    orbit.factory.verify(pins.creator, pins.symbol, pins.vault),
    orbit.backing.reserves(pins.backingDemo),
    orbit.quorum.health(pins.quorumDemo),
  ]);
  assert.deepEqual(vault.config.components, pins.components);
  assert.deepEqual(vault.weights_bps, pins.weights);
  assert.equal(vault.config.guard, pins.guard);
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
