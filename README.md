# Orbit7: the Magnificent Seven on Stellar

**sMAG7 is one token that follows Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla and Alphabet in equal parts, on Stellar, priced by Chainlink.**

Stellar has no tokenized US stocks yet. DTCC plans to bring Russell 1000 stocks and index ETFs to Stellar in 2027. Orbit7 lets someone holding dollars on Stellar get exposure to the largest US companies **today**, with the rules that tokenized stocks need built in from day one: trade only while the US market is live, never on a frozen price, and never more than the pool can pay.

Built for **Stellar Hacks: Full Orbit** (14–29 Dec 2026). Testnet only.

| | |
| --- | --- |
| Index vault (sMAG7, SEP-41) | [`CC6KAI3RLNZWEVTYMAPHGPY67V2OYO7GVAD6JZOS7TT437NFMU5EWBVM`](https://stellar.expert/explorer/testnet/contract/CC6KAI3RLNZWEVTYMAPHGPY67V2OYO7GVAD6JZOS7TT437NFMU5EWBVM) |
| NAV relay (SEP-40) | [`CDCTH2UQWB4QJ5N5JDFREATCNJEPANEZLOBXDPOF7V5XPOF66EQVAQIL`](https://stellar.expert/explorer/testnet/contract/CDCTH2UQWB4QJ5N5JDFREATCNJEPANEZLOBXDPOF7V5XPOF66EQVAQIL) |
| Test dollar tUSD (SEP-41 + faucet) | [`CA5FN6GLI5RRCS64O4F2RL5UPZKWVP4QFQVJ6JH23EMWYFLQX7SZDOQ4`](https://stellar.expert/explorer/testnet/contract/CA5FN6GLI5RRCS64O4F2RL5UPZKWVP4QFQVJ6JH23EMWYFLQX7SZDOQ4) |
| First relayed prices | [tx `7ebc569e…7b57`](https://stellar.expert/explorer/testnet/tx/7ebc569e19e72148c209d03b9a3435ce2bb588ee9bb0d7a9847a7cc9422b7b57) |
| First buy (100 tUSD → 0.997 sMAG7) | [tx `b4243464…f9c6`](https://stellar.expert/explorer/testnet/tx/b42434649c41b57aa332c5006cb715a938364d031e869409a0662e265951f9c6) |

## Try it in three minutes

1. Install [Freighter](https://freighter.app) and switch it to **Testnet**.
2. Open the app and press **Connect**. If the account is new, press **Fund with Friendbot** for test XLM.
3. Press **Get 1,000 tUSD** (once a day per address).
4. Pick **$100** and press **Buy sMAG7**. Sell the same way.

Trading is open **Sunday 8 pm to Friday 8 pm New York** (Monday 01:00 to Saturday 01:00 UTC in winter), the hours the Chainlink US-equity feeds are live. Outside them the app shows when it reopens.

## How it works

```
Chainlink NAV feeds on Base mainnet (Coinbase AAPL, MSFT, NVDA, AMZN, META, TSLA, GOOGL)
        │  relayer reads latestRoundData(): answer, updatedAt, roundId
        ▼
NavRelay (Soroban)  ── source time must move forward, never in the future, ≤ 20% move per post;
        │                     an unchanged round re-posted each minute refreshes checked_at (heartbeat)
        │  quotes()                     also readable as SEP-40: lastprice(), decimals(), assets()
        ▼
IndexVault (Soroban) ── NAV = Σ units × price, equal weight
        │  buy / sell at NAV − 0.30%, only while the US feeds are live, every price confirmed
        │  by the relayer within 5 min and set after the feeds last reopened
        │  LPs fund the pool and take the other side; claims capped at 80% of LP equity
        ▼
sMAG7 (SEP-41 token in your wallet)
```

**Synthetic, and honest about it.** sMAG7 tracks the basket's price; the vault does not hold shares. A buyer's dollars go to a pool funded by liquidity providers (LPs). When the index rises, LPs owe holders more; when it falls, LPs keep the difference; LPs collect every fee. The contract enforces the limits that keep that promise payable:

| Rule | Where |
| --- | --- |
| Trades and LP moves only while the US feeds are live (FeedHours: Sunday 20:00 to Friday 20:00 New York, NYSE holidays and early closes computed from the exchange rules and checked day by day for 2026–2035 against exchange_calendars, US daylight-saving rule; closed outside those years) | `contracts/session`, `IndexVault::live_prices` |
| Every price confirmed as the newest Chainlink round within 5 minutes (relayer heartbeat), **and** set (by its Chainlink `updatedAt`) after the feeds last reopened, so a price frozen over a weekend or holiday is never used | `IndexVault::live_prices`, `session::status` |
| A relayed price cannot go back in time, be dated in the future, or move more than 20% in one post | `NavRelay::post` |
| At most 1,000 per trade | `IndexVault::buy` / `sell` |
| Holder claims ≤ 80% of LP equity after any buy or LP withdrawal | `IndexVault::check_cap` |
| If the pool is ever short, buys and LP deposits stop and every seller gets a pro-rata share | `IndexVault::sell`, `Error::Insolvent` |
| Admin can pause buys and LP deposits only; sells and withdrawals cannot be paused | `IndexVault::set_paused` |
| Anyone can rebalance to equal weight every 30 days without changing NAV | `IndexVault::rebalance` |

Why the weekend gate matters: tokenized-stock feeds freeze from Friday's close to Sunday evening, then reprice. Anyone allowed to trade against the frozen Friday price on Sunday afternoon, knowing the weekend's news, is trading against the pool with a free option. Orbit7 closes that door in the contract, not in the UI.

## Repository

```
contracts/session    NYSE trading days and US feed hours from the exchange rules (no_std, pure, 7 tests incl. 10-year check)
contracts/oracle     NavRelay: relayed Chainlink prices with source times, SEP-40 reads (4 tests)
contracts/sep41      shared SEP-41 token logic
contracts/test-usd   tUSD test dollar with a once-a-day faucet (1 test)
contracts/index      IndexVault: sMAG7 token, pricing, pool, caps, rebalance (8 tests)
relayer/             Node relayer: Base mainnet Chainlink → Stellar NavRelay; history.mjs replays feed history
web/                 Vite + React app with Freighter
```

```bash
cargo test                          # all contract tests
stellar contract build              # wasm (stellar-cli 30.0.1)
cd relayer && npm i && npm run dry  # read the seven live Chainlink prices, post nothing
cd web && npm i && npm run dev      # app against the testnet deployment in web/src/deploy.json
```

Running the relayer needs `RELAYER_SECRET` (the relayer key, never committed) and `RELAY_CONTRACT_ID`.

## Limits, stated plainly

- **Testnet only.** tUSD has no value. On mainnet the vault would take Circle USDC through its Stellar Asset Contract.
- **One relayer.** The relay checks what it can (time order, size of moves), but a live relayer is still a single operator. Multiple signers or a native Stellar Chainlink feed for these equities would replace it.
- **Why not "price younger than 1 hour"?** Chainlink's tokenized-stock feeds update on deviation, so a valid price can be hours old. `cd relayer && npm run history` reads every round of the seven feeds on Base mainnet for two ordinary weeks (30 Nov – 11 Dec 2026, 1,587 rounds) and replays them minute by minute: a 1-hour age limit would allow trading in only **8.3%** of live feed hours (2 h: 18.6%, 4 h: 40.2%), while Orbit7's rule (every price set in the current session, confirmed by a live relayer) allows **100%**. After each Sunday-evening reopen, all seven feeds had a new round within 45 and 94 seconds. Output: `relayer/data/feed-history.json`.
- **Latency.** The relayer posts every minute and Chainlink updates on deviation; the fee and per-trade cap are what stand between a fast trader and the pool. A production version would add a short delay between quote and fill.
- **LP risk is real.** LPs lose when the index rises; the cap bounds how much, it does not remove it.
- **Not an offer.** Nothing here is an offer of securities or investment advice. Not affiliated with Apple, Microsoft, NVIDIA, Amazon, Meta, Tesla, Alphabet, Coinbase, Chainlink, DTCC or the Stellar Development Foundation.

## Built during the hackathon

Everything in this repository was written during Stellar Hacks: Full Orbit, from 14 Dec 2026. Sources for the facts it relies on: NYSE holidays and early closes from [nyse.com/markets/hours-calendars](https://www.nyse.com/markets/hours-calendars), the 24/5 US-equity schedule from [Chainlink's market-hours page](https://docs.chain.link/data-streams/market-hours), the feed addresses from Coinbase's public [`/v1/tokenized-stocks/nav-feeds`](https://api.coinbase.com/v1/tokenized-stocks/nav-feeds) (each checked on chain by its `description()`), and the feed history read live by `relayer/history.mjs`.

MIT licensed.
