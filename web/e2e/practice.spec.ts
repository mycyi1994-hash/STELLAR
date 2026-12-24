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
    // Practice is local at a fixed $100 ($100 less the fee buys 0.9970), and its logo goes home.
    await expect(page.locator(".tr-quote")).toContainText("0.9970 sMAG7");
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

test("without a network the app says so and keeps the last prices read-only", async ({ page }) => {
  await page.route(/^https:/, (r) => r.abort());
  await page.goto("./#market");
  // The first read is retried quietly for six seconds before the page says it cannot reach the testnet.
  await expect(page.locator(".archive-note")).toContainText("Testnet unreachable", { timeout: 20_000 });
  // The stored price is marked as stored, with its time.
  await expect(page.locator(".mk-asof")).toContainText("offline");
  await page.locator(".stock").first().click();
  await expect(page.locator(".phead")).toContainText("AAPL");
  // The first screen gives no verdict it did not get from the contract.
  await page.goto("./");
  await page.reload();
  const replay = page.locator(".rp");
  await expect(replay.locator(".rp-verdict")).toContainText("Testnet unreachable");
  await expect(replay.locator(".rp-verdict")).not.toContainText(/Refused|Accepted/);
  await expect(replay.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.goto("./#build");
  await page.reload();
  await expect(page.locator(".code")).toHaveCount(3);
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
