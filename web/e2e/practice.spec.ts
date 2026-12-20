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
    await expect(button(/Signer A/)).toHaveCount(0);
    await button(/Place buy/).click();
    const fill = button(/Fill order/);
    await page.getByText("What if a price is wrong?").click();
    for (const name of [/Weekend/, /Sources disagree/, /Old price/]) {
      await button(name).click();
      await expect(fill).toBeDisabled();
    }
    await button(/Normal/).click();
    // Phones: signers and checks sit in a disclosure under the lesson.
    if (width < 720) await button(/Signers & checks/).click();
    await button(/Signer C/).click();
    await expect(fill).toBeEnabled();
    await button(/Signer B/).click();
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
