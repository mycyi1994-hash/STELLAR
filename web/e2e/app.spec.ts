// The app on the live testnet contracts, as a judge would use it: every tab renders from the chain,
// and a brand-new passkey account gets $1,000 of testnet USDC and buys sMAG7. While the market is
// closed (or no two price sources agree) the order cannot fill, so the test places it and
// cancels it instead, and checks the dollars come back. Stale prices during market hours fail the
// test: that means the relayer is down. The two trading tests put real orders on the shared testnet
// vault, so CI runs them on the weekday schedule and by hand only (E2E_TRADE=0 skips them).
import { expect, test, type Page } from "@playwright/test";
import { Keypair, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import deploy from "../../deployments/testnet.json" with { type: "json" };
import { SOURCES } from "../../sdk/src/feeds.mjs";
import scenarios from "../../deployments/scenarios-testnet.json" with { type: "json" };

const CHAIN_RPCS = Object.values(SOURCES).flatMap((x: { rpcs?: string[] }) => x.rpcs ?? []);

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    const url = m.location().url;
    // A public Base or Arbitrum endpoint that turns a read away is expected: the next one is asked.
    if (m.type() !== "error" || CHAIN_RPCS.some((u) => url.startsWith(u))) return;
    // A picture on someone else's site that does not load is theirs: the Wallets Kit's list shows
    // each wallet's logo from that wallet's own site.
    const picture = /^Failed to load resource/.test(m.text()) && /\.(png|svg|jpe?g|webp|ico)(\?|$)/.test(url);
    if (picture && new URL(url).origin !== new URL(page.url()).origin) return;
    errors.push(`${m.text()} ${url}`);
  });
  return errors;
}

async function navInfo() {
  const vault = await contract.Client.from({ contractId: deploy.contracts.vault, networkPassphrase: deploy.passphrase, rpcUrl: deploy.rpcUrl });
  return ((await (vault as any).nav_info()).result) as { tradable: boolean; state: number; blocked_by: number };
}

const TRADE = process.env.E2E_TRADE !== "0";
const TRADE_SKIP = "E2E_TRADE=0: no orders on the shared testnet vault";

const tab = (page: Page, name: string) => page.click(`.tabs button:has-text("${name}")`);

test("every tab renders from the contracts", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./#market");
  await expect(page.locator(".stocks:not(.archive-stocks) .stock")).toHaveCount(7, { timeout: 60_000 });
  await expect(page.locator(".onboard .cta")).toBeVisible();
  const stock = page.locator(".stocks:not(.archive-stocks) .stock").nth(2);
  await stock.click();
  await expect(stock).toHaveAttribute("aria-pressed", "true");
  // The legend names the same two sources as Stats. Binance agrees off-hours; in regular hours it is
  // Arbitrum, or Coinbase when Arbitrum's price is the one in the middle and so the one in use.
  const agreed = page.locator("dt", { hasText: /^Agreed · (Binance|Arbitrum|Coinbase)$/ });
  await expect(agreed).toBeVisible({ timeout: 30_000 });
  const check = (await agreed.innerText()).replace("Agreed · ", "");
  await expect(page.locator(`.legend[aria-label="Two price sources"]`)).toContainText(check, { timeout: 30_000 });

  await expect(page.locator(".source-compare b")).toHaveCount(2);
  await expect(page.locator("dt", { hasText: /^Source gap$/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to sMAG7" }).click();
  await expect(page.locator(".source-compare")).toHaveCount(0);

  await tab(page, "Guard");
  await expect(page.locator(".gaps.prices .gap-row")).toHaveCount(7);
  await expect(page.locator(".gaps.prices .gap-row span").first()).toHaveText(/^\$\d/, { timeout: 30_000 });
  await page.getByRole("button", { name: "Show gap bars" }).click();
  await expect(page.locator(".gap-bar")).toHaveCount(7);
  await expect(page.locator(".gd-blend dd").nth(1)).toHaveText(/^\$/, { timeout: 30_000 });
  await expect(page.locator(".hero-word")).toBeVisible();
  await expect(page.locator(".cal-grid:not(.skel)")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".proof li")).toHaveCount(scenarios.steps.length);
  // Every price on Stellar against Chainlink's own contracts, read by this browser.
  await page.locator("#g-proof").scrollIntoViewIfNeeded();
  await expect(page.locator("#g-proof [role=status]")).toContainText(/^(\d+)\/\1 have Chainlink's price and node list/, { timeout: 60_000 });
  await expect(page.locator(".ev-list li")).toHaveCount(9);

  await tab(page, "Build");
  await expect(page.locator(".code")).toHaveCount(3);
  // The strict guard first: what a lender with real money asks.
  await expect(page.locator(".bd-id code").first()).toHaveText(deploy.contracts.strictGuard);
  await expect(page.locator(".bd-id code").nth(1)).toHaveText(deploy.contracts.guard);
  // Each guard's name in Stellar Registry leads to it, and it runs the code published there.
  await expect(page.locator(".bd-id .vf.ok")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator(".bd-id .vf.ok").first()).toHaveText("Source verified · f7d79f0");
  await expect(page.locator(".bd-id code").nth(2)).toHaveText(/^npm install https:.*\.tgz$/);

  await tab(page, "Pool");
  await expect(page.locator(".pl-bar[role=meter]")).toBeVisible();

  await tab(page, "Portfolio");
  await expect(page.locator(".onboard .cta")).toBeVisible();
  // A public node that is busy is not a fault of the page: the next one in the list answers.
  expect(errors.filter((e) => !/429|50\d|CORS|ERR_FAILED/.test(e))).toEqual([]);
});

test("a new passkey account gets USDC, buys, borrows on Blend and repays, or cancels while it cannot fill", async ({ page, context }) => {
  test.skip(!TRADE, TRADE_SKIP);
  const errors = watchErrors(page);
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

  const n = await navInfo();
  if (n.state === 0 && n.blocked_by === 5) throw new Error("The market is open but the prices are stale: is the relayer running?");

  await page.click('.presets button:has-text("$25")');
  await page.click(".trade .cta");
  await expect(page.locator(".order")).toBeVisible({ timeout: 120_000 });

  if (n.tradable) {
    await expect(page.locator(".filled")).toBeVisible({ timeout: 180_000 });
    await page.click(".filled");
    await tab(page, "Portfolio");
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Bought sMAG7", { timeout: 60_000 });
    // Borrow Blend's USDC against the sMAG7, then repay and take the sMAG7 back.
    await page.click(".borrow .borrow-go");
    await expect(page.locator(".toast")).toContainText("Borrowed", { timeout: 120_000 });
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Locked for loan", { timeout: 60_000 });
    await page.click('.borrow button:has-text("Repay")');
    await expect(page.locator(".toast")).toContainText("Repaid", { timeout: 120_000 });
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Back from Blend", { timeout: 60_000 });
  } else {
    await page.click(".order .cancel");
    await page.click(".order .cancel-yes");
    await expect(page.locator(".order")).toHaveCount(0, { timeout: 120_000 });
    await expect(page.locator(".hold-total")).toHaveText("$1,000.00", { timeout: 30_000 });
    await tab(page, "Portfolio");
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Buy cancelled", { timeout: 60_000 });
  }
  await expect(page.locator(".acts li .act-main b").last()).toHaveText("Cash added");
  expect(errors).toEqual([]);
});

// Stellar Wallets Kit with Freighter. The extension itself is replaced by a stand-in that answers
// Freighter's page messages (the protocol of @stellar/freighter-api) and signs with a fresh testnet
// key here in the test; everything else (the kit, its wallet picker, the app) is the real thing.
test("a Stellar wallet (Freighter) connects through Stellar Wallets Kit, gets USDC and trades", async ({ page }) => {
  test.skip(!TRADE, TRADE_SKIP);
  const errors = watchErrors(page);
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

  const n = await navInfo();
  await page.click('.presets button:has-text("$25")');
  await page.click(".trade .cta");
  await expect(page.locator(".order")).toBeVisible({ timeout: 120_000 });
  if (n.tradable) {
    await expect(page.locator(".filled")).toBeVisible({ timeout: 180_000 });
    await page.click(".filled");
    await tab(page, "Portfolio");
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Bought sMAG7", { timeout: 60_000 });
  } else {
    await page.click(".order .cancel");
    await page.click(".order .cancel-yes");
    await expect(page.locator(".order")).toHaveCount(0, { timeout: 120_000 });
  }
  expect(errors).toEqual([]);
});

test("the theme follows the system until the viewer picks one", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("./");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.click('.home-top button[aria-label="Light theme"]');
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
});

test("a test key is created only after a confirmation", async ({ page }) => {
  let funded = false;
  await page.route("https://friendbot.stellar.org/**", (route) => { funded = true; return route.abort(); });
  await page.goto("./#market");
  const link = page.locator('.alt-accounts button:has-text("Test key")');
  await link.click({ timeout: 60_000 });
  const ask = page.getByRole("group", { name: "Create a test key?" });
  await expect(ask).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(ask).toHaveCount(0);
  await expect(link).toBeVisible();
  expect(funded).toBe(false);
});

test("home page: a real incident is refused, a changed report too, and the way into the app", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./");
  await expect(page.locator(".h-hero h1")).toContainText("even we can't fake");
  // The wrong price of 20 October, asked of the contract on testnet.
  const replay = page.locator(".rp");
  await expect(replay.locator(".rp-verdict b")).toHaveText("Refused", { timeout: 60_000 });
  await expect(replay.locator(".rp-loan")).toContainText("Kept");
  await replay.getByRole("button", { name: /^Before/ }).click();
  await expect(replay.locator(".rp-verdict.yes")).toBeVisible({ timeout: 30_000 });
  await replay.getByRole("button", { name: "Weekend" }).click();
  await expect(replay.locator(".rp-verdict.no")).toBeVisible({ timeout: 30_000 });
  // One cent more than what the nodes signed.
  const forge = page.locator(".fg");
  await forge.getByRole("button", { name: /As signed/ }).click();
  await expect(forge.locator(".rp-verdict b")).toHaveText("Accepted", { timeout: 30_000 });
  await forge.getByRole("button", { name: /One cent more/ }).click();
  await expect(forge.locator(".rp-verdict")).toContainText("the nodes did not sign this price", { timeout: 30_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.click('.home-top button[aria-label="Dark theme"]');
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.click('.h-hero a:has-text("See live prices")');
  await expect(page.locator(".hero-word")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(errors).toEqual([]);
});
