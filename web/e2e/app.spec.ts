// The app on the live testnet contracts, as a judge would use it: every tab renders from the chain,
// and a brand-new passkey account gets $1,000 of testnet USDC and buys sMAG7. While the market is
// closed (or the two price sources disagree) the order cannot fill, so the test places it and
// cancels it instead, and checks the dollars come back. Stale prices during market hours fail the
// test: that means the relayer is down.
import { expect, test, type Page } from "@playwright/test";
import { contract } from "@stellar/stellar-sdk";
import deploy from "../../deployments/testnet.json" with { type: "json" };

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

const tab = (page: Page, name: string) => page.click(`.tabs button:has-text("${name}")`);

test("every tab renders from the contracts", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./");
  await expect(page.locator(".stocks .stock")).toHaveCount(7, { timeout: 60_000 });
  await expect(page.locator(".onboard .cta")).toBeVisible();
  const stock = page.locator(".stocks .stock").nth(2);
  await stock.click();
  await expect(stock).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(`.legend[aria-label="Two price sources"]`)).toContainText("Arbitrum", { timeout: 30_000 });

  await tab(page, "Guard");
  await expect(page.locator(".hero-word")).toBeVisible();
  await expect(page.locator(".cal-grid:not(.skel)")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".proof li")).toHaveCount(9);
  await expect(page.locator(".contracts li")).toHaveCount(6);

  await tab(page, "Pool");
  await expect(page.locator(".gauge")).toBeVisible();

  await tab(page, "Portfolio");
  await expect(page.locator(".onboard .cta")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a new passkey account gets USDC, buys, borrows on Blend and repays, or cancels while it cannot fill", async ({ page, context }) => {
  const errors = watchErrors(page);
  // A virtual authenticator stands in for Face ID / Touch ID.
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  await page.goto("./");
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
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Bought", { timeout: 60_000 });
    // Borrow Blend's USDC against the sMAG7, then repay and take the sMAG7 back.
    await page.click(".borrow .cta");
    await expect(page.locator(".toast")).toContainText("Borrowed", { timeout: 120_000 });
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Posted on Blend", { timeout: 60_000 });
    await page.click('.borrow button:has-text("Repay")');
    await expect(page.locator(".toast")).toContainText("Repaid", { timeout: 120_000 });
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Back from Blend", { timeout: 60_000 });
  } else {
    await page.click(".order .cancel");
    await expect(page.locator(".order")).toHaveCount(0, { timeout: 120_000 });
    await expect(page.locator(".hold-total")).toHaveText("$1,000.00", { timeout: 30_000 });
    await tab(page, "Portfolio");
    await expect(page.locator(".acts li .act-main b").first()).toHaveText("Cancelled", { timeout: 60_000 });
  }
  await expect(page.locator(".acts li .act-main b").last()).toHaveText("USDC in");
  expect(errors).toEqual([]);
});
