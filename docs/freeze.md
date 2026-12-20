# Freezing the repo and the site at the deadline

The rules judge "your repository as it stood at the deadline" (29 Dec 2026, 20:00 UTC). Judges also open the live site, run the keyless tools and read the chain, so three things must hold from the deadline until results are announced: the code judges see is the submitted code, the site is built from that code, and the relayer keeps posting prices so the guard and the vault keep working.

## At the deadline (by hand)

1. Make sure the last `ci` run on `main` is green (Actions → ci). The push jobs need no testnet (see below), so a red run means the code broke.
2. Tag the submitted commit and push the tag:

   ```sh
   git tag -a submission -m "Stellar Hacks: Full Orbit submission" <commit>
   git push origin submission
   ```

3. Point the DoraHacks BUIDL at the tag: `https://github.com/mycyi1994-hash/STELLAR/tree/submission`, and `git diff de11a0a..submission` for the work done in the window (README → Timeline).
4. Run the Pages workflow once by hand (Actions → Deploy web app to GitHub Pages → Run workflow) and check the log says `Building <tag commit>`.
5. Push nothing to `main` until results are announced. A fix goes on another branch and is not part of the submission.

## What keeps running, and why

| Workflow | Runs | After the deadline |
| --- | --- | --- |
| `relayer.yml` | Every 5 minutes as a fallback; each run relays about 55 minutes and queues the next | **Keeps running.** Without it no price is confirmed, every order waits and NavFeed withholds the price from Blend. It runs the code on `main`, which is the tagged commit when nothing is pushed. |
| `watchdog.yml` | Every 15 minutes | **Keeps running.** It restarts the relayer when no relay was confirmed for 15 minutes and opens an issue if that does not help. Check open `relayer-alert` issues daily, including 25 Dec and 1 Jan. |
| `pages.yml` | Every hour, and on a push to `main` | **Keeps running, frozen.** Once the tag `submission` exists, every run builds the app from the tag, whatever the event. The hourly run only refreshes the price chart data (`npm run chart`), so the chart does not go stale over two weeks of judging; the code judges open stays the tagged code even if something is pushed to `main` by mistake. |
| `ci.yml`, push jobs | On a push or a pull request | Idle while nothing is pushed. The browser tests on push block all network requests, so they do not depend on testnet. |
| `ci.yml`, schedule | Weekdays 15:17 UTC (10:17 New York) | **Keeps running.** It rebuilds the deployed wasm and checks every hash and stored price (`live`), runs the scripted guard scenarios on a private copy (`scenarios`, which exits cleanly when the market is closed), and runs the app on the live vault with a real test order (`e2e-live`). Those orders are scripted and labelled as such in the README. A green scheduled run during judging is the evidence that the trade path works on the submitted code. |

Why the Pages schedule stays on instead of being switched off: without it the price chart would stop at the deadline and show two weeks of missing data by the end of judging, which reads as broken. Building from the tag gives the same guarantee as switching it off (the code cannot change) and keeps the chart current.

## Repo settings to set by hand

The GitHub "About" box is empty, and a judge scanning a list of repositories sees nothing. Set it under the repository's main page → About → the gear icon:

- **Description:** `MarketClock + PriceGuard + NavFeed: NYSE hours and a two-of-three stock price check as Soroban contracts any lender can call, shown on a synthetic MAG7 index and a Blend pool. Testnet.`
- **Website:** `https://mycyi1994-hash.github.io/STELLAR/`
- **Topics:** `stellar`, `soroban`, `oracle`, `sep-40`, `blend`, `price-oracle`, `market-hours`, `tokenized-stocks`, `rwa`, `defi`, `testnet`
- Uncheck **Releases** and **Packages** in the About box while they are empty, so the sidebar shows the description, the link, the topics and the Pages deployment.
