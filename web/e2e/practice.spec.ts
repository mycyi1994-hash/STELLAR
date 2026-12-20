import { expect, test } from "@playwright/test";

for (const width of [320, 390, 768, 1280]) {
  test("local trade and loan with network disabled at " + width, async ({ page }) => {
    const requests: string[] = [];
    await page.route(/^https:/, (r) => {
      requests.push(r.request().url());
      return r.abort();
    });
    await page.setViewportSize({ width, height: 850 });
    await page.goto("./#demo");
    const button = (name: RegExp) => page.getByRole("button", { name });
    await expect(button(/^Coinbase$/)).toHaveCount(0);
    // Practice is local at a fixed $100, and its logo goes home.
    await expect(page.locator(".tr-quote")).toContainText("Fixed practice price $100");
    await expect(page.locator('header.trial-top a[href="./"]')).toBeVisible();
    await button(/Place buy/).click();
    const fill = button(/Fill order/);
    await page.getByText("What if a price is wrong?").click();
    for (const name of [/Weekend/, /Sources disagree/, /Old price/]) {
      await button(name).click();
      await expect(fill).toBeDisabled();
    }
    await button(/Normal/).click();
    // Picking Normal again keeps the fold open under the finger.
    await expect(button(/Normal/)).toBeVisible();
    // Phones: the price checks sit in a disclosure under the lesson.
    if (width < 720) await button(/Price checks/).click();
    await button(/^Arbitrum$/).click();
    await expect(fill).toBeEnabled();
    await button(/^Binance$/).click();
    await expect(fill).toBeDisabled();
    await button(/Restore normal/).click();
    await fill.click();
    await expect(page.locator(".tr-risk")).toContainText(/falls about 16%.*below its value.*interest.*weekend/);
    await button(/Borrow \$39.88/).click();
    await button(/Repay \$39.88/).click();
    await button(/Sell all/).click();
    // A sell queues like a buy; the guard can hold its fill.
    await page.getByText("What if a price is wrong?").click();
    await button(/Sources disagree/).click();
    await expect(fill).toBeDisabled();
    await button(/Normal/).click();
    await fill.click();
    await expect(page.getByText("Round trip complete")).toBeVisible();
    await expect(page.locator(".tr-steps li").last()).toHaveClass(/done/);
    await expect(page.locator(".demo-totals")).toContainText("$999.40");
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width);
    await button(/Restart/).click();
    await expect(button(/Place buy/)).toBeVisible();
    expect(requests).toEqual([]);
  });
}

test("archive to proof center, stress and API without a network", async ({ page }) => {
  await page.route(/^https:/, (r) => r.abort());
  await page.goto("./#market");
  await expect(page.locator(".archive-note")).toContainText("Read-only");
  await page.locator(".stock").first().click();
  await expect(page.locator(".phead")).toContainText("AAPL");
  await page.getByRole("link", { name: "Proof center" }).click();
  // offline, the live board (audit included) is one banner with Retry
  const offline = page.locator(".proof-offline");
  await expect(offline).toContainText("Testnet unreachable");
  await expect(offline.getByRole("button", { name: "Retry" })).toBeVisible();
  await page.getByRole("navigation", { name: "Studio tools" }).getByText("Simulate").click();
  await page.getByText("LP risk", { exact: true }).click();
  await page.getByRole("button", { name: "Feed outage" }).click();
  await expect(page.locator(".stress")).toContainText("Withdrawals held");
  await page.getByText("API", { exact: true }).click();
  await page.getByRole("button", { name: "Collateral check" }).click();
  await expect(page.locator(".sdk-payload")).toContainText("Quotes agree");
});

test("skipping the loan dashes Borrow and Repay on the track, and the logo goes home", async ({ page }) => {
  await page.route(/^https:/, (r) => r.abort());
  await page.goto("./#demo");
  const button = (name: RegExp) => page.getByRole("button", { name });
  await button(/Place buy/).click();
  await button(/Fill order/).click();
  await button(/Skip the loan/).click();
  await expect(page.locator(".tr-steps li.skipped")).toHaveCount(2);
  await expect(page.locator(".tr-steps")).toContainText("Borrow, skipped");
  await expect(button(/Sell all/)).toBeVisible();
  await page.locator('header.trial-top a[href="./"]').click();
  await expect(page).toHaveURL(/\/$/);
});
