# Security

Testnet only, unaudited. Please report problems by opening an issue.

## Who can do what

| Key | Can | Cannot |
| --- | --- | --- |
| **Anyone** | Post a newer signed report, settle sMAG7 orders, replay a past moment | Change a price |
| **Watchers** (two keys, both watch both signed feeds) | Say a price is still the newest; announce a new node list, which counts three days later; call off any announced list | Store a price the nodes did not sign, unless a false node list stood for three days first |
| **Binance poster** (one key) | Set the Binance copy: hold a price back by disagreeing, or agree when Binance does not | Set the price that is used. It is always a signed one |
| **sMAG7 admin** | Pause new buys and LP deposits; announce a stock split | Touch prices, orders, sells or withdrawals |
| **Blend pool admin** | Freeze our demo pool; change its reserves after Blend's one-week wait | Change NavFeed or the guard |

SignedFeed, PriceGuard, NavFeed, MarketClock and Bundle have no admin and cannot be upgraded.

The keys were made for this project on testnet. The three that run all the time are GitHub Actions secrets of one repository, so whoever controls that repository controls all three.

## What the signatures prove

A report is the calldata of the transaction that updated a Chainlink feed on Base or Arbitrum. The contract recovers the signers and stores the median only if at least four different nodes of the feed's list of ten signed. The signed bytes begin with a hash over the chain, the feed's address and its node list, so a report for another stock or another chain is refused. We compared the hashing with Chainlink's `OCR2Aggregator` source, and the tests use real reports.

They do not prove that a price is still the newest. A watcher says that. One that lies can keep an older signed price looking current until anyone posts the newer report, and then only if a second source still agrees within 1%.

## If something goes wrong

| What | Then |
| --- | --- |
| Chainlink's nodes sign a wrong price ([it happened](docs/evidence.md#real-incidents-with-loans-open)) | It needs a second source within 1%. In the evening that is Binance alone |
| The poster of the Binance copy is stolen | Outside regular hours it can stop prices, or let through a wrong price that the nodes signed. In regular hours, only when the two signed prices disagree does it decide which of them counts |
| One watcher key is stolen | It can call off every new node list. When Chainlink next replaces its nodes, that stock has no price until the feed and what is built on it are deployed again. It cannot make a wrong price |
| Both watcher keys are stolen, or nobody looks for three days | A false node list can take effect, and its nodes can sign any price. If that happens on both feeds, the guard passes it. Our watchers call off by themselves any list Chainlink does not use. Watch for the `nodes_next` event |
| All our processes stop | No price after five minutes. Loans stay as they are; anyone may still post reports, but not confirm them |
| The exchange shuts without notice | The calendar still says open. From 09:30 no signed price counts until some stock has moved since then, so there is none. Before 09:30, the evening price passes while Binance agrees |
| Chainlink retires a node after a break-in | The old list still counts here until the new one does, three days or more |
| USDC loses its peg | Beyond 2% from $1 on Reflector there is no price |

## Known limits

- **Two sources, one company.** Both signed feeds are Chainlink's. In regular hours the guard can pass on those two alone.
- **A confirmation counts from when it lands**, not from when the watcher looked: normally seconds later, at most the transaction's time limit of five minutes.
- **The calendar ends in 2035**, and holidays announced after deployment are not in it. The line above is what covers them.
- **Weekends.** No price means no liquidation from Friday 20:00 to Sunday 20:00. A lender needs a margin that survives the reopening ([measured](docs/market.md#how-much-margin-a-closure-needs)).
- **The replay is not a price source.** `replayGuard` in `deployments/testnet.json` runs the guard's code on past prices that anyone can play into it. Never read it as an oracle.
- **The example lender is an example**: no interest, no partial liquidation, no storage renewal.
- **sMAG7 order slots are cheap.** Fifty $1 orders fill the queue over a weekend, and the dollars come back. LPs are not hedged. More in [docs/smag7.md](docs/smag7.md).
- **Storage has to be kept alive.** A weekly job renews every entry of the live contracts; an expired one can be restored by anyone.

## How it was tested

- 171 contract tests, among them every day of ten years of the calendar, real Chainlink reports, and 300 random steps through the vault's books. CI fails under 90% line coverage.
- Hand-made mutations of the signature check, the guard and the split logic. Where one survived, we added a test that fails on it.
- Four fuzz targets: the signature check, the gap arithmetic, the calendar and the vault. Two found problems, noted in the targets.
- Scout, a static analyser, on every push ([findings explained](audits/SCOUT.md)).
- A review by an AI agent that had not written the code (22 Dec 2026). One high finding: on closed days Chainlink's daily renewal on Arbitrum often carries a slightly different price, and the guard took that for trading. Fixed, and measured again on 40 closed days: none counts now. It did not read the source of Bundle and the replay stage. This is not an audit.
- The browser app never sees a key of ours. Accounts made in it are testnet accounts whose keys stay in that browser.
