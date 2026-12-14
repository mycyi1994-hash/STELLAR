// Checks the relayer's work without trusting it. For every price stored in the two PriceRelay
// contracts on Stellar testnet, it reads the same Chainlink round on Base or Arbitrum and confirms
// the price and time are identical, then shows what the vault's price guard currently sees.
// Needs no key.
//
//   node verify.mjs
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { AGG_ABI, checkFeeds, clientFor } from "./chainlink.mjs";
import { client, deployment } from "./stellar.mjs";

const d = deployment();
const STATE = ["open", "weekend", "holiday", "early close", "outside 2026-2035"];
const BLOCKED = { 4: "the market is closed", 5: "a price is stale", 9: "the two sources disagree" };
let bad = 0;

for (const [key, relayId] of [["index", d.contracts.indexRelay], ["check", d.contracts.checkRelay]]) {
  const src = SOURCES[key];
  const evm = clientFor(src);
  await checkFeeds(evm, src.feeds);
  const relay = await client(d, relayId);
  const label = (await relay.source()).result;
  const quotes = (await relay.quotes({ assets: SYMBOLS })).result;
  const rounds = await evm.multicall({
    contracts: src.feeds.map((f, i) => ({ address: f.feed, abi: AGG_ABI, functionName: "getRoundData", args: [BigInt(quotes[i].round)] })),
    allowFailure: false,
  });
  console.log(`\n${key} relay ${relayId}\n  "${label}"`);
  src.feeds.forEach((f, i) => {
    const q = quotes[i];
    const [, answer, , updatedAt] = rounds[i];
    const ok = BigInt(q.price) === answer && BigInt(q.source_time) === updatedAt;
    if (!ok) bad++;
    const age = Math.round(Date.now() / 1000 - Number(q.checked_at));
    console.log(
      `  ${ok ? "ok  " : "BAD "}${f.symbol.padEnd(6)}${(Number(q.price) / 1e8).toFixed(2).padStart(9)}  round ${q.round}` +
        `  source ${new Date(Number(q.source_time) * 1000).toISOString().slice(0, 16)}Z  confirmed ${age}s ago` +
        (ok ? "" : `  chain says ${(Number(answer) / 1e8).toFixed(2)} @ ${updatedAt}`),
    );
  });
}

const vault = await client(d, d.contracts.vault);
const n = (await vault.nav_info()).result;
const cfg = (await vault.config()).result;
console.log(`\nvault ${d.contracts.vault}`);
console.log(`  NAV ${(Number(n.nav) / 1e8).toFixed(4)} tUSD   market ${STATE[n.state] ?? n.state}   largest gap ${(n.max_gap_bps / 100).toFixed(2)}% (limit ${(cfg.max_gap_bps / 100).toFixed(2)}%)`);
console.log(`  ${n.tradable ? "orders fill now" : `orders wait: ${n.live ? "the vault is paused" : BLOCKED[n.blocked_by] ?? n.blocked_by}`}`);
console.log(bad ? `\n${bad} price(s) do not match their source round` : "\nevery stored price matches its Chainlink round");
process.exit(bad ? 1 : 0);
