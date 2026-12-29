// The app on the live testnet contracts, as a judge would use it: every tab renders from the chain,
// and a brand-new passkey account gets $1,000 of testnet USDC and buys sMAG7. While the market is
// closed (or no two price sources agree) the order cannot fill, so the test places it and
// cancels it instead, and checks the dollars come back. Stale prices during market hours fail the
// test: that means the relayer is down. The two trading tests put real orders on the shared testnet
// vault, and a third runs the Build tab's loan on the strict pool, so CI runs them on main, on the
// weekday schedule and by hand only (E2E_TRADE=0 skips them).
// The passkey account's orders go through a busy RPC: see busyRpc. Testnet prices new storage by
// how full it is, with no ceiling; where it asks more than a transaction can pay, the app says so
// and sends nothing, and the test checks that and stops there: see tooDear.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Keypair, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import deploy from "../../deployments/testnet.json" with { type: "json" };
import { SOURCES } from "../../sdk/src/feeds.mjs";
import { BID } from "../../tools/fee.mjs";
import scenarios from "../../deployments/scenarios-testnet.json" with { type: "json" };
import blend from "../../deployments/blend-testnet.json" with { type: "json" };
import products from "../../deployments/products-testnet.json" with { type: "json" };
import demo from "../../deployments/demo-testnet.json" with { type: "json" };
import coins from "../../deployments/coins-testnet.json" with { type: "json" };
import morePools from "../../deployments/pools-testnet.json" with { type: "json" };

const HORIZON = "https://horizon-testnet.stellar.org/";
const CHAIN_RPCS = Object.values(SOURCES).flatMap((x: { rpcs?: string[] }) => x.rpcs ?? []);

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    const url = m.location().url;
    // A public Base or Arbitrum endpoint that turns a read away is expected: the next one is asked.
    // The browser reports one refused for its CORS headers against the page, and names it in the text.
    if (m.type() !== "error" || CHAIN_RPCS.some((u) => url.startsWith(u) || m.text().startsWith(`Access to fetch at '${u}'`))) return;
    // The passkey kit asks its own indexer about the account it has just made, and the indexer has
    // not seen a contract that is seconds old (404). The kit has the account from the chain and its
    // own record of making it, and every step after it in the test runs on that account.
    if (/^Failed to load resource/.test(m.text()) && / 404 /.test(m.text()) && url.startsWith("https://testnet.mercurydata.app/rest/smart-account-indexer/")) return;
    // Horizon is asked for one thing, how many refills the fee account can still pay for, and the
    // app does without the answer.
    if (/^Failed to load resource/.test(m.text()) && url.startsWith(HORIZON)) return;
    // A picture on someone else's site that does not load is theirs: the Wallets Kit's list shows
    // each wallet's logo from that wallet's own site.
    const picture = /^Failed to load resource/.test(m.text()) && /\.(png|svg|jpe?g|webp|ico)(\?|$)/.test(url);
    if (picture && new URL(url).origin !== new URL(page.url()).origin) return;
    errors.push(`${m.text()} ${url}`);
  });
  page.on("request", (r) => {
    const said = r.url().startsWith(deploy.rpcUrl) ? r.postData() ?? "" : "";
    if (said.includes('"sendTransaction"')) errors.push(...lowBid(JSON.parse(said).params.transaction));
  });
  return errors;
}

/** Every transaction the app sends bids the same to be included. One at the SDK's least waits behind
 *  everybody else in a full ledger and runs out: signing up did, under the load test (docs/stress.md). */
function lowBid(envelope: string): string[] {
  const tx = TransactionBuilder.fromXDR(envelope, deploy.passphrase);
  if (!("operations" in tx) || "innerTransaction" in tx) return [];
  const { ext } = (tx.toEnvelope() as unknown as { value: { tx: { ext: { type: string; value?: { resourceFee: bigint } } } } }).value.tx;
  const bid = (Number(tx.fee) - (ext.type === "sorobanData" ? Number(ext.value!.resourceFee) : 0)) / tx.operations.length;
  return bid < Number(BID) ? [`${tx.operations[0].type} bids ${bid} stroops to be included, not ${BID}`] : [];
}

/**
 * A busy RPC. From `arm()` on, the first time each simulation or send is asked, the answer is the
 * public node's own "preflight queue full; retry later" and nothing reaches testnet; asked again,
 * it goes through. The app is to ask again by itself (web/src/retry.ts), on its own server and on
 * the passkey kit's.
 */
async function busyRpc(page: Page) {
  const asked = new Set<string>();
  const turned = { simulateTransaction: 0, sendTransaction: 0 };
  let armed = false;
  await page.route((url) => url.href.startsWith(deploy.rpcUrl), async (route) => {
    let call: { id?: unknown; method?: string; params?: unknown } = {};
    try {
      call = JSON.parse(route.request().postData() ?? "{}");
    } catch {
      // not a JSON-RPC call: let it through
    }
    const key = `${call.method} ${JSON.stringify(call.params)}`;
    const first = !asked.has(key);
    asked.add(key);
    if (!armed || !first || !(call.method === "simulateTransaction" || call.method === "sendTransaction")) return route.continue();
    turned[call.method]++;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ jsonrpc: "2.0", id: call.id, error: { code: -32004, message: "preflight queue full; retry later" } }),
    });
  });
  return { arm: () => void (armed = true), turned };
}

/**
 * Waits for `done`, or for the app's own word that testnet's storage price is past what one
 * transaction can pay (web/src/fee.ts). True if it was the price: the step was not sent, the app
 * said why, and the run says so where CI shows it. `npm run rent` reads that price from the chain.
 */
async function tooDear(page: Page, done: Locator, what: string, timeout: number): Promise<boolean> {
  const said = /Testnet asks (\d+) XLM/;
  const dear = page.locator(".toast.err", { hasText: said });
  // Whatever else the app says went wrong is the reason of this failure: said at once, not lost.
  const wrong = page.locator(".toast.err");
  await expect(done.or(wrong).first(), `${what}: nothing was said`).toBeVisible({ timeout });
  if (!(await wrong.isVisible())) return false;
  if (!(await dear.isVisible())) throw new Error(`${what}: the app said “${(await wrong.textContent())?.trim()}”`);
  const asked = Number(said.exec((await dear.textContent()) ?? "")?.[1]);
  expect(asked).toBeGreaterThan(429);
  const note = `testnet asks ${asked} XLM to store ${what}; one transaction can pay 429 at most, so the app did not send it`;
  test.info().annotations.push({ type: "testnet", description: note });
  console.log(`::warning title=Testnet's storage price::${note}`);
  return true;
}

/** Choose where the ticket's order fills. The choice is offered once the quote is in and the pool
 * can fill the order; without it the order goes to the vault, which is what "Index price" asks for. */
/** Auto-buy is folded to its name until it is asked for: open it, if it is not open. */
async function unfold(card: Locator) {
  const head = card.locator("button.fold");
  await expect(head).toBeVisible({ timeout: 90_000 });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
}

/**
 * An order the pool fills at once. The guard may refuse the prices between the quote and the order: the
 * app says so and stops offering "Now" until the pool takes them again. That is waited for and the order
 * is pressed again. False if it could not be sent: the storage price, or a guard still refusing on chain.
 */
async function swapNow(page: Page, done: Locator, what: string): Promise<boolean> {
  const now = page.locator(".ticket .route button:not([disabled])", { hasText: "Now" });
  for (const until = Date.now() + 240_000; ; ) {
    await page.click(".trade .cta");
    const said = await tooDear(page, done, what, 120_000).then((dear) => (dear ? "dear" : "done"), (e: Error) => e);
    if (typeof said === "string") return said === "done";
    if (!/price sources disagree|Too few sources|No price has moved/.test(said.message)) throw said;
    await expect(page.locator(".toast.err")).toHaveCount(0, { timeout: 30_000 });
    if (Date.now() < until && await now.waitFor({ timeout: until - Date.now() }).then(() => true, () => false)) { await now.click(); continue; }
    const n = await navInfo();
    expect(n.state === 0 && !n.tradable, `${said.message}, though the guard on chain has a price`).toBe(true);
    test.info().annotations.push({ type: "guard", description: said.message });
    return false;
  }
}

async function fillAt(page: Page, where: "Now" | "At the next price") {
  await expect(page.locator(".ticket .quote")).toHaveText(/^≈ \d/, { timeout: 30_000 });
  const choice = page.locator(".ticket .route button", { hasText: where });
  // The row is always there on a token that has a pool; Instant can be pressed once the pool has an answer.
  if (where === "Now") await expect(choice).toBeEnabled({ timeout: 30_000 });
  else if (!(await choice.count())) return;
  await choice.click();
  await expect(choice).toHaveAttribute("aria-pressed", "true");
}

async function navInfo(id: string = deploy.contracts.vault) {
  const vault = await contract.Client.from({ contractId: id, networkPassphrase: deploy.passphrase, rpcUrl: deploy.rpcUrl });
  return ((await (vault as any).nav_info()).result) as { tradable: boolean; state: number; blocked_by: number };
}
const vaultOf = (symbol: string) => products.products.find((x) => x.symbol === symbol)!.vault;

/**
 * An open order ends one of two ways: filled, while the guard has a price for its vault, or taken
 * back by its owner, while it has none. Which one is the market's to say and can change within
 * minutes (the clock says open and one stock has had no fresh price, late on a thin night), so the
 * test does not predict it: it waits for the fill while the vault can fill, cancels while it
 * cannot, and answers what happened.
 */
async function ended(page: Page, vault: string, timeout = 360_000): Promise<"filled" | "cancelled"> {
  const [filled, order] = [page.locator(".filled"), page.locator(".order")];
  const until = Date.now() + timeout;
  let asked = false;
  for (;;) {
    if (await filled.count()) return "filled";
    if (!(await order.count())) {
      // Gone: by the fill, whose notice may still be on its way, unless the test took it back.
      if (!asked) await filled.waitFor({ timeout: 30_000 }).catch(() => {});
      return (await filled.count()) ? "filled" : "cancelled";
    }
    if (Date.now() > until) throw new Error("an order was neither filled nor could be cancelled");
    if ((await navInfo(vault)).tradable) {
      await filled.waitFor({ timeout: 45_000 }).catch(() => {});
      continue;
    }
    // No price for it now. The vault lets go of the order, unless a price has just arrived.
    asked = true;
    if (!(await order.locator(".cancel-yes").count())) await order.locator(".cancel").click({ timeout: 10_000 }).catch(() => {});
    await order.locator(".cancel-yes").click({ timeout: 10_000 }).catch(() => {});
    await expect(order).toHaveCount(0, { timeout: 90_000 }).catch(() => {});
  }
}

/**
 * The orders of a basket of one's own end each its own way, a stock's vault at a time. The test
 * waits for them to fill, and where some are still open it presses the ticket's Cancel, which
 * takes back those their vaults let go of. Answers whether all of them filled.
 */
async function mixEnded(page: Page, timeout = 420_000): Promise<boolean> {
  const open = page.locator(".mx-open");
  const until = Date.now() + timeout;
  let whole = true;
  for (;;) {
    if (await expect(open).toHaveCount(0, { timeout: 90_000 }).then(() => true, () => false)) return whole;
    if (Date.now() > until) throw new Error("a basket's orders were neither filled nor could be cancelled");
    whole = false;
    await page.click(".ticket .mx-cancel", { timeout: 10_000 }).catch(() => {});
    await page.locator(".toast").first().waitFor({ timeout: 120_000 }).catch(() => {});
  }
}

const TRADE = process.env.E2E_TRADE !== "0";
const TRADE_SKIP = "E2E_TRADE=0: no orders on the shared testnet vault";

/** The menu: Trade, Portfolio, Earn, Prices. */
const tab = (page: Page, name: string) => page.click(`.tabs button:has-text("${name}")`);

test("every tab renders from the contracts", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./#market");
  const inside = page.locator('section[aria-label="Inside Magnificent 7"]');
  await expect(inside.locator(".stock")).toHaveCount(7, { timeout: 60_000 });
  await expect(page.locator(".onboard .cta")).toBeVisible();
  // What is inside and by how much: a piece of the bar and a share for each stock, the vault's own
  // figures, adding up to the whole; and each stock under its company's mark.
  await expect(inside.locator(".mix i")).toHaveCount(7);
  const shares = await inside.locator(".stock-w").allTextContents();
  expect(shares.every((s) => /^\d+\.\d\d%$/.test(s)), shares.join(" ")).toBe(true);
  expect(Math.abs(shares.reduce((a, s) => a + parseFloat(s), 0) - 100)).toBeLessThan(0.06);
  await expect(inside.locator(".stock .logo svg")).toHaveCount(7);
  // A buy, drawn as it divides: a line to each of the seven, and under each the dollars that follow it.
  await expect(page.locator(".ticket .split > svg path:not(.ray)")).toHaveCount(7);
  await expect(page.locator(".ticket .split li b").first()).toHaveText(/^\$\d+\.\d\d$/);
  // The chart is one line: no hatched bands, no rule across it.
  await expect(page.locator(".mk-hero .chart :is(.shade, .launch)")).toHaveCount(0);
  const stock = page.locator('.stocks-wrap .stock[data-sym="NVDA"]');
  await stock.click();
  await expect(page.locator("h1.mk-asset-name")).toHaveText("NVIDIA · NVDA");
  // Under its chart, the baskets it is in: the index and those a guard prices, then the demo's.
  await expect(page.locator('section[aria-label="Baskets with NVIDIA"] .at-card b')).toContainText(["Magnificent 7", "AI 4", "Mag 7 + Bitcoin"]);
  // A stock's page says in one line whether the guard has its price; the sources behind it are
  // the Prices tab's, which that line opens. No block of figures repeats them here.
  await expect(page.locator(".mk-status")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".mk-stats")).toHaveCount(0);
  // Nothing in small print beside the figures: no sub-line under the name, no legend. One stock does not divide.
  await expect(page.locator(".mk :is(.mk-id small, .legend, .fan, .index-name span, .split, .stock-w)")).toHaveCount(0);
  // A stock's page trades that stock's own token, from a vault of its own.
  await expect(page.locator(".ticket .trade-name")).toHaveText(/sNVDA/, { timeout: 30_000 });
  // It has a pool of its own too, so the row that says where the order fills is there as on sMAG7's.
  await expect(page.locator(".ticket .route-row")).toBeVisible();
  await page.getByRole("button", { name: "Back to baskets" }).click();
  await expect(page.locator("h1.mk-asset-name")).toHaveCount(0);
  await expect(page.locator(".ticket .trade-name")).toHaveText(/sMAG7/);
  // The baskets are one line, each of them priced by a guard: the index first, one's own before them
  // all, and every token, the demo's too, behind the last button.
  const baskets = page.locator('nav[aria-label="Baskets"] .bk-chip:not(.own)');
  await expect(baskets).toHaveCount(7);
  const demos = new Set(demo.tokens.map((t) => t.symbol.slice(1)));
  expect((await baskets.evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.sym!))).filter((s) => demos.has(s))).toEqual([]);
  await expect(baskets.first()).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".bk-chip.own b")).toHaveText("Make a basket");
  await expect(page.locator('.bk-chip[data-sym="COIN3"] small')).toHaveText(/^[+−]?\d+\.\d\d%$/, { timeout: 60_000 });
  const cloud = page.locator('.bk-chip[data-sym="CLOUD3"]');
  await cloud.click();
  await expect(page).toHaveURL(/#market\/CLOUD3$/);
  await expect(page.locator("h1.mk-asset-name")).toHaveText("Cloud 3 · sCLOUD3");
  await expect(page.locator(".ticket .trade-name")).toHaveText(/sCLOUD3/, { timeout: 30_000 });
  await expect(page.locator(".mk-price")).toHaveText(/^\$\d+\.\d\d$/, { timeout: 30_000 });
  await expect(page.locator('section[aria-label="Inside Cloud 3"] .stock')).toHaveCount(3);
  await expect(page.locator('section[aria-label="Inside Cloud 3"] .stock-w')).toHaveText([/^3\d\.\d\d%$/, /^3\d\.\d\d%$/, /^3\d\.\d\d%$/], { timeout: 30_000 });
  // Auto-buy is an account's: a visitor sees the ticket alone.
  await expect(page.locator(".card.ab")).toHaveCount(0);
  await expect(page.locator(".ticket .split > svg path:not(.ray)")).toHaveCount(3);
  // From a basket to one's own: its stocks in equal shares to begin with, beside everything else that
  // can go in, on one screen. The last one picked is on top of the glass. The shares keep adding up to
  // the whole as one of them is changed: by typing it, by its plus, or by dragging its layer. A visitor
  // is asked to sign in to keep it.
  await page.locator('section[aria-label="Inside Cloud 3"] .mk-tool').click();
  await expect(page).toHaveURL(/#market\/PICK$/);
  const mixed = page.locator(".mb-pct input");
  const parted = async () => (await mixed.evaluateAll((all) => all.map((x) => (x as HTMLInputElement).value))).join(" ");
  await expect.poll(parted).toBe("33 33 34");
  await expect(page.locator(".mb-asset.on")).toHaveCount(3);
  await page.click('.mb-asset[data-sym="BTC"]');
  await expect.poll(parted).toBe("25 25 25 25");
  await expect(page.locator(".mb-row").first()).toHaveAttribute("data-sym", "BTC");
  await mixed.first().focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("PageDown");
  await expect.poll(parted).toBe("10 30 30 30");
  await mixed.first().fill("40");
  await mixed.first().press("Enter");
  await expect.poll(parted).toBe("40 20 20 20");
  await page.click('.mb-row[data-sym="BTC"] button[aria-label="More Bitcoin"]');
  await expect(mixed.first()).toHaveValue("41");
  await page.waitForTimeout(1500);
  const layer = (await page.locator('.mb-row[data-sym="BTC"] .tk-row').boundingBox())!;
  await page.mouse.move(layer.x + layer.width / 2, layer.y + layer.height / 2);
  await page.mouse.down();
  await page.mouse.move(layer.x + layer.width / 2, layer.y + layer.height / 2 - 90, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Number(await mixed.first().inputValue())).toBeGreaterThan(50);
  expect((await parted()).split(" ").reduce((a, s) => a + Number(s), 0)).toBe(100);
  await page.click('button[aria-label="Make equal"]');
  await expect.poll(parted).toBe("25 25 25 25");
  await expect(page.locator(".mb-moved")).toHaveText(/^[+−]?\d+\.\d\d% 1M$/, { timeout: 60_000 });
  await expect(page.locator(".mb-foot .onboard .cta")).toBeVisible();
  // Nothing on the page is past the screen: the list scrolls, the page does not.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  await page.goto("./#market/CLOUD3");
  await expect(page.locator("h1.mk-asset-name")).toHaveText("Cloud 3 · sCLOUD3");
  await page.locator('.bk-chip[data-sym="MAG7"]').click();
  await expect(page.locator('section[aria-label="Inside Magnificent 7"] .stock')).toHaveCount(7);
  // Every token on one page. The demo's say they are, there and on their own pages: what prices them
  // is our key's copy of Binance and not the guard.
  await page.click(".bk-all");
  await expect(page).toHaveURL(/#market\/ALL$/);
  const tokens = 1 + products.products.length + demo.tokens.length + coins.tokens.length;
  await expect(page.locator(".at-group h2")).toHaveText(["Baskets", "Stocks", "Coins"]);
  await expect(page.locator(".at-tile")).toHaveCount(36);
  // Three stand over the rest as cards, the coins among them, each with its price.
  await expect(page.locator(".at-big strong")).toHaveText(Array(3).fill(/^\$\d+\.\d\d$/), { timeout: 60_000 });
  await page.click('.at-head .seg button:has-text("Coins")');
  await expect(page).toHaveURL(/#market\/ALL\/coins$/);
  await expect(page.locator(".at-tile")).toHaveCount(coins.tokens.filter((t) => t.components.length === 1).length);
  // Bitcoin is on the guard over Stellar's own oracles; Solana's price is our key's copy, and says so.
  await expect(page.locator('.at-tile[data-sym="BTC"] .at-px b')).toHaveText(/^\$[\d,]+\.\d\d$/, { timeout: 60_000 });
  await expect(page.locator('.at-tile[data-sym="BTC"] .demo-tag')).toHaveCount(0);
  await expect(page.locator('.at-tile[data-sym="SOL"] .demo-tag')).toHaveText("Demo");
  let every = 0;
  for (const kind of ["Baskets", "Stocks", "Coins"]) {
    await page.click(`.at-head .seg button:has-text("${kind}")`);
    await expect(page.locator(".at-group h2")).toHaveText([kind]);
    every += await page.locator(".at-tile").count();
  }
  expect(every).toBe(tokens);
  // The same tokens as a map: a cell for each stock and coin, by what it did over the week.
  await page.click('.at-head .seg button:has-text("All")');
  await page.click('.at-view button[aria-label="Map of the week"]');
  await expect(page.locator(".ht button").first()).toBeVisible({ timeout: 30_000 });
  await page.click('.at-view button[aria-label="Cards"]');
  await page.fill('input[aria-label="Search tokens"]', "palantir");
  // The stock, and the baskets that hold it.
  await expect(page.locator(".at-tile .at-who b")).toHaveText(["AI 8", "Data 3", "Palantir"]);
  await page.click('.at-tile[data-sym="PLTR"]');
  await expect(page.locator("h1.mk-asset-name")).toHaveText("Palantir · sPLTR");
  await expect(page.locator(".mk-id .demo-tag")).toHaveText("Demo · Binance price, unchecked");
  await expect(page.locator(".mk-price")).toHaveText(/^\$[\d,]+\.\d\d$/, { timeout: 60_000 });
  await expect(page.locator(".mk-side .ticket")).toBeVisible();
  // The basket begun above is still there, over a reload, and is put down for another. Twelve is the
  // most, and a thirteenth changes nothing.
  await page.goto("./#market/ALL");
  await page.reload();
  await page.click('.at-make:has-text("Finish my basket")');
  await expect(page.locator(".mb-asset")).toHaveCount(7 + [...demo.tokens, ...coins.tokens].filter((t) => t.components.length === 1).length);
  await expect(page.locator(".mb-asset.on")).toHaveCount(4);
  await page.click('.mb-acts button:has-text("Clear")');
  await expect(page.locator(".mb-foot .cta")).toHaveText("Pick 2 or more");
  await expect(page.locator(".mb-foot .cta")).toBeDisabled();
  // What it starts from holds nothing of the demo's; one of the demo's put into it says so.
  await expect(page.locator(".mb-start button")).toHaveCount(6);
  await page.click('.mb-start button:has-text("Mag 7 + Bitcoin")');
  await expect(page.locator(".mb-row")).toHaveCount(8);
  await expect(page.locator(".tk > .demo-tag")).toHaveCount(0);
  await page.click('.mb-asset[data-sym="COST"]');
  await expect(page.locator(".mb-row")).toHaveCount(9);
  await expect(page.locator(".tk > .demo-tag")).toHaveText("Demo");
  await page.click('.mb-acts button:has-text("Clear")');
  const twelve = ["PLTR", "NVDA", "BTC", "AMD", "COIN", "NFLX", "ETH", "LLY", "JPM", "AAPL", "SOL", "XLM"];
  for (const s of twelve) await page.click(`.mb-asset[data-sym="${s}"]`);
  await expect(page.locator(".mb-full")).toHaveText("Basket full · 12 of 12");
  await page.locator('.mb-asset[data-sym="COST"]').click({ force: true });
  await expect(page.locator(".mb-row")).toHaveCount(12);
  expect((await parted()).split(" ").reduce((a, s) => a + Number(s), 0)).toBe(100);
  await page.click('.mb-out[aria-label="Remove Stellar"]');
  await expect(page.locator(".mb-row")).toHaveCount(11);
  // Found by its name, by its name in Korean, half typed, in the other layout, or misspelt.
  const find = page.locator('input[aria-label="Search stocks and coins"]');
  for (const [typed, sym] of [["nvid", "NVDA"], ["엔비", "NVDA"], ["ㅂㅌㅋㅇ", "BTC"], ["dovmf", "AAPL"], ["palentir", "PLTR"]] as const) {
    await find.fill(typed);
    await expect(page.locator(".mb-asset").first()).toHaveAttribute("data-sym", sym);
  }
  await find.fill("nothing like it");
  await expect(page.locator(".mb-none b")).toHaveText("No match for “nothing like it”");
  await page.click('.mb-none button:has-text("Show all")');
  await page.click('.mb-pills button:has-text("Coins")');
  await expect(page.locator(".mb-asset")).toHaveCount(12);
  await find.fill("costco");
  await page.keyboard.press("Enter");
  await expect(page.locator(".mb-row").first()).toHaveAttribute("data-sym", "COST");
  await page.click('.mb-out[aria-label="Remove Costco"]');
  // And from a stock's own page.
  await page.goto("./#market/COST");
  await page.click('.to-basket:has-text("Add to my basket")', { timeout: 30_000 });
  await expect(page.locator(".mb-row").first()).toHaveAttribute("data-sym", "COST");

  await tab(page, "Prices");
  await expect(page.locator(".gaps.prices .gap-row")).toHaveCount(7);
  await expect(page.locator(".gaps.prices .gap-row > span").nth(0)).toHaveText(/^\$\d/, { timeout: 30_000 });
  // The two prices of each stock are drawn on one line, and the day's hours as a dial.
  await expect(page.locator(".gaps.prices .gap-row .pr")).toHaveCount(7);
  await expect(page.locator(".dd")).toHaveAttribute("aria-label", /^\d\d:\d\d in New York: \w+/);
  // The table names the two sources the guard compared. Binance agrees off-hours; in regular hours
  // it is Arbitrum, or Coinbase when Arbitrum's price is the one in use.
  await expect(page.locator(".gap-labels span")).toHaveText(["Stock", /^(Coinbase|Arbitrum|Binance)$/, /^(Binance|Arbitrum|Coinbase)$/, "Gap"], { timeout: 30_000 });
  await expect(page.locator(".hero-word")).toBeVisible();
  // The coins beside them, from the guard over the oracles Stellar already has.
  await page.click('.gd-kinds button:has-text("Coins")');
  await expect(page.locator(".gaps.prices .gap-sym")).toHaveText([/Bitcoin/, /Ethereum/, /Stellar/]);
  await expect(page.locator(".gaps.prices .gap-row > span").first()).toHaveText(/^\$[\d,]+\.\d\d$/, { timeout: 30_000 });
  await page.click('.gd-kinds button:has-text("Stocks")');
  await expect(page.locator(".cal-grid:not(.skel)")).toBeVisible({ timeout: 30_000 });
  // The page says nothing in small print: no captions, notes or legends beside the figures.
  await expect(page.locator(".guard-tab :is(.gd-sub, .gd-note, .gd-under, .legend)")).toHaveCount(0);
  // What can be checked is one step away, on a page of its own.
  await page.click('.gd-acts a:has-text("Check it yourself")');
  await expect(page.locator(".gd-proofs h1")).toHaveText("Check it yourself");
  await expect(page.locator(".gd-blend dd").nth(1)).toHaveText(/^\$/, { timeout: 30_000 });
  await expect(page.locator(".proof li")).toHaveCount(scenarios.steps.length);
  // Every price on Stellar against Chainlink's own contracts, read by this browser.
  await page.locator("#g-proof").scrollIntoViewIfNeeded();
  await expect(page.locator("#g-proof [role=status]")).toContainText(/^(\d+)\/\1 match Chainlink/, { timeout: 60_000 });
  await expect(page.locator(".ev-list li")).toHaveCount(9);
  // One cent more than what the nodes signed: the feed contract says so, not this page.
  const forge = page.locator(".gd-forge .fg");
  await forge.getByRole("button", { name: /As signed/ }).click();
  await expect(forge.locator(".rp-verdict b")).toHaveText("Accepted", { timeout: 30_000 });
  await forge.getByRole("button", { name: /One cent more/ }).click();
  await expect(forge.locator(".rp-verdict")).toContainText("the nodes did not sign this price", { timeout: 30_000 });
  await page.click(".gd-back");
  await expect(page.locator(".gd-proofs")).toHaveCount(0);

  // Developers is a page of its own, reached from the foot of every page.
  await page.click('footer.foot a:has-text("Developers")');
  await expect(page.locator(".code")).toHaveCount(3);
  // The strict guard first: what a lender with real money asks.
  await expect(page.locator(".bd-id code").first()).toHaveText(deploy.contracts.strictGuard);
  await expect(page.locator(".bd-id code").nth(1)).toHaveText(deploy.contracts.guard);
  // Each guard's name in Stellar Registry leads to it, and it runs the code published there.
  await expect(page.locator(".bd-id .vf.ok")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator(".bd-id .vf.ok").first()).toHaveAttribute("aria-label", "Source verified · f7d79f0");
  await expect(page.locator(".bd-id code").nth(2)).toHaveText(/^npm install https:.*\.tgz$/);
  // The loan a visitor can run is on the strict pool, and says first whether Blend has a price.
  await expect(page.locator("#b-loan")).toHaveAttribute("data-price", /^(yes|no)$/, { timeout: 30_000 });
  await expect(page.locator("#b-loan .bd-price")).toHaveText(/^(Price now · \$\d|No price now · The strict pool will refuse)/);
  await expect(page.locator("#b-loan a.text-link")).toHaveAttribute("href", new RegExp(blend.strict.pool + "$"));

  await tab(page, "Earn");
  // Earn opens on the lending pool, one card with both of its sides, and every liquidity pool under
  // it: one for each token, the largest first.
  const way = (name: string) => page.locator(".ev-one .ev-go", { hasText: name });
  await expect(page.locator(".ev-one .ev-go")).toHaveText(["Borrow", "Lend"]);
  await expect(page.locator(".ev-ways > span")).toHaveText([/^(under )?\d+\.\d+% paid a year$/, /^(under )?\d+\.\d+% earned a year$/], { timeout: 60_000 });
  const pools = page.locator(".pls li a");
  await expect(page.locator(".pls")).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  await expect(pools).toHaveCount(8);
  await page.click(".pls-more");
  await expect(pools).toHaveCount(1 + morePools.pools.length);
  const sizes = (await page.locator(".pls-size b").allTextContents()).map((x) => Number(x.replace(/[$,]/g, "")));
  expect(sizes.every((x) => x > 0), sizes.join(" ")).toBe(true);
  expect(sizes, "the largest first").toEqual([...sizes].sort((a, b) => b - a));
  // Borrowing: the pool's figures and every token it takes, before there is an account to borrow with.
  await way("Borrow").click();
  await expect(page).toHaveURL(/#pool\/borrow$/);
  await expect(page.locator(".pl-head h1")).toHaveText("Borrow and lend");
  await expect(page.locator(".facts dt")).toHaveText(["Borrowers pay a year", "Lenders earn a year", "Lent to the pool", "Borrowed from it"]);
  await expect(page.locator(".facts dd")).toHaveText([/^(under )?\d+\.\d+%$/, /^(under )?\d+\.\d+%$/, /^\$[\d,]+$/, /^\$[\d,]+$/], { timeout: 30_000 });
  await expect(page.locator(".ld-sum dd").first()).toHaveText("47.5% of their worth");
  await expect(page.locator(".bw-list li")).toHaveCount(10);
  // Each with its price, or with the words that it has none: one quiet stock leaves the index without.
  await expect(page.locator(".bw-list li b:last-child")).toHaveText(Array(10).fill(/^(\$[\d,]+\.\d\d|No price now)$/), { timeout: 60_000 });
  await expect(page.locator(".pl-start .cta")).toHaveText("Sign in with passkey");
  // Lending is the same page's other side: the rate at any use of the pool, what stands behind the
  // loans, and an amount one can type before there is an account.
  await page.click('.ln-turn button:has-text("Lend")');
  await expect(page).toHaveURL(/#pool\/lend$/);
  const curve = page.locator(".rc [role=slider]");
  await expect(curve).toHaveAttribute("aria-valuetext", /^Now · /);
  await curve.focus();
  await page.keyboard.press("PageUp");
  await expect(curve).toHaveAttribute("aria-valuetext", /^\d+% borrowed · \d+\.\d+%$/);
  await expect(page.locator(".bk-sum")).toHaveText(/^\$[\d,]+$/, { timeout: 30_000 });
  await page.fill('input[aria-label="USDC to supply"]', "5000");
  await expect(page.locator(".ld-sum dd")).toHaveText(/^(under )?\$\d+\.\d\d$/);
  await expect(page.locator(".pl-start .cta")).toHaveText("Sign in with passkey");
  await page.click(".pl-back");
  // Liquidity opens on the grid one stacks it on: a column of blocks a bin, twenty each side of the
  // price, over what the pool holds there. There is no mode to choose first.
  await page.click(".pls-more");
  await page.click('.pls a[href="#pool/liquidity/NVDA"]');
  await expect(page.locator(".pl-head h1")).toHaveText("sNVDA / USDC");
  await expect(page.locator(".pp header b")).toHaveText(/^\$\d+\.\d\d$/, { timeout: 60_000 });
  await expect(page.locator(".lq-field.tok span")).toHaveText("sNVDA");
  await page.click(".pl-back");
  await page.click('.pls a[href="#pool/liquidity/MAG7"]');
  await expect(page).toHaveURL(/#pool\/liquidity\/MAG7$/);
  // Over the grid, the token's price over time with a line at each end of the grid's range.
  await expect(page.locator(".pp .chart svg .band")).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator(".lq-grid .pill text")).toHaveText(/^Pool \$\d+\.\d\d$/, { timeout: 30_000 });
  const columns = page.locator(".lq-grid .key");
  await expect(columns).toHaveCount(40);
  await expect(page.locator(".lq-grid .on")).toHaveCount(200);
  const box = (await page.locator(".lq-grid").boundingBox())!;
  expect(box.width).toBeGreaterThan(1000);
  expect(Math.round(box.height)).toBeGreaterThanOrEqual(480);
  // The pool's figures over it; a column says what it is when pointed at.
  await expect(page.locator(".facts dd")).toHaveText([/^\$[\d,]+$/, /^\$[\d,]+$/, /^(<\$0\.01|\$[\d,]+\.\d\d)$/, /^\$\d+\.\d\d$/, /^0\.[13]0%$/], { timeout: 30_000 });
  await page.fill('input[aria-label="USDC to add"]', "100");
  await columns.nth(10).hover();
  await expect(page.locator(".lq-tip > b")).toHaveText(/^\$\d+\.\d\d$/);
  await expect(page.locator(".lq-tip dl")).toContainText("You add$5.00");
  await expect(page.locator(".lq-sum")).toContainText("You add$100.00");
  // Pressing a block fills its column to it; dragging draws across the columns; a shape starts over.
  const first = (await columns.first().boundingBox())!;
  await page.mouse.click(first.x + first.width / 2, first.y + 3);
  await expect(columns.first()).toHaveAttribute("aria-valuenow", "10");
  await page.mouse.move(first.x + first.width / 2, first.y + first.height * 0.75);
  await page.mouse.down();
  await page.mouse.move(first.x + first.width * 5.5, first.y + first.height * 0.75, { steps: 4 });
  await page.mouse.up();
  for (const n of [1, 3, 5]) await expect(columns.nth(n)).toHaveAttribute("aria-valuenow", "3");
  await expect(page.locator('.lq-shapes button[aria-pressed="true"]')).toHaveText("Custom");
  await page.click('.lq-shapes button:has-text("Curve")');
  // Custom by its button: one block a column to draw on, and the grid says how.
  await page.click('.lq-shapes button:has-text("Custom")');
  await expect(page.locator(".lq-hint")).toHaveText("Drag to draw");
  await expect(page.locator(".lq-grid .on")).toHaveCount(40);
  // Where the column is now: the page may have scrolled to reach the button.
  const again = (await columns.first().boundingBox())!;
  await page.mouse.click(again.x + again.width / 2, again.y + 3);
  await expect(page.locator(".lq-hint")).toHaveCount(0);
  await page.click('.lq-shapes button:has-text("Curve")');
  await expect(columns.nth(19)).toHaveAttribute("aria-valuenow", "10");
  await expect(columns.first()).toHaveAttribute("aria-valuenow", "1");
  await page.click('.lq-reach button:has-text("±3%")');
  await expect(columns).toHaveCount(60);
  await expect(page.locator(".pl-start .cta")).toHaveText("Sign in with passkey");
  await page.click(".pl-back");
  // A vault is no way to earn here; the page of one is only for taking out what was put in earlier.
  await expect(page.locator('main a[href*="#pool/vault"]')).toHaveCount(0);
  await page.goto("./#pool/vault/CLOUD3");
  await expect(page.locator(".pl-head h1")).toHaveText("sCLOUD3 vault");
  await expect(page.locator(".pl-price b")).toHaveText(/^[+−]?\d+\.\d\d%$/, { timeout: 30_000 });
  await expect(page.locator(".pl-limit > b")).toHaveText(/^\$[\d,]+(\.\d\d)?$/);
  await expect(page.locator(".pl-why li")).toHaveText(["Loses when sCLOUD3 rises", "Gains when sCLOUD3 falls"]);
  await expect(page.getByText("Deposit", { exact: true })).toHaveCount(0);
  await page.click(".pl-back");
  await expect(page).toHaveURL(/#portfolio$/);

  await tab(page, "Portfolio");
  await expect(page.locator(".onboard .cta")).toBeVisible();
  // A public node that is busy is not a fault of the page: the next one in the list answers.
  expect(errors.filter((e) => !/429|50\d|CORS|ERR_FAILED/.test(e))).toEqual([]);
});

test("a new passkey account gets USDC, buys, borrows on Blend and repays, or cancels while it cannot fill", async ({ page, context }) => {
  test.skip(!TRADE, TRADE_SKIP);
  test.setTimeout(10 * 60_000);
  const errors = watchErrors(page);
  const busy = await busyRpc(page);
  // A virtual authenticator stands in for Face ID / Touch ID.
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  await page.goto("./#market");
  await page.click(".onboard .cta");
  await expect(page.locator(".trade")).toBeVisible({ timeout: 180_000 });
  await expect(page.locator(".hold-total")).toHaveText("$1,000.00", { timeout: 30_000 });
  // From here on every simulation and every send is turned away once before it is answered: the
  // order, the loan and the repayment all go through a busy RPC. Not before: creating the account
  // simulates, sends and waits through a client the passkey kit makes inside, which the app cannot reach.
  busy.arm();

  // An order to the vault, at the index's price (the pool's instant fill is the wallet test's).
  await page.click('.presets button:has-text("$25")');
  await fillAt(page, "At the next price");
  await page.click(".trade .cta");
  if (await tooDear(page, page.locator(".order"), "an order", 120_000)) {
    await expect(page.locator(".hold-total")).toHaveText("$1,000.00");
    return;
  }

  if ((await ended(page, deploy.contracts.vault)) === "filled") {
    await page.click(".filled");
    await tab(page, "Portfolio");
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Bought sMAG7", { timeout: 60_000 });
    // The account is one glass: its cash and its sMAG7, a layer each. The index opens into the seven
    // stocks it follows, and the way back is beside the account's value.
    const layer = page.locator(".pg .gl-row");
    await expect(page.locator('.pg .gl-row[data-id="cash"] .gl-end')).toHaveText(/^\$\d{3}\.\d\d$/);
    await page.locator('.pg .gl-row[data-id="MAG7"]').click();
    await expect(layer).toHaveCount(7);
    await expect(page.locator('.pg a.gl-row[data-id="MAG7/NVDA"]')).toHaveAttribute("href", "#market/NVDA");
    await page.getByRole("button", { name: "Back from Magnificent 7" }).click();
    await expect(layer).toHaveCount(2);
    // Borrow against the sMAG7, on the pool that lends the app's own dollar: the loan arrives as
    // cash, one debt with the sMAG7 behind it. Then repay and take the sMAG7 back. Blend lends
    // only while the guard has a price, so that is asked first.
    const lends = (await navInfo()).tradable;
    if (lends) await page.click(".borrow .borrow-go");
    if (lends && !(await tooDear(page, page.locator(".toast", { hasText: "Borrowed" }), "a new loan on Blend", 120_000))) {
      await expect(page.locator(".acts li .act-main b").nth(1)).toHaveText("Locked for loan", { timeout: 60_000 });
      await expect(page.locator(".acts li .act-main b").first()).toHaveText("From the lending pool");
      await expect(page.locator('.pg .gl-row[data-id="blend"]')).toHaveCount(0);
      await expect(page.locator(".side .borrow .borrow-back b")).toHaveText(/^\d+\.\d{4} sMAG7$/, { timeout: 60_000 });
      await page.click('.borrow button:has-text("Repay")');
      await expect(page.locator(".toast")).toContainText("Repaid", { timeout: 120_000 });
      await expect(page.locator(".acts li .act-main b").first()).toHaveText("Back from Blend", { timeout: 60_000 });
    }
  } else {
    await expect(page.locator(".hold-total")).toHaveText("$1,000.00", { timeout: 30_000 });
    await tab(page, "Portfolio");
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Buy cancelled", { timeout: 60_000 });
  }
  // The activity opens on its newest lines; the first of them all is the cash the account began with.
  if (await page.locator(".acts-more").count()) await page.click(".acts-more");
  await expect(page.locator(".acts li .act-main b").last()).toHaveText("Cash added");
  console.log(`busy RPC: ${busy.turned.simulateTransaction} simulations and ${busy.turned.sendTransaction} sends were turned away once and asked again`);
  expect(busy.turned.simulateTransaction).toBeGreaterThan(0);
  expect(busy.turned.sendTransaction).toBeGreaterThan(0);

  // The same account, still by passkey alone, signs the two calls that carry other calls inside
  // them. A standing order: one signature for the order and the allowance it is paid by.
  await page.goto("./#market/AI4");
  const auto = page.locator(".card.ab");
  await unfold(auto);
  await auto.getByRole("button", { name: "$10", exact: true }).click({ timeout: 90_000 });
  await auto.getByRole("button", { name: "× 4", exact: true }).click();
  await expect(auto.locator(".ab-go")).toHaveText("Start · $10 a week");
  await auto.locator(".ab-go").click();
  if (!(await tooDear(page, page.locator(".toast", { hasText: "Auto-buy on" }), "a standing order", 120_000))) {
    await expect(auto.locator(".ab-on")).toHaveText("$10 a week", { timeout: 60_000 });
    await auto.locator(".ab-stop").click({ timeout: 90_000 });
    await expect(page.locator(".toast")).toContainText("Auto-buy off", { timeout: 120_000 });
    await expect(auto.locator(".ab-go")).toBeVisible({ timeout: 60_000 });
  }
  // A basket of its own: one signature for the buy and the order on each of its three stocks' vaults.
  await page.goto("./#market/CLOUD3");
  await page.locator('section[aria-label="Inside Cloud 3"] .mk-tool').click({ timeout: 60_000 });
  // Made and bought from one button: its name, its shares and how much are all on the page.
  await page.locator(".mb-name input").fill("By passkey");
  await page.locator('input[aria-label="Dollars to put in now"]').fill("25");
  await expect(page.locator(".mb-foot .cta")).toHaveText("Buy");
  await page.click(".mb-foot .cta");
  if (!(await tooDear(page, page.locator(".toast", { hasText: "Created" }), "a basket of one's own", 120_000))) {
    await expect(page.locator("h1.mk-asset-name")).toHaveText("By passkey", { timeout: 30_000 });
    if (!(await tooDear(page, page.locator(".toast", { hasText: "Ordered" }), "three orders", 120_000))) {
      await expect(page.locator(".mx-open")).toBeVisible({ timeout: 30_000 });
      if (await mixEnded(page)) await expect(page.locator(".stocks.mine .stock-px b")).toHaveText([/^\$[78]\.\d\d$/, /^\$[78]\.\d\d$/, /^\$[78]\.\d\d$/], { timeout: 60_000 });
    }
  }
  expect(errors).toEqual([]);
});

// Build's "Try the loan", pressed: an account made by the page buys test AAPL and asks the strict
// pool for test USDC, and the next pool when that one refuses. Which one lends depends on the hour, so
// the test asks the strict guard first.
test("the loan runs from Build: by the strict pool while its guard has a price, refused there and lent by the next one without", async ({ page }) => {
  test.skip(!TRADE, TRADE_SKIP);
  const errors = watchErrors(page);
  const read = (contractId: string) => contract.Client.from({ contractId, networkPassphrase: deploy.passphrase, rpcUrl: deploy.rpcUrl }) as Promise<any>;
  await page.goto("./#build/loan");
  const loan = page.locator("#b-loan");
  await expect(loan).toHaveAttribute("data-price", /^(yes|no)$/, { timeout: 60_000 });
  const before = (await (await read(deploy.contracts.strictGuard)).verdict({ assets: [blend.stock.ticker] })).result.reason as number;
  await loan.getByRole("button", { name: "Run on testnet" }).click();

  const rows = loan.locator(".bd-steps li");
  await expect(rows.nth(0).locator("a")).toHaveAttribute("href", /account\/G[A-Z2-7]{55}$/, { timeout: 90_000 });
  await expect(rows.nth(1).locator("a")).toHaveAttribute("href", /tx\/[0-9a-f]{64}$/, { timeout: 90_000 });
  const account = (await rows.nth(0).locator("a").getAttribute("href"))!.split("/").pop()!;
  // The loan itself goes through the storage price like every new entry: see tooDear.
  const dear = loan.locator(".bd-steps li.err", { hasText: /Testnet asks (\d+) XLM/ });
  await expect(rows.nth(2).locator(".bd-done").or(dear).first()).toBeVisible({ timeout: 120_000 });
  if (await dear.isVisible()) {
    const note = `${await dear.textContent()}: the app did not send the loan`;
    test.info().annotations.push({ type: "testnet", description: note });
    console.log(`::warning title=Testnet's storage price::${note}`);
    return;
  }
  const lent = /\bok\b/.test((await rows.nth(2).getAttribute("class")) ?? "");
  const went = lent
    ? `the strict pool lent to ${account}: ${await rows.nth(2).locator("a").getAttribute("href")}`
    : `the strict pool refused ${account} (${(await rows.nth(2).locator(".bd-done").innerText()).replace(/\s+/g, " ")}); the strict guard's reason before the run was ${before}`;
  test.info().annotations.push({ type: "strict loan", description: went });
  console.log(`::notice title=Build's loan on the strict pool::${went}`);
  // With a price before the run, Blend must have lent. Without one it may still have: the loan
  // carries Chainlink's newest reports, which is what a stale feed lacks.
  if (before === 0) expect(lent).toBe(true);
  const positions = async (pool: string) => (await (await read(pool)).get_positions({ address: account })).result as { collateral: Map<number, bigint>; liabilities: Map<number, bigint> };
  const sum = (m: Map<number, bigint>) => [...new Map(m).values()].reduce((a, b) => a + b, 0n);
  // Whoever lent, at any hour one does, was paid back in the next transaction: what was posted stays
  // posted, and of the 100 USDC only the interest of those seconds is still owed.
  const pools = [blend.strict.pool, blend.pool, blend.open.pool];
  let by = 0;
  if (!lent) {
    await expect(rows.nth(2).locator(".bd-done")).toHaveText(/^Refused · no price( · Error \d+ · \w+)?$/);
    const none = await positions(blend.strict.pool);
    expect(sum(none.collateral) + sum(none.liabilities)).toBe(0n);
    for (by = 1; by < 3; by++) {
      await expect(rows.nth(2 + by).locator(".bd-done")).toBeVisible({ timeout: 120_000 });
      if (await rows.nth(2 + by).locator("a").count()) break;
    }
    expect(by).toBeLessThan(3);
  }
  await expect(rows.nth(2 + by).locator("a")).toHaveAttribute("href", /tx\/[0-9a-f]{64}$/);
  await expect(rows.nth(3 + by).locator("a")).toHaveAttribute("href", /tx\/[0-9a-f]{64}$/, { timeout: 120_000 });
  const after = await positions(pools[by]);
  expect(sum(after.collateral)).toBeGreaterThan(0n);
  expect(sum(after.liabilities)).toBeLessThan(100_000n);
  expect(errors.filter((e) => !/429|50\d|CORS|ERR_FAILED/.test(e))).toEqual([]);
});

// Stellar Wallets Kit with Freighter. The extension itself is replaced by a stand-in that answers
// Freighter's page messages (the protocol of @stellar/freighter-api) and signs with a fresh testnet
// key here in the test; everything else (the kit, its wallet picker, the app) is the real thing.
test("a Stellar wallet (Freighter) connects through Stellar Wallets Kit, gets USDC and trades", async ({ page }) => {
  test.skip(!TRADE, TRADE_SKIP);
  // Several fills are waited for, each up to a few minutes on a slow testnet.
  test.setTimeout(10 * 60_000);
  const errors = watchErrors(page);
  // Horizon down for the whole of it, as testnet's was on 28 December: nothing here needs it.
  await page.route((url) => url.href.startsWith(HORIZON), (route) => route.fulfill({ status: 500, contentType: "application/json", body: '{"status":500}' }));
  const kp = Keypair.random();
  await page.exposeFunction("__freighterSign", (xdr: string, passphrase: string) => {
    const tx = TransactionBuilder.fromXDR(xdr, passphrase);
    tx.sign(kp);
    return tx.toXDR();
  });
  await page.addInitScript(
    ({ pk, passphrase }) => {
      (window as any).freighter = true;
      window.addEventListener("message", async (ev) => {
        const d = ev.data;
        if (ev.source !== window || d?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        const reply = (x: object) => window.postMessage({ source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: d.messageId, ...x }, window.location.origin);
        switch (d.type) {
          case "REQUEST_CONNECTION_STATUS":
            return reply({ isConnected: true });
          case "REQUEST_ALLOWED_STATUS":
          case "SET_ALLOWED_STATUS":
            return reply({ isAllowed: true });
          case "REQUEST_ACCESS":
          case "REQUEST_PUBLIC_KEY":
            return reply({ publicKey: pk });
          case "REQUEST_NETWORK":
          case "REQUEST_NETWORK_DETAILS":
            return reply({
              network: "TESTNET",
              networkPassphrase: passphrase,
              networkDetails: { network: "TESTNET", networkName: "Testnet", networkUrl: "https://horizon-testnet.stellar.org", networkPassphrase: passphrase, sorobanRpcUrl: "https://soroban-testnet.stellar.org" },
            });
          case "SUBMIT_TRANSACTION":
            return reply({ signedTransaction: await (window as any).__freighterSign(d.transactionXdr, d.networkPassphrase ?? passphrase), signerAddress: pk });
        }
      });
    },
    { pk: kp.publicKey(), passphrase: deploy.passphrase },
  );

  await page.goto("./#market");
  await page.click('.alt-accounts button:has-text("Wallet")');
  await page.getByText(/^(Freighter|Varial)$/).first().click({ timeout: 30_000 });
  await expect(page.locator(".trade")).toBeVisible({ timeout: 180_000 });
  await expect(page.locator(".hold-total")).toHaveText("$1,000.00", { timeout: 30_000 });
  // The app is on this very wallet: its account menu links the wallet's full address on the explorer.
  await page.click('.acct button[aria-label="Account"]');
  await expect(page.locator('.acct .menu a[href$="/account/' + kp.publicKey() + '"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".acct .menu")).toHaveCount(0);

  await page.click('.presets button:has-text("$25")');
  await fillAt(page, "At the next price");
  await page.click(".trade .cta");
  if (await tooDear(page, page.locator(".order"), "an order", 120_000)) return;
  const first = await ended(page, deploy.contracts.vault);
  if (first === "filled") {
    await page.click(".filled");
    await tab(page, "Portfolio");
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Bought sMAG7", { timeout: 60_000 });
  }

  // The sMAG7 / USDC pool fills the same order at once: around the guard's price while there is
  // one, and on its own while the market is shut. While the market is open and the guard refuses
  // the prices the pool does not trade either, and the ticket does not offer it.
  await tab(page, "Trade");
  await page.click('.presets button:has-text("$25")');
  const before = await navInfo();
  if (await page.locator(".ticket .route button:not([disabled])", { hasText: "Now" }).waitFor({ timeout: 30_000 }).then(() => true, () => false)) {
    await fillAt(page, "Now");
    await expect(page.locator(".trade .cta")).toHaveText("Buy $25.00");
    if (await swapNow(page, page.locator(".toast", { hasText: "Bought" }), "a swap in the pool")) {
      // One more "Bought sMAG7" in the activity: the vault's fill, where there was one, and the pool's.
      await tab(page, "Portfolio");
      await expect(page.locator(".acts li .act-main b", { hasText: "Bought sMAG7" })).toHaveCount(first === "filled" ? 2 : 1, { timeout: 60_000 });
      // And sells the pool as much back: runs that only buy leave it with dollars and nothing to sell.
      await tab(page, "Trade");
      await page.click('.ticket .seg button:has-text("Sell")');
      await page.locator(".ticket .presets button", { hasText: first === "filled" ? "50%" : "All" }).click();
      await page.locator(".ticket .route button:not([disabled])", { hasText: "Now" }).click({ timeout: 30_000 });
      await swapNow(page, page.locator(".toast", { hasText: "Sold" }), "a sale to the pool");
    }
  } else {
    const after = await navInfo();
    const refused = (n: { state: number; tradable: boolean }) => n.state === 0 && !n.tradable;
    expect(refused(before) || refused(after), "the pool was not offered though the guard had a price or the market was shut").toBe(true);
  }

  // Lends dollars: $50 supplied to the pool borrowers borrow from, counted in the account, and taken out again.
  await tab(page, "Earn");
  await page.locator('.ev-go[href="#pool/lend"]').click();
  await page.click('.ld-panel .presets button:has-text("$50")');
  await page.click(".ld-panel .cta");
  if (await tooDear(page, page.locator(".toast", { hasText: "Lent" }), "a supply to the lending pool", 120_000)) return;
  await expect(page.locator(".ld-panel .pl-pos b")).toHaveText(/^\$(50\.00|49\.99)$/, { timeout: 60_000 });
  await tab(page, "Portfolio");
  await expect(page.locator('.pg .gl-row[data-id="lent"] .gl-end')).toHaveText(/^\$(50\.00|49\.99)$/, { timeout: 60_000 });
  await tab(page, "Earn");
  await page.locator('.ev-go[href="#pool/lend"]').click();
  await page.click('.ld-panel .seg button:has-text("Withdraw")');
  await page.click('.ld-panel .presets button:has-text("All")');
  await page.click(".ld-panel .cta");
  await expect(page.locator(".toast")).toContainText("Withdrawn", { timeout: 120_000 });
  await expect(page.locator(".ld-panel .pl-pos")).toHaveCount(0, { timeout: 60_000 });

  // And provides liquidity to it: $20 over the twenty bins under the price, then all of it out.
  await tab(page, "Earn");
  await page.locator('.pls a[href="#pool/liquidity/MAG7"]').click();
  await page.locator('.lq-field input[aria-label="USDC to add"]').fill("20");
  // Dollars only: the token's side of the drawing stands back.
  await expect(page.locator(".lq-grid .tok.quiet")).toHaveCount(20);
  await page.click(".lq-row .cta");
  if (!(await tooDear(page, page.locator(".toast", { hasText: "Added" }), "liquidity in twenty bins", 120_000))) {
    await expect(page.locator(".lq-mine > b")).toHaveText("$20.00", { timeout: 30_000 });
    await expect(page.locator(".lq-parts div", { has: page.getByText("Bins", { exact: true }) }).locator("dd")).toHaveText("20");
    await expect(page.locator(".toast")).toHaveCount(0, { timeout: 30_000 });
    await page.click('.lq-tools .seg button:has-text("Remove")');
    await expect(page.locator(".lq-grid.still .usd .on").first()).toBeVisible();
    await page.click(".lq-row .cta");
    await expect(page.locator(".toast")).toContainText("Removed", { timeout: 120_000 });
    await expect(page.locator(".lq-mine")).toHaveCount(0, { timeout: 30_000 });
  }

  // A single stock's token, from its own page and its own vault: filled while the market trades,
  // cancelled while it does not.
  await page.goto("./#market/NVDA");
  await expect(page.locator(".ticket .trade-name")).toHaveText(/sNVDA/, { timeout: 60_000 });
  await page.click('.presets button:has-text("$25")');
  await expect(page.locator(".ticket .quote")).toHaveText(/^≈ \d+\.\d{4} sNVDA$/, { timeout: 30_000 });
  await fillAt(page, "At the next price");
  await page.click(".trade .cta");
  if (await tooDear(page, page.locator(".order, .filled").first(), "an order", 120_000)) return;
  if ((await ended(page, vaultOf("sNVDA"))) === "filled") {
    await expect(page.locator(".filled")).toContainText("sNVDA");
    await page.click(".filled");
    await tab(page, "Portfolio");
    await expect(page.locator('.pg .gl-row[data-id="NVDA"] .gl-name')).toHaveText("NVIDIA", { timeout: 60_000 });
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Bought sNVDA", { timeout: 60_000 });
    // And borrows against it from its page: Blend prices it through the router and its own NavFeed,
    // so it lends only while the guard has a price for the stock.
    await page.goto("./#market/NVDA");
    const lends = (await navInfo(vaultOf("sNVDA"))).tradable;
    if (lends) await page.click(".mk-side .borrow .borrow-go:not([disabled])", { timeout: 90_000 });
    if (lends && !(await tooDear(page, page.locator(".toast", { hasText: "Borrowed" }), "a new loan on Blend", 120_000))) {
      await expect(page.locator(".mk-side .borrow .borrow-back b")).toHaveText(/^\d+\.\d{4} sNVDA$/, { timeout: 60_000 });
      await tab(page, "Portfolio");
      await expect(page.locator('.pg .gl-row[data-id="NVDA"] .gl-name')).toHaveText("NVIDIA", { timeout: 60_000 });
      // What is owed and what backs it, as Blend has them: the token posted, and the loan against its limit.
      const loan = page.locator(".side .borrow");
      await expect(loan.locator(".fold-num")).toHaveText(/^\$\d+\.\d\d$/, { timeout: 90_000 });
      await expect(loan.locator(".borrow-back b")).toHaveText(/^\d+\.\d{4} sNVDA$/);
      await expect(loan.locator("dt")).toHaveText(["Limit", "Interest"]);
    }
  }

  // Auto-buy on a basket: one signature starts a standing order and sets the allowance it is paid
  // by. The page then shows it on, and the Portfolio lists it; one more signature stops it.
  await page.goto("./#market/AI4");
  const auto = page.locator(".card.ab");
  await unfold(auto);
  await auto.getByRole("button", { name: "$10", exact: true }).click({ timeout: 90_000 });
  await auto.getByRole("button", { name: "Week", exact: true }).click();
  await auto.getByRole("button", { name: "× 4", exact: true }).click();
  await expect(auto.locator(".ab-go")).toHaveText("Start · $10 a week");
  await auto.locator(".ab-go").click();
  if (await tooDear(page, page.locator(".toast", { hasText: "Auto-buy on" }), "a standing order", 120_000)) return;
  await expect(auto.locator(".ab-on")).toHaveText("$10 a week", { timeout: 60_000 });
  await expect(auto.locator(".ab-kv dt")).toContainText(["Next", "Left", "Bought", "Spent"]);
  await tab(page, "Portfolio");
  await expect(page.locator(".ab-list li b").first()).toHaveText("sAI4", { timeout: 60_000 });
  await page.goto("./#market/AI4");
  await unfold(auto);
  await auto.locator(".ab-stop").click({ timeout: 90_000 });
  await expect(page.locator(".toast")).toContainText("Auto-buy off", { timeout: 120_000 });
  await expect(auto.locator(".ab-go")).toBeVisible({ timeout: 60_000 });

  // A basket of one's own, from Cloud 3: saved on chain under a name, then bought with one
  // signature, an order on each of its stocks' vaults. Filled while the market trades,
  // cancelled together while it does not.
  await page.goto("./#market/CLOUD3");
  await page.locator('section[aria-label="Inside Cloud 3"] .mk-tool').click({ timeout: 60_000 });
  // One of the demo's stocks and Bitcoin beside the guard's: three guards' prices in one signature.
  await page.click('.mb-asset[data-sym="PLTR"]');
  await page.click('.mb-asset[data-sym="BTC"]');
  await page.locator(".mb-name input").fill("Three clouds");
  await page.locator('input[aria-label="Dollars to put in now"]').fill("0");
  await page.click(".mb-foot .cta");
  if (await tooDear(page, page.locator(".toast", { hasText: "Created" }), "a basket of one's own", 120_000)) return;
  await expect(page.locator("h1.mk-asset-name")).toHaveText("Three clouds", { timeout: 30_000 });
  await expect(page.locator(".stocks.mine .stock-w")).toHaveText(Array(5).fill("20.00%"));
  await page.click('.ticket .presets button:has-text("$25")');
  await expect(page.locator(".ticket .split li b")).toHaveText(Array(5).fill("$5.00"));
  await page.click(".ticket .cta");
  if (await tooDear(page, page.locator(".toast", { hasText: "Ordered" }), "three orders", 120_000)) return;
  await expect(page.locator(".mx-open")).toBeVisible({ timeout: 30_000 });
  if (await mixEnded(page)) await expect(page.locator(".stocks.mine .stock-px b")).toHaveText(Array(5).fill(/^\$(4\.9|5\.0)\d$/), { timeout: 60_000 });
  await page.locator('.bk-chip[data-sym="MAG7"]').click();
  await expect(page.locator(".bk-chip.own b")).toHaveText("Three clouds", { timeout: 30_000 });
  // A demo token trades at any hour: bought like any other, and held in the Portfolio. Its price is the
  // witness relayer's to post; while that one is changing hands the order waits, and is taken back.
  await page.goto("./#market/AMD");
  await page.click('.ticket .presets button:has-text("$25")', { timeout: 90_000 });
  await page.click(".ticket .cta");
  const got = page.locator(".mk-side .filled"), order = page.locator(".mk-side .card.order");
  if (await tooDear(page, order.or(got).first(), "an order for a demo token", 120_000)) return;
  if (await expect(got).toBeVisible({ timeout: 180_000 }).then(() => true, () => false)) {
    await tab(page, "Portfolio");
    await expect(page.locator('.pg .gl-row[data-id="AMD"]')).toBeVisible({ timeout: 90_000 });
  } else {
    await order.locator(".order-btn.cancel").click();
    await expect(order).toHaveCount(0, { timeout: 120_000 });
  }
  expect(errors).toEqual([]);
});

// The menu is what a holder does and the prices behind it; the way in is one button. Nothing may stand
// outside the header at any desktop width.
test("the menu is the product's, and the header's contents stay inside it at every desktop width", async ({ page }) => {
  const fits = () =>
    page.evaluate(() => {
      const top = document.querySelector("header.top");
      if (!top?.querySelector(".tabs button")) return null; // between two renders
      const edge = top.getBoundingClientRect().right - parseFloat(getComputedStyle(top).paddingRight) + 0.5;
      const right = Math.max(...[...top.querySelectorAll("*")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.right));
      return { inside: right <= edge, page: document.scrollingElement!.scrollWidth <= innerWidth };
    });
  for (const width of [901, 980, 1080, 1160, 1280, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("./#market");
    await expect(page.locator(".tabs button")).toHaveText(["Trade", "Portfolio", "Earn", "Prices"]);
    await expect(page.locator(".tabs button.on")).toHaveText("Trade");
    await expect(page.locator("header.top .connect")).toBeVisible();
    await expect.poll(fits, `${width}px`).toEqual({ inside: true, page: true });
  }
  // Nothing on the page is called a demo, a test account or practice: only the tokens that are one are
  // (#market/ALL), and the foot of every page says what the whole app is.
  await expect(page.locator(".app main")).not.toContainText(/\bdemo\b|test account|practice/i);
  await expect(page.locator("footer.foot")).toContainText("Stellar testnet demo");
  // Connect opens the page where an account is made or a wallet connected.
  await page.click("header.top .connect");
  await expect(page).toHaveURL(/#portfolio$/);
  await expect(page.locator(".onboard .cta")).toHaveText("Sign in with passkey");
  await expect(page.locator(".alt-accounts button")).toHaveText(["Connect wallet"]);
  await page.click('.tabs button:has-text("Earn")');
  await expect(page).toHaveURL(/#pool$/);
});

test("the theme follows the system until the viewer picks one", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("./");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.click('.home-foot button[aria-label="Light theme"]');
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
});

test("what moves can be paused, and is still where the system asks for less motion", async ({ page }) => {
  await page.goto("./#market");
  const light = page.locator(".of i").first();
  const at = () => light.evaluate((el) => getComputedStyle(el).offsetDistance);
  const was = await at();
  await expect.poll(at).not.toBe(was);
  // The chosen tab's mark goes to the tab that is chosen.
  await tab(page, "Prices");
  const mark = () => page.locator("header .tabs").evaluate((g) => { const on = g.querySelector<HTMLElement>(".on")!; return Math.abs(parseFloat(getComputedStyle(g).getPropertyValue("--mx")) - on.offsetLeft); });
  await expect.poll(mark).toBeLessThan(1);
  // An icon answers the pointer.
  await page.hover('footer button[aria-label="Pause motion"]');
  await expect(page.locator(".motion-toggle svg")).toHaveCSS("animation-name", "ic-pop");
  await page.click('footer button[aria-label="Pause motion"]');
  // A pause takes hold with the next frame drawn: read a frame early, the light is one step behind.
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const held = await at();
  await page.waitForTimeout(400);
  expect(await at()).toBe(held);
  await page.reload();
  await expect(page.locator('footer button[aria-label="Play motion"]')).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(page.locator(".foot")).toBeVisible();
  await expect(page.locator(".motion-toggle")).toHaveCount(0);
  await expect(page.locator(".of i").first()).toBeHidden();
});

test("a test key is created only after a confirmation", async ({ page }) => {
  let funded = false;
  await page.route("https://friendbot.stellar.org/**", (route) => { funded = true; return route.abort(); });
  // A key kept in the browser is a developer's tool: it shows only with ?dev in the address.
  await page.goto("./?dev#market");
  const link = page.locator('.alt-accounts button:has-text("Test key")');
  await link.click({ timeout: 60_000 });
  const ask = page.getByRole("group", { name: "Create a test key?" });
  await expect(ask).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(ask).toHaveCount(0);
  await expect(link).toBeVisible();
  expect(funded).toBe(false);
});

test("home page: a price lenders can trust, a real incident refused, and the way into the app", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./");
  await expect(page.locator(".h-hero h1")).toContainText("lenders can trust");
  // The glass is filled with the index first: the seven stocks, by the shares its vault reports.
  const layers = page.locator(".hi .gl-row");
  await expect(layers).toHaveCount(7, { timeout: 60_000 });
  expect((await page.locator(".hi .gl-end").allTextContents()).reduce((a, x) => a + parseInt(x), 0)).toBe(100);
  await expect(page.locator(".hi-go")).toHaveAttribute("href", "#market");
  // Under it, the baskets it is filled with in turn, each with its week. Another is poured when it is pressed.
  const picks = page.locator(".hi-pick button");
  await expect(picks).toHaveText([/^Magnificent 7/, /^AI 4/, /^Coins 3/]);
  await expect(picks.first().locator("span")).toHaveText(/^[+−]?\d+\.\d\d%$/, { timeout: 60_000 });
  await picks.last().click();
  await expect(layers).toHaveCount(3);
  await expect(page.locator(".hi-go")).toHaveAttribute("href", "#market/COIN3");
  // The front page has no badge over its headline, no tags or captions in its card, no note under the replay.
  await expect(page.locator(":is(.hero-tag, .hi-tag, .hi-stocks, .stage-top, .rp-line, .rp-steps small, .code figcaption:not(:empty) > :not(button))")).toHaveCount(0);
  // Its headings say what each part is, in plain words: the refusal first, the app that runs on the price
  // after the contract, and one way in at the foot. The card is itself a way in and carries no button.
  await expect(page.locator(".home h2")).toHaveText(["A wrong price, refused", "How a price is checked", "Use it in your contract", "An app on that price", "Pick a basket", "Questions", "Start with 1,000 test USDC"]);
  await expect(page.locator(".hi .home-cta")).toHaveCount(0);
  await expect(page.locator(".home main .home-cta")).toHaveCount(2);
  // The wrong price of 20 October, asked of the contract on testnet.
  const replay = page.locator(".rp");
  await expect(replay.locator(".rp-verdict b")).toHaveText("Refused", { timeout: 60_000 });
  await expect(replay.locator(".rp-loan")).toContainText("Kept");
  await replay.getByRole("button", { name: /^Before/ }).click();
  await expect(replay.locator(".rp-verdict.yes")).toBeVisible({ timeout: 30_000 });
  await replay.getByRole("button", { name: "Weekend" }).click();
  await expect(replay.locator(".rp-verdict.no")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.click('.home-foot button[aria-label="Dark theme"]');
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.click('.h-hero a:has-text("Launch App")');
  await expect(page.locator(".tabs button.on")).toHaveText("Trade");
  await expect(page.locator('section[aria-label="Inside Magnificent 7"] .stock')).toHaveCount(7, { timeout: 60_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(errors).toEqual([]);
});
