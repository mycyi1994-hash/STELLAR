// The app on the live testnet contracts, as a judge would use it: every tab renders from the chain,
// and a brand-new passkey account gets $1,000 of testnet USDC and buys sMAG7. While the market is
// closed (or no two price sources agree) the order cannot fill, so the test places it and
// cancels it instead, and checks the dollars come back. Stale prices during market hours fail the
// test: that means the relayer is down. The two trading tests put real orders on the shared testnet
// vault, so CI runs them on the weekday schedule and by hand only (E2E_TRADE=0 skips them).
import { expect, test, type Page } from "@playwright/test";
import { Keypair, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import deploy from "../../deployments/testnet.json" with { type: "json" };
import scenarios from "../../deployments/scenarios-testnet.json" with { type: "json" };

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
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
  // The legend names the same two sources as Stats (Binance checks off-hours, Arbitrum in regular hours).
  const agreed = page.locator("dt", { hasText: /^Agreed · (Binance|Arbitrum)$/ });
  await expect(agreed).toBeVisible({ timeout: 30_000 });
  const check = (await agreed.innerText()).replace("Agreed · ", "");
  await expect(page.locator(`.legend[aria-label="Two price sources"]`)).toContainText(check, { timeout: 30_000 });

  await expect(page.locator(".source-compare b")).toHaveCount(2);
  await expect(page.locator("dt", { hasText: /^Source gap$/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to sMAG7" }).click();
  await expect(page.locator(".source-compare")).toHaveCount(0);

  await tab(page, "Guard");
  await page.getByRole("button", { name: "Compare source prices" }).click();
  await expect(page.locator(".gaps.prices .gap-row")).toHaveCount(7);
  await page.getByRole("button", { name: "Show gap bars" }).click();
  await expect(page.locator(".gap-bar")).toHaveCount(7);
  await expect(page.locator(".hero-word")).toBeVisible();
  await expect(page.locator(".cal-grid:not(.skel)")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".proof li")).toHaveCount(scenarios.steps.length);
  await expect(page.locator(".contracts li")).toHaveCount(8);

  await tab(page, "Pool");
  await expect(page.locator(".pl-bar[role=meter]")).toBeVisible();

  await tab(page, "Portfolio");
  await expect(page.locator(".onboard .cta")).toBeVisible();
  expect(errors).toEqual([]);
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

test("home page: live order card, steps, theme switch and the way into the app", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./");
  await expect(page.locator(".h-hero h1")).toContainText("A price check for tokenized stocks.");
  await expect(page.locator(".hc-price b")).toHaveText(/^\$\d+\.\d\d$/, { timeout: 60_000 });
  await expect(page.locator(".hero-card .fan li")).toHaveCount(7);
  await expect(page.locator('.h-hero a[href="#guard"]')).toBeVisible();
  await page.click('.steps button:has-text("The guard checks")');
  await expect(page.locator(".art-guard")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.click('.home-top button[aria-label="Dark theme"]');
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.click('.home-top a:has-text("Launch app")');
  await expect(page.locator(".stocks:not(.archive-stocks) .stock")).toHaveCount(7, { timeout: 60_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(errors).toEqual([]);
});
