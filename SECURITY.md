# Security

Testnet only, unaudited. Please report problems by opening an issue.

## Who can do what

| Key | Can | Cannot |
| --- | --- | --- |
| **Anyone** | Post a newer signed report; show that Chainlink replaced a feed's nodes, with the old nodes' signatures; settle sMAG7 orders; replay a past moment | Change a price |
| **Watchers** (two keys, both watch both signed feeds) | Say a price is still the newest; announce a feed's new nodes when the old ones cannot hand over (Chainlink moved the feed to another contract, or kept too few of them), which count a week later; call off any announced list; announce a split ratio, which counts only once both signed prices show it | Store a price the nodes did not sign, unless a false list stood for a week first, which it cannot while the feed's own nodes still sign: one more report of theirs, posted by anyone, calls it off |
| **Binance poster** (one key) | Set the Binance copy: hold a price back by being over 2% away, or agree when Binance does not. The dollars traded in the hour are its word too (`verify` compares them with Binance) | Set the price that is used. It is always a signed one |
| **sMAG7 admin** | Pause new buys and LP deposits; announce a stock split | Touch prices, orders, sells or withdrawals |
| **Blend pool admin** | Freeze our demo pool; change its reserves after Blend's one-week wait | Change NavFeed or the guard |

SignedFeed, PriceGuard, NavFeed, MarketClock and Bundle have no admin and cannot be upgraded.

The keys were made for this project on testnet. The three that run all the time are GitHub Actions secrets of one repository, so whoever controls that repository controls all three.

## What the signatures prove

A report is the calldata of the transaction that updated a Chainlink feed on Base or Arbitrum. The contract recovers the signers and stores the median only if at least four different nodes of the feed's list of ten signed. The signed bytes begin with a hash over the chain, the feed's address and its node list, so a report for another stock or another chain is refused. We compared the hashing with Chainlink's `OCR2Aggregator` source, and the tests use real reports.

**When Chainlink replaces its nodes,** the hash in the report changes, and the contract asks for the configuration it is a hash of. If enough of the old nodes signed a report under it, for the same feed contract, the list in it is the new one. Nobody's word is needed. On 18 June 2026 Chainlink replaced one of ten nodes on all seven Arbitrum feeds; the first report signed by enough of the old ones came 33 to 68 seconds later. The contract tests use those reports, and [a contract that held June's old list](docs/evidence.md#a-change-of-nodes) took the new one from them on testnet.

They do not prove that a price is still the newest. A watcher says that. One that lies can keep an older signed price looking current until anyone posts the newer report, and only while the other sources still agree.

## If something goes wrong

| What | Then |
| --- | --- |
| Chainlink's nodes sign a wrong price ([it happened](docs/evidence.md#real-incidents-with-loans-open)) | It needs a second source within 1%, and none that votes over 2% away. In the evening the second source is Binance alone |
| One stock is halted | Its two signed prices stand still and agree with each other. Binance keeps trading; once it is 2% away there is no price |
| The poster of the Binance copy is stolen | Outside regular hours it can stop prices, or let through a wrong price that the nodes signed. In regular hours it can stop prices, and when the two signed ones disagree it decides which of them counts |
| One watcher key is stolen | It can call off every announced list. If the old nodes cannot hand over just then, that stock has no price until our contracts are deployed again. It cannot make a wrong price, and it cannot stop a handover signed by the old nodes. A split ratio it announces does nothing unless both signed prices show it |
| Both watcher keys are stolen | They can announce a false node list, but not make it count on a feed that is alive: its nodes sign a report at least every 24 hours, and anyone who posts one, with no key, calls the list off. Only on a feed whose nodes have signed nothing for a week can it take effect, and then its nodes can sign any price. If that happens on both feeds, or on one while the thief also holds the Binance key, the guard passes it. Watch for the `nodes_next` event |
| Chainlink moves a feed to another contract, and the old nodes cannot hand over | The stock has no price for a week after the old nodes' last report: the new list can only be announced once they are silent. That week is the price of the row above |
| A feed's node keys are stolen | Four of ten can sign any price for it, which the second source has to stop. They can also call off every announcement, so the feed cannot be taken back here without a new deployment |
| All our processes stop | No price after five minutes. Loans stay as they are; anyone may still post reports, but not confirm them |
| The exchange shuts without notice | The calendar still says open. From 09:30 no signed price counts until some stock has moved, so there is none, that evening included. Before 09:30 the night's prices still pass while Binance agrees |
| Chainlink retires a node after a break-in | The old list counts here until somebody shows the new one. Our posters look when a report is refused, and every ten minutes |
| A stock splits | Coinbase's price is for a token that keeps its value; the exchange price is for a share, and the two part by the ratio. A watcher announces the ratio a week ahead, and it comes into force at the first moment in regular hours that both signed prices, under an hour old, show it, so the stock keeps its price. More than twenty for one takes a new guard. Announced late, there is no price for that stock until a week after ([what to do](docs/freeze.md#a-stock-split)) |
| A watcher key is stolen and announces a false split ratio | It does nothing. A ratio changes by a whole number for one, up to twenty, or by three for two, and goes in only when both signed prices of the same hour are that far apart and fit it within 1%. Unused, it lapses two weeks after it was made. On a day a stock moves by a third within an hour, a thief who also kept a signed price from being renewed could bring one in, and on the day of a real nineteen or twenty for one the number next to the true one, at a moment a source stands 3% off. After such a split is rightly in force, the number next to it can still be announced, and goes in if the stock moves 5% within an hour while a signed price is kept from renewing. In each case no wrong price, and no price for that stock until the ratio is put right, which takes a week |
| USDC loses its peg | Beyond 2% from $1 on Reflector there is no price |

## Known limits

- **Two sources, one company.** Both signed feeds are Chainlink's.
- **A price of a token, not of a share.** Coinbase's token counts dividends: its price is the share's times a multiplier that grows with each one, 0.14% so far at most (Microsoft, December 2026). The two signed prices drift apart by that much. In years it would use up the 1%, and then the 2%.
- **Binance's market is thin.** Outside regular hours it is the second source, and in Microsoft it trades $48 in a typical five minutes ([measured](docs/contracts.md#the-limits-measured)). Someone with enough money can move it and hold a price back for as long as they pay for it. To let a wrong price through they would also need Chainlink's nodes to sign it.
- **A real fall of over 30% after the close, or a rise of over 43%,** looks like a split. There is no price until the exchange has opened and moved, so nobody can be liquidated that night either.
- **Chainlink has not agreed to this use.** Its [page on these feeds](https://docs.chain.link/data-feeds/tokenized-equity-feeds) says "all developers must reach out to Chainlink Labs prior to integrating these feeds". We have not yet.
- **A confirmation counts from when it lands**, not from when the watcher looked: normally seconds later, at most the transaction's time limit of five minutes.
- **The calendar ends in 2035**, and holidays announced after deployment are not in it. The line above is what covers them.
- **Weekends.** No price means no liquidation from Friday 20:00 to Sunday 20:00. A lender needs a margin that survives the reopening ([measured](docs/market.md#how-much-margin-a-closure-needs)).
- **The replay is not a price source.** `replayGuard` in `deployments/testnet.json` runs the guard's code on past prices that anyone can play into it. Never read it as an oracle.
- **The example lender is an example**: no interest, no partial liquidation, no storage renewal.
- **sMAG7 order slots are cheap.** Fifty $1 orders fill the queue over a weekend, and the dollars come back. LPs are not hedged. More in [docs/smag7.md](docs/smag7.md).
- **Storage has to be kept alive.** A weekly job renews every entry of the live contracts; an expired one can be restored by anyone.

## How it was tested

- 254 contract tests, among them every day of ten years of the calendar, real Chainlink reports, and 300 random steps through the vault's books. CI fails under 90% line coverage.
- The measured limits come from a replay written in TypeScript, not from the contract. So the replay keeps 745 of its minutes, a few of every kind (`tools/data/corpus.json`), and a test puts each through the guard: the same answer every time, or CI fails.
- Hand-made mutations of the signature check, the guard and the split logic. Where one survived, we added a test that fails on it.
- Four fuzz targets: the signature check, the gap arithmetic, the calendar and the vault. Two found problems, noted in the targets.
- Scout, a static analyser, on every push ([findings explained](audits/SCOUT.md)).
- A review by an AI agent that had not written the code (22 Dec 2026). One high finding: on closed days Chainlink's daily renewal on Arbitrum often carries a slightly different price, and the guard took that for trading. Fixed, and measured again on 40 closed days: none counts now. It did not read the source of Bundle and the replay stage. A second one read the change that added the handover, the halt and the split rules, and found nine things, most of them proven with a test. Two mattered: on the morning of a split the smaller price could pass before Coinbase's feed had moved, and a real change of nodes at an old contract called off the announced move to a new one. Both are fixed, with four others. Asked to check the fixes, it found that together they let an old report bring back a retired node list; that is fixed too. What we keep: the 30% above; a three-for-two split of a stock that also moved 5% that day passes; and a watcher could announce one stock's next nodes for another, which, like any false list, has to go unnoticed for a week. A third one read the round that added the nodes' own call-off, Binance's floor, the split ratios and the adapters for Stellar's oracles. One high finding, proven: the watchers alone could put a small ratio in force, on yesterday's close against the morning's open, and a price that no source gave then passed. Now a ratio is three for two at least, takes both signed prices of the same session, and lapses. Two medium ones: a wrong ratio for Binance could get in and not be put right, and an oracle that had stopped could hold the other two back for good. Both are fixed, with three smaller ones, each with a test that failed before. Asked to check the fixes, it broke the split rule three more times: one bad print of Binance before a split took a stock's price away, a ratio 2% off a real split's leaned the price by 2%, and a morning price against the afternoon's showed a ratio. So the witness's ratio never goes in before the check's, a step has to be one a split makes and fit within 1%, and both signed prices have to be of the last hour. A third look found that the last fix was too tight on Binance, whose price may stand 2% off on any day and would have held a real split back; it now fits within 2%. A fourth found that the number next to a split's true one, once in, could not be put right, and a fifth that the first way to put it right let an old ratio offer numbers near a later split's. Now only the split next to the last one can be announced from the ratio before it. That leaves the number next to a right one announceable as well (the row on a false split ratio says what it takes). A time limit on it was tried and taken out: it also shut out a correction whose first announcement had lapsed. It did not read the tools or run the fuzz targets. This is not an audit.
- The browser app never sees a key of ours. Accounts made in it are testnet accounts whose keys stay in that browser.
