# Orbit7: is this stock price safe to act on right now?

Three Soroban contracts any lender or vault on Stellar can call before it acts on a US stock price:

- **MarketClock** says whether the US market is open. It holds the NYSE calendar for 2026–2035, with holidays and early closes.
- **PriceGuard** passes a price only while the market is open and two of three sources agree within 1%. Otherwise it refuses and says why.
- **NavFeed** turns that into the SEP-40 price a lender already reads. While the guard refuses it has no price, so Blend stops lending.

Two demos use them: **sMAG7**, a synthetic index of seven US tech stocks, and a **Blend v2 pool** that lends against sMAG7 and against a test AAPL token.

[**Live app**](https://mycyi1994-hash.github.io/STELLAR/) · [Contracts](docs/contracts.md) · [Evidence](docs/evidence.md) · [Security](SECURITY.md)

> **Testnet only and unaudited. Nobody outside the team uses it yet.** sMAG7 is synthetic price exposure, not shares. Our own scripted activity is labelled as scripted. Built for Stellar Hacks: Full Orbit; a first version predates the window ([what existed before](docs/timeline.md)).

## Try it

| | Do this | What you see |
| --- | --- | --- |
| 30 s | Open the [Guard tab](https://mycyi1994-hash.github.io/STELLAR/#guard) | Whether the market is open, and which sources price each stock now, read from the contracts |
| 1 min | [Break a source](https://mycyi1994-hash.github.io/STELLAR/#studio/lab/outvoted): move Coinbase's NVDA price, then **Run on testnet** | A fresh copy of the live guard outvotes the wrong price, or holds it outside regular hours. No wallet needed, any day |
| 1 min | `npm ci && npm run demo -- --dry-run` (Node 22.12+) | What any app gets from the guard: a price, or the refusal and its reason. Sends nothing |
| 2 min | `npm run demo`, while the market is open | A new testnet account buys and sells $100 of sMAG7, with a link for every transaction |
| | `npm run refusal -- 03f1bb2f1c630d5e3cd179f54670de8cf6c122f8c2c4d53d3ff9b34d7ab588e0` | A recorded refusal, decoded: `#9`, no two sources agree within 1% |

The market is open from Sunday 20:00 to Friday 20:00 New York, except NYSE holidays (25 Dec, 1 Jan). Every command: [docs/app.md](docs/app.md).

## What is new

Stock prices already exist on Stellar: Pyth has published them there since September 2026. We found no Stellar contract that says whether the US market is open, or that compares independent sources and refuses when they disagree. That is what a lender needs before a stock token can be collateral, and what we built. `NavFeed` prices any issuer's stock token by ticker, so listing one takes a deployment, not a change to our code.

**Withhold the price or price it 24/7?** Others price stocks through the weekend from perpetual futures. We stop, and the gap lands at the reopening. Over 20 closures (7 Aug to 13 Dec 2026) the seven stocks reopened at most 1.71% away, and fell at most 0.96%, while a loan at our pool's limit survives a 52.5% fall. The 24/7 market we could measure went more than 1 point below the reopening price in 6 of the 20. It was also the better forecast just before the reopening. [Both sides, with the data](docs/market.md#withhold-the-price-or-price-it-247).

## Who it is for

Builders who lend against or price stocks on Soroban. DTCC expects DTC-tokenized assets on Stellar in the first half of 2027. No lender has said it will use these contracts. [Market, sources and prior art](docs/market.md).

## What you trust, and what is not done

- **We hold all three relayer keys.** Each relay has its own key and the guard pins all three, so one leaked key cannot price a stock alone. That does not protect you from us. `npm run verify` checks every stored price against its source.
- **Three votes only in regular hours.** Then the middle price wins, and one wrong source cannot push it past the other two. The rest of the time (about 73% of the 24/5 week) only Coinbase and Binance vote: a wrong Coinbase price can pass if it is within 1%, and either source can hold the price by disagreeing.
- **Two of the three sources are Chainlink feeds** (Coinbase's on Base, the US price on Arbitrum). Binance's tokenized stocks are the third.
- **The relayer runs in GitHub Actions**, one job per relay. Each restarts another that goes quiet, and a scheduled [watchdog](.github/workflows/watchdog.yml) is the fallback. If all stop, prices stop and orders wait.
- **No legal wrapper.** A synthetic stock needs a licensed operator in most countries.
- **LPs are unhedged.** If the index rises 10% a year, a holder who stays over 22 days costs them more than the fees ([measured](docs/economics.md#what-this-does-not-solve)). sMAG7 is a demo; the three contracts are the product.
- **A full order queue is possible.** 50 orders of $1 block new ones while the market is closed.

Everything we know of is in [SECURITY.md](SECURITY.md).

## On testnet

| | Contract |
| --- | --- |
| MarketClock | [`CBOGTZQE…HYMA`](https://stellar.expert/explorer/testnet/contract/CBOGTZQEKSZYD6EJMTPUW724BUIAMOWJP6RFCGB47VCJHIVFUYQVHYMA) |
| PriceGuard | [`CD6OMIQP…YTNV`](https://stellar.expert/explorer/testnet/contract/CD6OMIQP2FIBLCA3BHKZRJ5RGDFJZHFR4QCF3FKNRQBXPFDCCCY5YTNV) |
| NavFeed | [`CBZWEJ2B…F7RX`](https://stellar.expert/explorer/testnet/contract/CBZWEJ2BHSZTT2QY3WQ3TVT37Z2S3FQW42CNGBJHUZIK3PEY37NQF7RX) |
| Price relays: Coinbase, Binance, Arbitrum | [`CBJFL5SD…SOB3`](https://stellar.expert/explorer/testnet/contract/CBJFL5SDCPH7DZBI3CKVBIDVU7CTJEVROZ5RWNSLFKVVDGLIVTMJSOB3), [`CCPHB7PE…KV62`](https://stellar.expert/explorer/testnet/contract/CCPHB7PETS7WI2MJURD3I2RDF3ZXQFT4Z4OCCE5O62BRH6MERUOBKV62), [`CCRGSUCJ…KOGM`](https://stellar.expert/explorer/testnet/contract/CCRGSUCJ2OW2CGSETAMKNKUCI3KORTCWKXLHPFCPQ2TBWTZ5MZEAKOGM) |
| Vault and sMAG7 token | [`CCOVQY6A…6ZOQ`](https://stellar.expert/explorer/testnet/contract/CCOVQY6ACOPJ22RFZCIO3ZJQI24S2H4S6HDFD5WVEIEKDJVIOIYP6ZOQ) |
| Blend v2 pool | [`CDQDRSRP…BY5P`](https://stellar.expert/explorer/testnet/contract/CDQDRSRPYL3XOHKHVGYKEHLBK4FAPR5NAXRFYL32AZ3XTKZNB6A4BY5P) |

Not ours: [Reflector](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) (USDC/USD) and [Circle's testnet USDC](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA). `npm run build:deployed && npm run verify` rebuilds every contract and compares it with the chain. The Stellar Registry names `unverified/orbit7-*` still point to the 18 Dec contracts ([why](docs/contracts.md)).

Also in the repo: a [TypeScript SDK](sdk/README.md) and [Studio](docs/studio.md), a playground for launching your own weighted index.

## More

[How an order fills](docs/design.md) · [Pool economics, measured](docs/economics.md) · [Borrowing on Blend](docs/blend.md) · [Load test](docs/stress.md) · [Timeline](docs/timeline.md) · [Freeze plan](docs/freeze.md)

Rust 1.97 (`wasm32v1-none`), soroban-sdk 30.0.0, Stellar CLI 30.0.1, Node 22.12+. MIT licensed.
