# A basket of one's own

sMAG7, sCLOUD3 and sAI4 are ours: a vault each, equal weights. `contracts/basket` (MyBasket) is for the mix an account chooses itself: which stocks and coins, and what share of every dollar goes to each. Any of the thirty-seven single stocks and the [twelve coins](products.md#coins-and-baskets-that-mix-them-with-stocks) can go in, together or apart. Baskets are not ingredients.

> **Testnet only and unaudited.** The tokens follow prices. They are not shares and are not backed by shares.

## What it is

- **A list, not a vault.** The contract keeps one mix per account: a name and two to twelve stocks with shares that add up to 100%. There is no token of the mix.
- **A buy is one order on each stock's vault.** `buy(owner, usd)` divides the dollars by the shares and calls each single-stock vault's own `place_buy` for the account. The owner signs once: the one authorization names the buy and the orders inside it. Each order then waits for the guard's next confirmed price and is filled like any order on that vault.
- **All or nothing.** If one vault refuses its order (one is already open there, the part is under its $1 minimum or over its limit, it is paused), the buy fails with that vault's own error and no order is placed anywhere.
- **A sale names its amounts.** `sell(owner, amounts)` puts up that many tokens of each of the mix's stocks, one amount a stock, zero to leave one out. The owner signs each vault's order with its amount, so what is sold is what was signed, whatever reached the account in between. A vault that refuses is left out and answered as zero; the sale fails only if nothing could be sold.
- **What the account holds is the stocks' own tokens** (sAAPL, sNVDA, ...). They are the same tokens as bought one by one, so they can be posted on the products' Blend pool like any other.
- **No liquidity to supply.** With no token of the mix there is no pool of it and no price of it that could be wrong.
- **Nothing is held by the contract,** and it has no admin. The vaults a mix may name are fixed at deployment.

`cancel(owner)` takes back the account's open orders on every vault of the deployment where the vault lets go of them (also on a stock the mix has dropped since, and one placed on such a vault directly), `rename` and `set` change the mix, `clear` forgets it. Errors are numbered from 201, so a vault's error (1 to 90) or its token's (101 to 104) passing through is told apart.

## In the app

- **One screen makes it** (`#market/PICK`, `web/src/builder.tsx`): everything a basket can hold on the left, and on the right what is in it. Each pick stands in a line and flows through a pipe into one glass, where its layer is as deep as its share (`web/src/tank.tsx`, painted by `web/src/tankDraw.ts`). A share is changed on the drawing: drag the layer, press its minus or plus, or type over the figure. A layer too thin to be read is drawn a little deeper than its share (`web/src/tankModel.ts`); its figure is exact. The page itself does not scroll, on a desktop or a phone, with twelve in the glass.
- **The search takes what one types** (`web/src/find.ts`): a ticker, a name, its name in Korean, half a word, the first consonants of a Korean name, a word typed in the other keyboard layout, and a misspelt one, in that order. The arrows walk the list and Enter picks. It is tested on every token offered and timed on a thousand (`web/tests/find.test.mjs`).
- **It is still for whoever asks for less motion**: the system's setting, or Pause at the foot of the other pages, puts every layer where it belongs at once.
- **The shares always add up to 100%** (`web/src/mix.ts`): changing one takes from the others in proportion and never empties one. A new basket is saved and bought in two signatures.
- **It starts from anywhere.** "Customize" on any basket brings that basket's stocks and coins, a stock's or a coin's page puts that one in, and an empty builder offers six ready-made ones.
- **What is being made is this device's** (`web/src/draft.ts`): it is still there after a reload and after signing in.
- **The page of one's own basket** shows how today's mix did over the range, as a change in percent (there is no price of a mix; with a demo stock in it, all of it is drawn from Binance's candles), what is in it and by how much, what the account holds of each stock against its share, and a ticket. The ticket draws the buy as it divides, with the dollars for each stock as the contract places them.
- **While the orders wait** the ticket shows which stocks are still open; it offers to cancel them together. Coins and the demo's stocks fill at any hour, the seven while the US market's 24/5 session runs, so a mix of both may fill in two parts.
- **A sale** is a share of what is held of each stock (a quarter, a half, all), which the app turns into the amounts the owner signs.
- **Rename** is the pencil beside the name. The mix can be edited or deleted from the same page.

## Reviewed

An independent review of this contract and AutoBuy ([auto.md](auto.md)) on 24 Dec 2026 found two faults here, fixed in [`a90c371`](https://github.com/mycyi1994-hash/STELLAR/commit/a90c371858b51652a8cbee871312b0a10218de8f):

| Found | Now |
| --- | --- |
| A sale worked its amounts out from the account's balances, while the owner signs each vault's order with its amount. One unit reaching the account before the transaction applied made that vault's order fail its signature, and the sale answered without it | A sale names its amounts |
| `cancel` went over the mix's vaults, so an order on a stock dropped from the mix since stayed | Every vault of the deployment |

Left as it is: a mix whose smallest share could never reach a vault's $1 within its $1,000 can be saved. Its buy then fails with that vault's own error and places nothing, and the app's editor works in whole percents, where it cannot happen.

## On testnet

Built from [`220ad86`](https://github.com/mycyi1994-hash/STELLAR/commit/220ad86de7fd86e8b72f5329d31bae5bb6fe1281): MyBasket [`CC24…QMSZ`](https://stellar.expert/explorer/testnet/contract/CC24NPF45KMTSL4MODEV4FPMDTRYPR4PSM6YWXGNGEDFTMYTPPSJQMSZ), over the thirty-seven single stocks' vaults and the twelve coins' of [products.md](products.md). `npm run verify` compares it with the binary that commit builds.

### Twelve in one transaction

Twelve stocks is the most a mix takes, because each is an order in the same transaction. Measured on the deployment before it, the same code over the thirty-seven stocks, by [`GDXZ…A743`](https://stellar.expert/explorer/testnet/account/GDXZUKHDVH6AYM5LDZDOGZ23ND2XDT6EWIXPGAFYK5ERNPSELHAPA743) (`node tools/basket.mjs --wide`). A transaction on testnet may use 400,000,000 instructions, touch 400 entries and write 200.

| | Instructions | Entries read | Entries written | Transaction |
| --- | --- | --- | --- | --- |
| Buy $60, twelve orders | 21,464,059 | 5 | 37 | [`53ecb1e2…`](https://stellar.expert/explorer/testnet/tx/53ecb1e2b0074d1b2ab0276ef7571fe96d6651cdc90af36a1a8d1b47b09b0296) |
| Ask all thirty-seven vaults to cancel | 62,131,879 | 80 | 0 | [`2aeab0db…`](https://stellar.expert/explorer/testnet/tx/2aeab0db47359000f3cfda6d8b824950c837fc65494e63b719b824c800abe678) |
| Sell all, twelve orders | 35,688,600 | 7 | 48 | [`df89e378…`](https://stellar.expert/explorer/testnet/tx/df89e3780e35e888701a97575b853c4b9c440d77c5adfaa854dadca76111e2cd) |

These are the demo's stocks, whose price is one entry. The guard's cost more to sell, as the table of all seven below shows; twelve with all seven among them add up to about 80 million instructions.

### Two stocks and Bitcoin

A run of ours on the present deployment (`node tools/basket.mjs --demo`, 28 December 2026, 15:01 UTC), by [`GB4V…IY76`](https://stellar.expert/explorer/testnet/account/GB4VTLQWML4WFHFI42CC6DCHPIVJKFPKT333YUOROVJUZWFFBMPZIY76), a new account made for it. The stocks were priced by the 24/5 guard and Bitcoin by the guard over Stellar's own oracles, in one order:

| Step | What happened | Transaction |
| --- | --- | --- |
| Set | "Chips and Bitcoin": sNVDA 40%, sMSFT 35%, sBTC 25% | [`96188321…`](https://stellar.expert/explorer/testnet/tx/96188321e222d0f79b93af94223e92bc011b0d70d362fe825ce01d8a45db24da) |
| Buy $50.00 | one signature, three orders: sNVDA $20.00, sMSFT $17.50, sBTC $12.50 | [`b171f157…`](https://stellar.expert/explorer/testnet/tx/b171f1570be67ac8e3b28e23784885f2c7dd47d4ddc7aab7d52e97a55c7e354e) |
| Filled | by the relayers after 64 s: 0.1429 sNVDA, 0.0376 sMSFT, 0.0003 sBTC | |
| Rename | to "My three" | [`7afdc02e…`](https://stellar.expert/explorer/testnet/tx/7afdc02eb08a125a8a47e2c6ea9a070848c9490b0f6f28fbd1b178589171d477) |
| Sell half | one signature that names each amount: 0.0715 sNVDA, 0.0188 sMSFT, 0.0001 sBTC | [`2a46d84a…`](https://stellar.expert/explorer/testnet/tx/2a46d84a1192331b7cf2388212c2cdb7d62b0b643bb2dcc460cd64f3c86adc89) |
| Filled | after 69 s | |

### All seven in one transaction

Measured on the first deployment, by [`GCYH…AEQC`](https://stellar.expert/explorer/testnet/account/GCYHX7EZH5XL4RS3SGYDQ3IRL7XRE2DBB5CMIXBKK3SWSCLHFOKOAEQC):

| | Instructions | Entries read | Entries written | Transaction |
| --- | --- | --- | --- | --- |
| Buy $70, seven orders | 10,816,158 | 5 | 22 | [`c40b373d…`](https://stellar.expert/explorer/testnet/tx/c40b373d98b49d0c112d324451e2ee5446ef522c9f6bbf32089b8918c3e9c0d6) |
| Sell all, seven orders | 61,914,749 | 36 | 28 | [`93f52fb3…`](https://stellar.expert/explorer/testnet/tx/93f52fb39353a13d5259296f0f52ef97cbf2d24b5737fd5f98af82fc28bdbe6d) |

A sale costs more because each vault prices the tokens at the guard before it takes the order. The buy is the same code today; that sale also read each balance, which a sale no longer does.

### Earlier deployments

- [`CDNS…PWLJ`](https://stellar.expert/explorer/testnet/contract/CDNS6CSV6MV5AABT5FVUNCWO5VRKAH6XZKZSG6FUTSWY464JZCI7PWLJ), from [`da3b85a`](https://github.com/mycyi1994-hash/STELLAR/commit/da3b85a2268646e47e5b9bfe35df618ac860f855), listed the thirty-seven stocks, before there were coins. The app offers a mix saved on it as it was, to be saved again with one signature.
- [`CATI…42LU`](https://stellar.expert/explorer/testnet/contract/CATI4HSQSNURY7YJ4V3XDVDMGP42KIAMHVSFJYKMYVKFSDECPXWB42LU), from [`a90c371`](https://github.com/mycyi1994-hash/STELLAR/commit/a90c371858b51652a8cbee871312b0a10218de8f), was replaced on 28 December: it listed the seven stocks only. The app offers a mix saved on it as it was, to be saved again with one signature.
- [`CBJS…HLD6`](https://stellar.expert/explorer/testnet/contract/CBJSKXX3L4EN7BJZPDV3LOBP3NQPRGIYLLH3ZWWVZGRAOQKULA75HLD6), from [`3981c64`](https://github.com/mycyi1994-hash/STELLAR/commit/3981c648c7974a54f191b99cd68be6a94ab55bfc), was replaced after the review above. It holds nothing; the mixes saved on it are not carried over.
- [`CBQ7…AMJP`](https://stellar.expert/explorer/testnet/contract/CBQ77X3Z45LV6NI5446KBEZEAYGBEVEA6IWM34UKF3DFNXR6EYXSAMJP), from [`69512d2`](https://github.com/mycyi1994-hash/STELLAR/commit/69512d2cd4190764f4c600791602f1857ea78c8c), was replaced the day it was made: its errors were numbered from 101, where the share token's own errors are.
