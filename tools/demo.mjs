// The whole user flow against the live testnet deployment, with a brand-new account:
// fund it (Friendbot), buy $1,000 of Circle's testnet USDC on the Stellar DEX with that test XLM,
// buy $100 of the index, wait for the fill at the next confirmed price, then sell it all back.
// Prints a link for every transaction. Needs no key.
//
//   node demo.mjs
//
// It first reads, with no key and no transaction, the MarketClock, the guard's verdict and the
// vault. When an order could not fill now (market closed, sources disagree, a stale price, USDC off
// its peg, buys paused) it stops there: it prints the market state, the next open from MarketClock,
// the guard's reason, and the refusal any app gets from `guard.prices()`. No account is made and
// nothing is sent. Every contract error is printed as a sentence (tools/explain.mjs).
import { Keypair } from "@stellar/stellar-sdk";
import { pathToFileURL } from "node:url";
import { explainCode, explainError, plan, stateText } from "./explain.mjs";
import { SOURCES } from "./feeds.mjs";
import { buyUsdc, client, deployment, explorer, friendbot, send } from "./stellar.mjs";

const D = 10_000_000; // 7 decimals
const usd = (x) => `$${(Number(x) / D).toFixed(2)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => console.log(`\n> ${s}`);
const SYMBOLS = SOURCES.index.feeds.map((f) => f.symbol);

/** The refusal a contract gives a read call: "accepted", or its error as a sentence. */
async function refusal(call) {
  try {
    const err = (await call).simulation?.error;
    return err ? explainError(err) : "accepted";
  } catch (e) {
    return explainError(e);
  }
}

/** The market is closed or the guard refuses: show why with reads only, and send nothing. */
export async function explainClosed(d, nav, lines) {
  const clock = await client(d, d.contracts.clock);
  const guard = await client(d, d.contracts.guard);
  const status = (await clock.status()).result;
  const verdict = (await guard.verdict({ assets: SYMBOLS })).result;
  step(`MarketClock ${d.contracts.clock}: the market is ${stateText(status.state)}`);
  step(`PriceGuard ${d.contracts.guard}: verdict.reason = ${verdict.reason}`);
  console.log(`  ${Number(verdict.reason) === 0 ? "prices pass" : explainCode(verdict.reason)}`);
  console.log(`  guard.prices(), as any lender or app would call it: ${await refusal(guard.prices({ assets: SYMBOLS }))}`);
  step("so an order placed now would wait, and the demo places none");
  // The state and the verdict were printed above; what is left is when it opens (or the pause).
  for (const l of lines.filter((l) => !/^(the US market is|guard verdict)/.test(l))) console.log(`  ${l}`);
  console.log(`\n  No account was made and nothing was sent. Run it again while the market is open.`);
  console.log(`  Meanwhile: practice mode (no wallet) https://mycyi1994-hash.github.io/STELLAR/#demo`);
  console.log(`  and the guard refusing on-chain, step by step: docs/evidence.md`);
  return nav;
}

async function main() {
  const d = deployment();
  const reader = await client(d, d.contracts.vault);
  const nav = (await reader.nav_info()).result;
  const now = Math.floor(Date.now() / 1000);
  step(`index now: $${(Number(nav.nav) / 1e8).toFixed(2)} per sMAG7, market ${stateText(nav.state)}`);
  console.log(`  largest gap between a stock's two agreeing sources: ${(nav.max_gap_bps / 100).toFixed(2)}%`);
  const what = plan(nav, now);
  if (what.action === "explain") return explainClosed(d, nav, what.lines);
  console.log(`  ${what.lines[0]}`);

  const kp = Keypair.random();
  const me = kp.publicKey();
  step(`new account ${me}`);
  await friendbot(me);
  console.log("  funded with 10,000 test XLM (Friendbot)");
  const dollars = await client(d, d.contracts.usd, kp.secret());
  const vault = await client(d, d.contracts.vault, kp.secret());

  step("buy $1,000 of testnet USDC on the Stellar DEX with test XLM");
  console.log(`  ${explorer(await buyUsdc(d, kp, 1000))}`);
  console.log(`  balance ${usd((await dollars.balance({ id: me })).result)} USDC`);

  const myLastFill = async () => (await vault.recent_fills()).result.find((f) => f.user === me); // newest first

  /** Place an order and wait up to `secs` for it to fill; cancel it if it does not. */
  async function trade(place, label, secs = 120) {
    step(label);
    const before = await myLastFill();
    try {
      console.log(`  placed ${explorer(await send(await place()))}`);
    } catch (e) {
      console.log(`  refused: ${explainError(e)}`);
      return false;
    }
    const until = Date.now() + secs * 1000;
    while (Date.now() < until) {
      await sleep(4000);
      // Anyone may settle: once this order's price has arrived, fill it instead of waiting for the relayer.
      if ((await vault.order_ready({ user: me })).result) {
        const s = await vault.settle({ max: 10 });
        if (s.result > 0) await send(s).catch(() => {}); // the relayer may have been first
      }
      if (!(await vault.order({ user: me })).result) {
        const fill = await myLastFill();
        if (!fill || fill.at === before?.at) {
          console.log("\n  refunded instead of filled: a pool limit stopped it (see the Refunded event)");
          return false;
        }
        console.log(`\n  filled at NAV ${(Number(fill.nav) / 1e8).toFixed(4)}: ${usd(fill.usd)} <-> ${(Number(fill.shares) / D).toFixed(4)} sMAG7`);
        return true;
      }
      process.stdout.write(".");
    }
    // The market closed or the guard started refusing while the order waited.
    const why = plan((await vault.nav_info()).result, Math.floor(Date.now() / 1000));
    console.log(`\n  not filled after ${secs}s: ${why.action === "trade" ? "no confirmed price yet (is the relayer running?)" : why.lines.join("; ")}`);
    try {
      console.log(`  cancelled, dollars returned ${explorer(await send(await vault.cancel({ user: me })))}`);
    } catch (e) {
      console.log(`  cancel refused: ${explainError(e)}`);
    }
    return false;
  }

  if (await trade(() => vault.place_buy({ user: me, usd_in: BigInt(100 * D) }), "buy $100 of the index")) {
    const shares = (await vault.balance({ id: me })).result;
    console.log(`  you hold ${(Number(shares) / D).toFixed(4)} sMAG7`);
    await trade(() => vault.place_sell({ user: me, shares }), "sell it all back");
  }
  console.log(`\n  final balance ${usd((await dollars.balance({ id: me })).result)} USDC (fees: 0.30% each way)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
