# Freezing the repository at the deadline

The rules judge "your repository as it stood at the deadline", 29 Dec 2026, 20:00 UTC. From then until the results, three things must hold: judges see the submitted code, the site is built from it, and the prices keep coming.

## By hand, at the deadline

1. Check that the last `ci` run on `main` is green.
2. Tag the submitted commit:

   ```sh
   git tag -a submission -m "Stellar Hacks: Full Orbit submission" <commit>
   git push origin submission
   ```

3. Point the DoraHacks entry at `https://github.com/mycyi1994-hash/STELLAR/tree/submission`, and at `git diff de11a0a..submission` for the work of the window ([timeline](timeline.md)).
4. Run the Pages workflow once by hand and check that its log says `Building <tag commit>`.
5. Push nothing to `main` until the results.

## What keeps running

| Workflow | Runs | Why |
| --- | --- | --- |
| `relayer.yml` | Always: three jobs, one per source. Each runs for about 55 minutes, queues its successor and restarts another that went quiet | Without it there is no price |
| `watchdog.yml` | Asked for every 15 minutes; GitHub may start it hours late | Restarts a silent job, and opens an issue if that does not help. Look for `relayer-alert` issues every day, 25 Dec and 1 Jan included |
| `pages.yml` | Every hour | Refreshes the chart. Once the tag exists it always builds the tagged code |
| `ci.yml` | Weekdays at 15:17 UTC | Rebuilds and verifies the live contracts, replays the incidents, breaks a private copy, places a real test order. A green run is the proof that the submitted code works |
| `ttl.yml` | Weekly | Extends the life of every live contract. Needs no key |

## A stock split

None is announced for the seven. If one is:

1. A day or more ahead, and before 20:00 New York on the evening before its first day, the admin calls `schedule_split --symbol NVDA --num 10 --den 1 --at <unix time of that evening's 20:00>`.
2. Just before that, while prices are live, anyone calls `settle --max 1`. The vault notes the stock's last price; the jump is measured from there.
3. When the guard passes a price that has jumped by the ratio (within 10%), the units change and the index does not move. If one source has changed and the other has not, the guard refuses, and nothing fills.
4. A price near neither level holds all orders (`23`). Call `end_split`: the units follow the nearer level. After a day anybody may.

A split smaller than 3:2 looks like an ordinary move, and needs a new vault.

## The repository page

Set once under About, by hand:

- **Description:** `US stock prices on Stellar that nobody can fake: Chainlink's node signatures checked in Soroban, and a guard that refuses wrong, stale and closed-market prices. Testnet.`
- **Website:** `https://mycyi1994-hash.github.io/STELLAR/`
- **Topics:** `stellar`, `soroban`, `oracle`, `chainlink`, `sep-40`, `blend`, `tokenized-stocks`, `rwa`, `defi`, `testnet`
- Hide Releases and Packages while they are empty.
