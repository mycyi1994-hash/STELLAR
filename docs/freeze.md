# Freezing the repository at the deadline

The rules judge "your repository as it stood at the deadline", 29 Dec 2026, 20:00 UTC. From then until the results, three things must hold: judges see the submitted code, the site is built from it, and the prices keep coming.

## By hand, at the deadline

1. Check that the last `ci` run on `main` is green.
2. Tag the submitted commit:

   ```sh
   git tag -a submission -m "Stellar Hacks: Full Orbit submission" <commit>
   git push origin submission
   ```

3. Point the DoraHacks entry at `https://github.com/mycyi1994-hash/STELLAR/tree/submission` ([timeline](timeline.md)).
4. Run the Pages workflow once by hand and check that its log says `Building <tag commit>`.
5. Push nothing to `main` until the results.

## What keeps running

| Workflow | Runs | Why |
| --- | --- | --- |
| `relayer.yml` | Always: three jobs, one per source. Each runs for about 55 minutes, queues its successor and restarts another that went quiet | Without it there is no price |
| `watchdog.yml` | Asked for every 15 minutes; GitHub may start it hours late | Restarts a silent job, and opens an issue if that does not help. Look for `relayer-alert` issues every day, 25 Dec and 1 Jan included |
| [`tools/timer`](run-your-own.md#a-timer-outside-github), outside GitHub | Not deployed as of 23 Dec 2026: it needs a Cloudflare account and a GitHub token of the repository owner's. Tested in Cloudflare's runtime on our machine | The same restart on a clock that keeps time, for when all three jobs are gone |
| `pages.yml` | Every hour | Refreshes the chart and the relayers' record. Once the tag exists it always builds the tagged code |
| `ci.yml` | Weekdays at 15:17 UTC | Rebuilds and verifies the live contracts, replays the incidents, breaks a private copy, places a real test order and runs the strict pool's loan from the Developers page. A green run is the proof that the submitted code works |
| `ttl.yml` | Weekly | Extends the life of every live contract. Needs no key |
| `split.yml` | Only by hand | Announces a split ratio, or calls one off |

## A stock split

None is announced for the seven. What a split does to the sources:

- Chainlink's Coinbase feed prices a token that keeps its value: in a 10-for-1 split the token becomes ten shares and [its price stays](https://docs.chain.link/data-feeds/tokenized-equity-feeds/coinbase). While the token is being changed the feed stands still.
- The exchange price on Arbitrum falls to a tenth.
- The two are then over 30% apart, so the guard refuses the stock at every hour (`9`). It never gives the wrong one of the two.

What to do, between two weeks and one week before the split's day: start the `split` workflow by hand (Actions, split, Run workflow) with the stock and the ratio, `10/1` for a 10-for-1 split. It announces the ratio on both guards with a watcher's key, for Arbitrum's price and for Binance's. From the split on, the posters apply it at the first moment in regular hours that both signed prices show it ([the rule](contracts.md#a-stock-split)), and the stock keeps its price. `npm run split` prints what is in force and what is announced.

- **Too early or too late.** An announcement can be applied from a week after it was made, for a week. Made over two weeks ahead it lapses before the split; make it again. Made late, the stock has no price until a week after it.
- **Binance.** Its ratio goes in only when Binance's own price shows it. If Binance's token keeps its value like Coinbase's, that never happens: run the workflow with `withdraw` once the split is through, or let the rest lapse.
- **After an earlier split** the ratio to give is the whole one: a 3-for-1 after a 2-for-1 is `6/1`.
- **Dividends** are not splits. A ratio changes by a whole number for one up to twenty, or by three for two, so the 0.1% a year by which Coinbase's token outgrows the share cannot be corrected here.
- **A wrong ratio in force.** Announce the right one. One that went in where no split was is a split's step back. A number one off (nineteen for twenty) is put right from the ratio before it; `npm run split` shows both.
- **When it goes in.** In regular hours, when Coinbase's and Arbitrum's signed prices are both under an hour old and Arbitrum's, times the ratio, is within 1% of Coinbase's. On the split's morning that is the first minutes after 09:30. The posters try every ten minutes; `npm run split -- apply AAPL` tries at once.

The vault's own `schedule_split` is for a feed whose price jumps with the split. This one's does not, so leave it alone.

## The repository page

Set once under About, by hand:

- **Description:** `US stock prices on Stellar that nobody can fake: Chainlink's node signatures checked in Soroban, and a guard that refuses wrong, stale and closed-market prices. Testnet.`
- **Website:** `https://mycyi1994-hash.github.io/STELLAR/`
- **Topics:** `stellar`, `soroban`, `oracle`, `chainlink`, `sep-40`, `blend`, `tokenized-stocks`, `rwa`, `defi`, `testnet`
- Hide Releases and Packages while they are empty.
