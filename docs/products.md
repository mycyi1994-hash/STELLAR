# More than sMAG7: baskets and single stocks

sMAG7 is one vault. Each product here is another one: the same contract (`contracts/index`) over the same price guard, with other stocks and its own token.

> **Testnet only and unaudited.** These tokens follow prices. They are not shares and are not backed by shares.

## What a product is

- **A vault of its own.** Its configuration names the stocks, the token's name and its symbol. Orders are queued and filled at the guard's next confirmed price, 0.30% each way, as for sMAG7.
- **A pool of its own.** The other side of every order is that vault's USDC pool, with its own limit: holders' claims may not pass 80% of it. A product's pool does not stand behind another product.
- **A basket is equal-weight**, like the index, and starts at $100.
- **A single stock is a basket of one.** Its token starts at that stock's price, so one token is worth about one share. It is still a claim on the vault's pool at the guard's price, not a share.
- **A price for a lender.** Each vault has a NavFeed: what the vault pays for one token now, and nothing while the guard refuses the prices.

## One feed address for a lending pool

A lending pool has one oracle. `contracts/router` (FeedRouter) is that address: each token is listed with the feed that prices it and is asked of it unchanged. A feed that fails, a price that is not positive, a feed that changed its scale and a token that is not listed are all no price. It has no admin.

The router writes nothing when it is asked, so it does not extend its own time to live: like every contract here it is kept from being archived by the weekly job (`tools/ttl.mjs`), which anyone can run.

The router on testnet lists the nine products, sMAG7 (by the feed its Blend pool reads) and the two testnet dollars: [`CBPQ…NDTT`](https://stellar.expert/explorer/testnet/contract/CBPQH3O7M3G3Y4XZ5BDRJUDRFDTJ2CFUJULMJ3SMITDYZ2FSAIKBNDTT).

Its list is fixed when it is made. sBIG4, sSHOP3 and sADS3 were offered later, on 28 December: each has its vault, its feed, its pool and its AutoBuy, and none of them is lent against until a router and a lending pool are made that name them.

## Borrowing against them

A Blend v2 pool, deployed through Blend's own factory and backstop, lends Blend's testnet USDC against the nine tokens: [`CBXT…RLDG`](https://stellar.expert/explorer/testnet/contract/CBXTVWVZ7HYZDY7AQANWIIGFGGEBHPE5MRB33QZ3VPHYXXC5IMMARLDG). Its oracle is the router, so each token is priced by its own vault's NavFeed, and there is no loan against a token while the guard refuses its prices. Each token counts at 50% of its value.

One run by `node tools/blend.mjs --products --demo`, with an account the script made ([`GCGL…ORG5`](https://stellar.expert/explorer/testnet/account/GCGLHHJSSX2Q6V2HFAU3NHDJA4ERISHZA4JTRY4BA7MYKFGX4VAXORG5), 2026-12-23 15:12 UTC):

| Step | |
| --- | --- |
| Order $200 of sAAPL from its vault | [link](https://stellar.expert/explorer/testnet/tx/13765f750afe280c3ebd685edff1f6b6066a22f7a37e7c41b4beecf2eb563180) |
| Post 0.58 sAAPL ($198.8 at the router's $341.28) and borrow 79.52 USDC | [link](https://stellar.expert/explorer/testnet/tx/6df8fe75ec12a7bf2048eefcf98b0ce6346a70a9484b7f95d0cf2f81b5393a7b) |
| Repay 39.76 USDC | [link](https://stellar.expert/explorer/testnet/tx/0d9c4664498b5df614e0978449ffc882ae360f17f727c58c85d6d03c838b7861) |
| Ask for another 20% of the value: Blend refuses (`1205`, health factor) | — |

The pool's USDC and its backstop are ours, from Blend's testnet faucet.

## In the app

- **Trade.** The baskets are one line at the top of the tab: one's own first, then the Magnificent 7 and ours, and all 73 tokens behind the last button. A basket's page lists the stocks inside it. A stock's page (`#market/AAPL`) and a basket's (`#market/CLOUD3`) carry the same ticket as sMAG7's, for that product's own token and vault: the order, its wait for the next confirmed price, the fill, the cancel. Each has a pool as well, which fills an order at once.
- **A basket's chart** is today's basket at each time's recorded prices of its stocks (`web/src/basket.ts`).
- **All tokens** (`#market/ALL`) are cards with each one's week behind it, or a map: a cell for each stock and coin, larger the more it moved this week (`web/src/heatModel.ts`).
- **What is inside.** The index's page and a basket's show the basket as one bar, a piece per stock, and beside each stock its share of the basket to a hundredth of a percent, as the vault reports it now (`components()`'s `weight_bps`): equal at each rebalance, drifting with prices in between.
- **How a buy divides.** The ticket draws the order as pipes to the stocks, each as thick as its share, into a small glass a stock, with the dollars that follow it under its mark: the amount after the fee, in whole cents that add up to it. The token is synthetic: nothing is bought stock by stock, the dollars are what follows each stock's price.
- **The companies' marks** on the rows are from the Simple Icons set (CC0). They are their owners' trademarks and only name the stock a row is about; Orbit7 has no tie to any of the companies. The typeface is Manrope (SIL Open Font License 1.1), the icons are Lucide's (ISC).
- **Portfolio.** Drawn before it is listed. Beside the account's value is the line of what it was worth over the last days, worked out backwards from what it holds now: each thing its record says it did is undone in turn, and what it then held is priced by the recorded prices (`web/src/worthLine.ts`, [tested](../web/tests/worthLine.test.mjs)). Under it is one glass (`web/src/pfGlass.tsx`), a layer for each position, as deep as its dollars, fed by a pipe from its mark. Up to seven positions stand on their own; with more they are gathered by kind (cash, baskets, stocks, coins, earning), and a kind opens into its positions when pressed (`web/src/positions.ts`). A basket, one's own ([basket.md](basket.md)) among them, opens once more into what it follows, with the dollars that follow each. There are never more than eight layers: the largest seven, and the rest as one that opens. A single stock, a coin, a loan to the pool or liquidity leads to its own page. The figure at a layer's end is how it moved this week. A loan is said once, in the card that repays it: what is owed, every token posted at Blend's price for it, and how much of the limit is used as a half ring beside the limit and the rate; with no price (a closed market) the ring stands empty and the limit is a dash, not a zero. The return shown on sMAG7, beside its name when it is open, counts sMAG7's own trades only. The activity opens on its newest lines.
- **Earn.** The tab opens on the lending pool, one card with both of its sides, and every liquidity pool under it, the largest first ([pool.md](pool.md)). **Lend** has the pool's figures, the rate a lender earns against how much of the pool is borrowed (the reserve's own curve, with where it stands now), and what borrowers have posted behind the loans, token by token. **Borrow** (`#pool/borrow`) takes any of our tokens one holds, up to five at once, and lends USDC against them: how much of the limit is used, and how far the tokens can fall before the loan can be sold off, are said for the amount typed, before anything is signed. The pool behind each vault is not offered there: whoever provides it takes the other side of that token's orders, so a deposit earns the 0.30% fee, loses when the token rises and gains when it falls, the opposite of what someone who came to buy the token wants. Anyone can still provide it at the contract (`lp_deposit`). A deposit already made is a layer of the Portfolio's glass, which opens its page to take it out (`#pool/vault/CLOUD3`).
- **Borrow.** A product's page shows a loan card once the account holds its token: post it and borrow, repay and take it back. With a loan on, the card is one line with what is owed, and opens when pressed. The loan comes from the pool that lends the app's own dollar ([blend.md](blend.md#lending-the-apps-own-dollar)), so it arrives as cash.
- **Borrow and lend** are one page (`#pool/borrow`, `#pool/lend`) because they are one pool: what borrowers pay is what lenders earn. A switch in its head turns it from one side to the other under the pool's own figures.
- **Activity.** Orders and fills on these vaults are lines of the account's activity, named by their tokens.

## The testnet demo's tokens

Forty more tokens, thirty stocks (sAMD to sQQQ) and ten baskets (sTECH10, sAI8, sCHIPS5 and others), show what a full shelf would be like. **They are a demo.** The guard cannot price them: it needs Chainlink's signatures and a second source for each stock, and on Stellar only the seven have both.

- **The price is our word.** `contracts/demo` (DemoPrices, [`CBU5…6MAJ`](https://stellar.expert/explorer/testnet/contract/CBU5Y22727PWEAKLHHNZN7KXY5ZUMCOYWTNR6RDOGSBS7P7X3RDD6MAJ)) keeps the last price each stock's token traded at on Binance, as one of two keys of ours copies it. There is no signature and no second source. It gives no price that nobody has confirmed for 15 minutes. Anyone can compare one with `GET /api/v3/ticker/24hr?symbol=<SYM>BUSDT` on data-api.binance.vision.
- **The rest is real testnet.** Each token is the same vault as the others, with its own queue, fee and limits, and $1,500 of testnet USDC of ours in its pool. An order fills at the next price posted at least 20 seconds after it. The market the price is copied from never closes, so these fill on weekends too.
- **Kept apart.** Nothing lends against them, they have no swap pool, no AutoBuy and no NavFeed, and no contract of the guard's reads DemoPrices.
- **Said where it matters.** A demo token has "Demo" beside its name in the list of all tokens and in a basket you make, and on its page "Demo · Binance price, unchecked".
- **In the app.** Trade → All 73 (`#market/ALL`) has every token by kind, with a search over names, tickers and what a basket holds. A demo page's chart is Binance's own candles, read by the browser.

`node tools/demo-stocks.mjs` reads them all, `--deploy` made them, and the relayer that copies Binance for the guard (`tools/relay.mjs --source=witness`) posts their prices and fills their orders. The list with every address and the accounts that filled the pools is `deployments/demo-testnet.json`.

## Coins, and baskets that mix them with stocks

Twelve coins are tokens too, each a vault like the others, with eight baskets: four of coins (Coins 3, Coins 5, Chains 5, Payments 3) and four of coins and stocks together (Mag 7 + Bitcoin, Half and half 6, Crypto world 6, AI + coins 4).

- **Bitcoin, Ethereum and Stellar are guarded, with no poster of ours.** sBTC, sETH, sXLM and Coins 3 are priced by the [guard over the oracles Stellar already has](contracts.md): it takes Chainlink's, RedStone's or Reflector's price only while another of the three agrees within 1%. That market never closes, so neither do these.
- **The rest are a demo**, like the thirty stocks above and for the same reason: Solana, BNB, XRP, Dogecoin, Cardano, Chainlink, Avalanche, Sui, Litecoin and every basket with one of them or with a stock in it. One vault asks one guard, and none of ours prices both a stock and a coin, so a mix of both reads our copy of Binance ([`CCJJ…LATC`](https://stellar.expert/explorer/testnet/contract/CCJJZLDFZCGYFMQLOPQWZ3WYNTXJXK4BVDWZ53OGK2J3MEKHSGRLLATC)).
- **A basket of one's own needs no such compromise.** It is an order on each one's own vault, so sNVDA is priced by the stocks' guard and sBTC by the coins' in the same purchase ([basket.md](basket.md)).

Every address is in `deployments/coins-testnet.json`; `node tools/demo-stocks.mjs` reads them and `npm run verify` checks each against its guard.

## On testnet

Built from [`3ef9591`](https://github.com/mycyi1994-hash/STELLAR/commit/3ef9591ddb4e884c2f05811b91a9e48eabbf131b). `npm run verify` compares every one of these with the binary that commit builds.

| Token | Follows | Stocks | Started at | Vault | NavFeed | Pool's first $5,000 |
| --- | --- | --- | --- | --- | --- | --- |
| sCLOUD3 | Cloud 3 | MSFT AMZN GOOGL | $100.00 | [`CDQY…V7RP`](https://stellar.expert/explorer/testnet/contract/CDQYLSIKPT3346AHICHTELKR55VRNYSJUGMGAFPIG6LHIROIX5VKV7RP) | [`CBPI…6TRX`](https://stellar.expert/explorer/testnet/contract/CBPISNXRAJ5P5DIMHUADNBMOY6ZZAFRULSPX2FDFQZCKTHWWPU5V6TRX) | [`GAZ6…756U`](https://stellar.expert/explorer/testnet/account/GAZ6DXGSOWF54NER7FQ7U7JRWNPKRELX7J3BBTM5V77VEODDBGLQ756U) [cc15a77a…](https://stellar.expert/explorer/testnet/tx/cc15a77a10a4afab290de576ff563e75106e51ac5b36f1cd12c3ed0bacd8affd) |
| sAI4 | AI 4 | NVDA MSFT GOOGL META | $100.00 | [`CA6W…2SDZ`](https://stellar.expert/explorer/testnet/contract/CA6WFBF35ZRZSBEKUZITT64JRUOGR4MH4BTFOEXH2UMMBAEY4III2SDZ) | [`CC6I…47ID`](https://stellar.expert/explorer/testnet/contract/CC6I7EL45FV2N3TJ4CP3LK6ZGFEORCW5FPW3NZN7F7LGXQSRJQWF47ID) | [`GBE5…VST5`](https://stellar.expert/explorer/testnet/account/GBE5GSE524XVY5643XS767LQL72OA4X4X4XRYQK7BRAIZGXUESR6VST5) [9524bcd6…](https://stellar.expert/explorer/testnet/tx/9524bcd6623ee01a0708c1c2fb4bd0baff582cca0db3c0426ad9e8d2ac014da9) |
| sAAPL | Apple | AAPL | $342.31 | [`CCLZ…OS5B`](https://stellar.expert/explorer/testnet/contract/CCLZNKYRQAKNECB4AK2POOLCEETEPFDJYCERR7YOKVWHHRIZZSSZOS5B) | [`CDLX…AXAD`](https://stellar.expert/explorer/testnet/contract/CDLXUALYPCFL6TK3CADVNNJ7WVYYIJ3PIMJS3BUGCU74O5Y3CRJNAXAD) | [`GA6K…YU5T`](https://stellar.expert/explorer/testnet/account/GA6KJMEIOHZLCHXFPROELLHCBRAZWX2KYMFGPKO2RXB62GQQ4VR2YU5T) [5c3a4960…](https://stellar.expert/explorer/testnet/tx/5c3a49606da5a7b43a1785f61c84f26d5f3e562159ebc6116b2d527572d1abeb) |
| sMSFT | Microsoft | MSFT | $459.98 | [`CAML…TBMP`](https://stellar.expert/explorer/testnet/contract/CAMLBHVEK2GK2AZEZEQZ7X6WODGFB4PLVZGTRPOMP5JQ75JAAF7ITBMP) | [`CAAW…HQ7T`](https://stellar.expert/explorer/testnet/contract/CAAW42WJRXV62JRUD6JYM4HGZ6OXNLZNFCST3WXR2CAIQIIP4ZJSHQ7T) | [`GB5M…TM6D`](https://stellar.expert/explorer/testnet/account/GB5MRYQWS2DFODBVUCVZEI2BSISAOKNUGEZVII424IJUYJPYI2BXTM6D) [d1eb69d0…](https://stellar.expert/explorer/testnet/tx/d1eb69d0a92313a16b36308aec091503d7f5f84eb86f1c8bbb7ed5ca4eded7b2) |
| sNVDA | Nvidia | NVDA | $134.68 | [`CBBF…3HID`](https://stellar.expert/explorer/testnet/contract/CBBFWB7V3LMSUBUBQYNLBGJ2WU7VS6RYBBULXXYFCBCOGCEHLQGD3HID) | [`CC2M…TXRZ`](https://stellar.expert/explorer/testnet/contract/CC2MHGXSPGTADTLRYFQ6Z7NFFQA7OOVWG2MBY244JUZGDRKY7MCVTXRZ) | [`GCKT…TM63`](https://stellar.expert/explorer/testnet/account/GCKTCSXNHRKTZOD3NT2K3EXRTAAZW4PCFFQCQCLINYERHCGWGCLCTM63) [a0302def…](https://stellar.expert/explorer/testnet/tx/a0302def6b36d7c410be2c5de7e71fd0593166d72b2842d8a09d7c13e16090fe) |
| sAMZN | Amazon | AMZN | $272.89 | [`CD55…2JGH`](https://stellar.expert/explorer/testnet/contract/CD55RWX4IQY7NG6BC3VMR2GIGDSGS2HXPZRGVDLD4RX3ADJRBA3E2JGH) | [`CBRQ…TEPQ`](https://stellar.expert/explorer/testnet/contract/CBRQCXZC5OK2LSGFRMUQJSGGSMUMYKVZKDHB5BP5TXRQBPA67FNQTEPQ) | [`GCME…TUGW`](https://stellar.expert/explorer/testnet/account/GCME7DZBLIF6SHKVXAUUGMAJVIPMMETNQROCQBSTGZD2U4PNVH5JTUGW) [6c618209…](https://stellar.expert/explorer/testnet/tx/6c618209e20b61bd137c1dc84bb9218fa044375edf2e0926e0c3e3edb22f5330) |
| sMETA | Meta | META | $733.49 | [`CCGF…VY4G`](https://stellar.expert/explorer/testnet/contract/CCGFMMCIFAHVLNNOVD4FTIVS3R7HHPUPBZE2UWPRHTQD3ZQYEBSYVY4G) | [`CCES…55BQ`](https://stellar.expert/explorer/testnet/contract/CCESV7I2VXDPEOTIHUZSJLEAOF5HZFKC7QEBMVDLGBGGUJW7OX2L55BQ) | [`GADN…54XN`](https://stellar.expert/explorer/testnet/account/GADNYICUBTJV7CMNYL7R3RXNMKW2HUYQ2WEOVKH66ZB7E4GFNQRO54XN) [b8bf9a6a…](https://stellar.expert/explorer/testnet/tx/b8bf9a6a70374078dc0fdc80acd343d465f73d7d98d22bcb6b7adc8c4926085d) |
| sTSLA | Tesla | TSLA | $391.11 | [`CCMN…P7HI`](https://stellar.expert/explorer/testnet/contract/CCMN5H4GHPD5FXYW4BMLYSIBJAPNGW4M3Z4QIEV4F2FRWU6KBH7YP7HI) | [`CDKL…OICD`](https://stellar.expert/explorer/testnet/contract/CDKL5FGPU2AT456Q3PONC7TTFZWLXMDE5ILEUYA7SAVJ6RLQ6K7HOICD) | [`GCY4…6ADG`](https://stellar.expert/explorer/testnet/account/GCY4IRELFFVPZ22EIX7ZKWARLVSXSLVP2OIMRWU3NGJ34LEKYFLV6ADG) [0aa1eb4b…](https://stellar.expert/explorer/testnet/tx/0aa1eb4b87633f44f5506f9ac6b26b846795f2f4690775cbd60e6210c6aaaac3) |
| sGOOGL | Alphabet | GOOGL | $289.99 | [`CDGF…ZLEW`](https://stellar.expert/explorer/testnet/contract/CDGFDDPA5EVQ2P46BCHT33OLMHO67GDKVYFZZQZ56KCJEENXM4L3ZLEW) | [`CBJK…KHZY`](https://stellar.expert/explorer/testnet/contract/CBJKOL7QZBVV4EN7D47XY4WUJZW56SH6K6EQPUVE5CO2JNRWDINRKHZY) | [`GBJL…B2BH`](https://stellar.expert/explorer/testnet/account/GBJLR2Q3BVIKVVVUIADG4UZMOJKSMMDA23M5SCALUWYBF4RD6HBJB2BH) [ca517478…](https://stellar.expert/explorer/testnet/tx/ca517478732db495ddf6022cfc425756db6e0d0ec2863b80ec09cf42aeb8d009) |
| sBIG4 | Big 4 | AAPL MSFT NVDA GOOGL | $100.00 | [`CAGM…GK2T`](https://stellar.expert/explorer/testnet/contract/CAGMWSFBDORYFG5PW5TN3N7DNH5NS3GQOI5F6HZUXBJNL4JHUWVAGK2T) | [`CB4W…YPRY`](https://stellar.expert/explorer/testnet/contract/CB4W4K6E2TLNGWWASV3BWOKB2SIP4XNV4SK5KQ6N4KYBW724K2SJYPRY) | [tx](https://stellar.expert/explorer/testnet/tx/01d3cce1b21cae89947c888cfc9eef290967ddbf8e50fe1e35f8bc73f4fcb3fa) |
| sSHOP3 | Consumer 3 | AAPL AMZN TSLA | $100.00 | [`CAVN…3OJA`](https://stellar.expert/explorer/testnet/contract/CAVNETCEHK4ERYUEJVBLAPYRMRTRAKPJKNI3WPOUYUYD7Y5HYNHS3OJA) | [`CBLO…JNBQ`](https://stellar.expert/explorer/testnet/contract/CBLO6M2AJV35CICKOE3HKQGMDOKMASSMY7P6XZSV7BKCL2HOLZCUJNBQ) | [tx](https://stellar.expert/explorer/testnet/tx/250a0d6e88b0b955ec5f421d4894fe358bdfe1bec376577c22525092f3e2d624) |
| sADS3 | Ads 3 | GOOGL META AMZN | $100.00 | [`CDNX…IRZX`](https://stellar.expert/explorer/testnet/contract/CDNXSDO7RWWWGVIVRC5NEMK7TKFKSSXKPXHDAYNPD36DYTRZG6ODIRZX) | [`CB7W…Q2N4`](https://stellar.expert/explorer/testnet/contract/CB7WJBE2EHL6HABRCHLJDJV7JQGNQICXAWRMYBUA7VVJFHCOGAKJQ2N4) | [tx](https://stellar.expert/explorer/testnet/tx/e1f2ae300ad50cc1ddf19ed3b66180810de897d10e2fae13bc960d12a0d86414) |

**The dollars in these pools are ours.** `node tools/products.mjs --seed` made one account per product, bought its USDC on the testnet DEX and deposited it.

The relayer that settles sMAG7's orders settles these vaults' too (`settleOthers` in `tools/relay.mjs`); anyone else may, as for sMAG7.

## Commands

```bash
cargo test -p orbit7-index a_vault_of_one_stock    # a one-stock vault beside the seven-stock one
cargo test -p orbit7-router                        # the router's rules
node tools/products.mjs                            # every product now: price, pool, lender's price
```
