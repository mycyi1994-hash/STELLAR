# sMAG7, the demo index

One token that follows an equal-weight basket of AAPL, MSFT, NVDA, AMZN, META, TSLA and GOOGL. It shows a contract acting on PriceGuard's answer, with test money. It is not a product: a synthetic stock exposure needs a licence in most countries.

**It is not shares.** The vault holds only dollars. Liquidity providers (LPs) take the other side of every trade: they pay when the index rises, keep the difference when it falls, and earn the 0.30% fee on each buy and sell.

## How an order fills

1. You place an order for $1 to $1,000. The vault holds your dollars or sMAG7.
2. It fills at the first price that PriceGuard passes and that was confirmed at least 20 seconds after you ordered. Anyone may call `settle`.
3. If the guard refuses, the order waits, and `settle` records the reason. Then you can cancel.

| Rule | Why |
| --- | --- |
| The price comes after the order | Otherwise somebody watching Base could buy just before a rise arrives |
| No cancelling while the guard passes | An order is about to fill. A free look at those seconds would be worth money |
| A buy is refunded if holders' claims would pass 80% of LP equity | LP dollars are the first to be lost, so holders need them there |
| If the pool is ever short, sellers are paid pro rata | Nobody gains by selling first |
| An LP move pays the 0.30% fee on the exposure it shifts | Without it an LP could step out just before a known price change and back in after |
| A split counts only when the price itself jumps by the ratio | The price decides, not the admin. Coinbase's feed does not jump in a split, so today a split stops the index instead ([what to do](freeze.md#a-stock-split)) |

## What the numbers say

Measured on every signed round and every Binance minute from 30 Nov to 12 Dec 2026 (`npm run economics`, [`economics.json`](../tools/data/economics.json)):

- The index at Coinbase's signed prices was 0.10% from Binance's in the median minute, and further away than the 0.30% fee in 2 minutes of 100. A trader who waited for those kept about 0.04% one way.
- With free LP moves, an LP choosing the best moments in hindsight would have taken 31.8% of its stake from the others in those 12 days. With the fee, 1.9%.
- **LPs are short the index.** If it rises 10% a year, a holder who stays longer than about 22 days costs an unhedged LP more than the 0.60% that holder pays. Nobody should provide liquidity here for yield. A real version needs LPs who hold the shares.

## In the app

- **Account.** A passkey (Face ID, Touch ID, Windows Hello) through Stellar's [Smart Account Kit](https://github.com/stellar/smart-account-kit): no seed phrase, no XLM. Or your own wallet, through [Stellar Wallets Kit](https://stellarwalletskit.dev/). A throwaway account in the browser pays the testnet fees and buys test USDC. It cannot move your money.
- **Buy, sell, borrow.** Trades from $1; one tap borrows Blend's test USDC against your sMAG7.
- **Portfolio.** What you hold, your profit from your own fills, and every action with its transaction, read from the contracts' events. Testnet keeps about seven days of them.
- **Practice.** The same flow without a wallet or a network, at `#demo`.

## The contract

[`contracts/index`](../contracts/index/src/lib.rs); the token is SEP-41.

| Function | Who |
| --- | --- |
| `place_buy`, `place_sell`, `cancel` | the holder |
| `settle(max)`, `rebalance()` (equal weights, at most every 30 days) | anyone |
| `lp_deposit`, `lp_withdraw` | LPs, while prices are live |
| `schedule_split`, `end_split`, `set_paused` | the admin. A pause stops new buys and LP deposits only. A day after an unclear split anyone may end it |
| `nav_info`, `components`, `pool`, `order`, `queue`, `quote_buy`, `quote_sell` … | anyone, reads |
