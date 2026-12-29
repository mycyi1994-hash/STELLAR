// The whole user flow against the live testnet deployment, with a brand-new account:
// fund it (Friendbot), buy $1,000 of Circle's testnet USDC on the Stellar DEX with that test XLM,
// buy $100 of the index, wait for the fill at the next confirmed price, then sell it all back.
// Prints a link for every transaction. Needs no key.
//
//   node demo.mjs             the real thing on testnet: makes an account and trades
//   node demo.mjs --dry-run   reads and simulates only: no account, no transaction
//
// --dry-run prints the market state, the guard's verdict and the sources behind each price, what
// any app gets from the guard right now (the prices, or the refusal), and what $100 would buy.
//
// Without it, the demo first reads, with no key and no transaction, the MarketClock, the guard's verdict and the
// vault. When a stock order could not fill now (market closed, sources disagree, a stale price, USDC off
// its peg, buys paused) it prints the market state, the next open from MarketClock, the guard's reason, and
// the refusal any app gets from `guard.checked_prices()`. Then it buys and sells Bitcoin instead, which fills
// at any hour: its vault asks the guard over Stellar's own oracles. Only if that one cannot fill either is no
// account made and nothing sent. Every contract error is printed as a sentence (tools/explain.mjs).
//
//   node demo.mjs --coin      the Bitcoin trade, whatever the hour
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { pathToFileURL } from "node:url";
import { explainCode, explainError, nyTime, plan, stateText, until as untilText } from "./explain.mjs";
import { SOURCES } from "./feeds.mjs";
import { shortOf, whyShort } from "./short.mjs";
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

/** The market is closed or the guard refuses: show why, with reads only. */
async function explainClosed(d, lines) {
  const clock = await client(d, d.contracts.clock);
  const guard = await client(d, d.contracts.guard);
  const status = (await clock.status()).result;
  const [verdict, picks] = (await guard.verdict_and_sources({ assets: SYMBOLS })).result;
  step(`MarketClock ${d.contracts.clock}: the market is ${stateText(status.state)}`);
  step(`PriceGuard ${d.contracts.guard}: verdict.reason = ${verdict.reason}`);
  console.log(`  ${Number(verdict.reason) === 0 ? "prices pass" : explainCode(verdict.reason)}`);
  if (Number(verdict.reason) === 5) for (const line of await whyShort(d, SYMBOLS, picks)) console.log(`  ${line}`);
  console.log(`  guard.checked_prices(), as any lender or app would call it: ${await refusal(guard.checked_prices({ assets: SYMBOLS }))}`);
  step("so a stock order placed now would wait, and the demo places none");
  // The state and the verdict were printed above; what is left is when it opens (or the pause).
  for (const l of lines.filter((l) => !/^(the US market is|guard verdict)/.test(l))) console.log(`  ${l}`);
}

const SOURCE_NAME = ["Coinbase", "Binance", "Arbitrum", "none"];

/** Everything the demo can show without sending: reads and simulations, with no account. */
export async function dryRun(d) {
  console.log("Dry run: reads and simulations only. No account is made and nothing is sent.");
  const [clock, guard, vault] = await Promise.all([d.contracts.clock, d.contracts.guard, d.contracts.vault].map((id) => client(d, id)));
  const now = Math.floor(Date.now() / 1000);
  const status = (await clock.status()).result;
  step(`MarketClock ${d.contracts.clock}: the market is ${stateText(status.state)}`);
  const next = Number(status.state) === 0 ? ["this session closes", status.closes_at] : ["next open", status.next_open];
  if (Number(next[1]) > 0) console.log(`  ${next[0]}: ${nyTime(next[1])} (${untilText(next[1], now)})`);

  const [verdict, picks] = (await guard.verdict_and_sources({ assets: SYMBOLS })).result;
  const reason = Number(verdict.reason);
  step(`PriceGuard ${d.contracts.guard}: ${reason === 0 ? "prices pass" : `refuses, #${reason}: ${explainCode(reason)}`}`);
  const short = shortOf(SYMBOLS, picks);
  SYMBOLS.forEach((s, i) => {
    const p = picks[i];
    const gap = short.includes(s) ? ", no second source now" : Number(p.check) < 3 ? `, ${(Number(verdict.gaps[i]) / 100).toFixed(2)}% from ${SOURCE_NAME[p.check]}` : "";
    console.log(`  ${s.padEnd(5)} $${(Number(verdict.prices[i]) / 1e8).toFixed(2).padStart(8)}  ${SOURCE_NAME[p.price]}${gap}`);
  });
  if (reason === 5) for (const line of await whyShort(d, SYMBOLS, picks)) console.log(`  ${line}`);

  step("what any lender or app gets from guard.checked_prices() right now");
  const answer = await refusal(guard.checked_prices({ assets: SYMBOLS }));
  console.log(answer === "accepted" ? "  the seven prices above" : `  refused: ${answer}`);

  const nav = (await vault.nav_info()).result;
  step(`sMAG7 vault ${d.contracts.vault}: $${(Number(nav.nav) / 1e8).toFixed(2)} per sMAG7`);
  const shares = (await vault.quote_buy({ usd_in: BigInt(100 * D) })).result;
  console.log(`  $100 would buy ${(Number(shares) / D).toFixed(4)} sMAG7 at these prices, after the fee (simulated)`);
  for (const l of plan(nav, now).lines) console.log(`  ${nav.tradable ? l : `an order now would wait: ${l}`}`);
  console.log("\n  Nothing was sent. `npm run demo` without --dry-run makes a testnet account and trades.");
}

/** What the vault at `id` says now, and whether an order there would fill. */
async function look(d, id, name) {
  const nav = (await (await client(d, id)).nav_info()).result;
  step(`${name} now: $${(Number(nav.nav) / 1e8).toFixed(2)}, market ${stateText(nav.state)}`);
  console.log(`  largest gap between two agreeing sources: ${(nav.max_gap_bps / 100).toFixed(2)}%`);
  return plan(nav, Math.floor(Date.now() / 1000));
}

async function main() {
  const d = deployment();
  if (process.argv.includes("--dry-run")) return dryRun(d);
  let [id, name] = [d.contracts.vault, "sMAG7"];
  let what = process.argv.includes("--coin") ? null : await look(d, id, name);
  if (what?.action !== "trade") {
    if (what) await explainClosed(d, what.lines);
    const coins = JSON.parse(readFileSync(new URL("../deployments/coins-testnet.json", import.meta.url), "utf8"));
    [id, name] = [coins.tokens.find((t) => t.symbol === "sBTC").vault, "sBTC"];
    what = await look(d, id, name);
    if (what.action !== "trade") {
      for (const l of what.lines) console.log(`  ${l}`);
      console.log("\n  No account was made and nothing was sent. The guard refusing on-chain, step by step: docs/evidence.md");
      return;
    }
  }
  console.log(`  ${what.lines[0]}`);
  console.log(
    "\nThis sends transactions on Stellar testnet: it makes a new account, buys $1,000 of test USDC, buys\n" +
      `$100 of ${name} on the live testnet vault and sells it back. No real money.\n` +
      "To only read, stop it (Ctrl+C) and run: npm run demo -- --dry-run. Starting in 5 seconds.",
  );
  await sleep(5000);

  const kp = Keypair.random();
  const me = kp.publicKey();
  step(`new account ${me}`);
  await friendbot(me);
  console.log("  funded with 10,000 test XLM (Friendbot)");
  const dollars = await client(d, d.contracts.usd, kp.secret());
  const vault = await client(d, id, kp.secret());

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
        console.log(`\n  filled at NAV ${(Number(fill.nav) / 1e8).toFixed(4)}: ${usd(fill.usd)} <-> ${(Number(fill.shares) / D).toFixed(6)} ${name}`);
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

  if (await trade(() => vault.place_buy({ user: me, usd_in: BigInt(100 * D) }), `buy $100 of ${name}`)) {
    const shares = (await vault.balance({ id: me })).result;
    console.log(`  you hold ${(Number(shares) / D).toFixed(6)} ${name}`);
    await trade(() => vault.place_sell({ user: me, shares }), "sell it all back");
  }
  console.log(`\n  final balance ${usd((await dollars.balance({ id: me })).result)} USDC (fees: 0.30% each way)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
