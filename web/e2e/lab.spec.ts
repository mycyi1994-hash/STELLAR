import { expect, test } from "@playwright/test";

for (const width of [390, 1160]) {
  test(`lab stays usable at ${width}px when Stellar RPC is unavailable`, async ({ page }) => {
    await page.setViewportSize({ width, height: 920 });
    await page.route("https://soroban-testnet.stellar.org/**", (route) => route.abort());
    let funded = false;
    await page.route("https://friendbot.stellar.org/**", (route) => {
      funded = true;
      return route.abort();
    });
    await page.goto("./#studio/lab");
    const verdict = page.locator(".olab-verdict strong");
    const toggle = page.locator(".olab-output button");
    for (const [before, after] of [
      ["Filled", "Refunded"],
      ["Order held", "Filled"],
      ["NVDA at $100.00", "Price held"],
      ["Order held", "Filled"],
      ["Order held", "Filled"],
      ["Order held", "Filled"],
      ["Order held", "Filled"],
      ["Within limit", "Loan refused"],
      ["At risk", "Debt covered"],
    ]) {
      await expect(verdict).toHaveText(before);
      await toggle.click();
      await expect(verdict).toHaveText(after);
      await toggle.click();
      await expect(verdict).toHaveText(before);
      const right = await page.locator(".olab").evaluate((el) =>
        Math.max(...Array.from(el.querySelectorAll("*"), node => node.getBoundingClientRect().right)));
      expect(right).toBeLessThanOrEqual(width);
      await page.getByRole("button", { name: "Next scenario" }).click();
    }
    await page.getByRole("button", { name: "Play tour" }).click();
    await page.getByRole("button", { name: "Pause" }).click();
    await page.locator("#olab-param").press("ArrowRight");
    const adjusted = await page.locator("#olab-param").inputValue();
    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.locator("#olab-param")).toHaveValue(adjusted);
    await page.getByRole("button", { name: "Pause" }).click();
    await page.getByRole("button", { name: "Run on testnet" }).click();
    await expect(page.locator(".olab-verify [role=alert]")).toContainText("verification stopped", { timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Next scenario" })).toBeEnabled();
    expect(funded).toBe(false);
  });
}

test("one source wrong is outvoted offline, and the Lab carries no older-guard banner", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 920 });
  let sent = false;
  await page.route("https://friendbot.stellar.org/**", (route) => { sent = true; return route.abort(); });
  await page.route("https://soroban-testnet.stellar.org/**", (route) => route.abort());
  await page.goto("./#studio/lab/outvoted");
  const verdict = page.locator(".olab-verdict strong");
  const slider = page.locator("#olab-param");
  await expect(page.locator(".olab-pager b")).toHaveText("3 / 9");
  await expect(verdict).toHaveText("NVDA at $100.00");
  await expect(page.locator(".olab dl")).toContainText("Coinbase$110.00");
  await expect(page.locator(".olab-checks")).toContainText("Binance + Arbitrum");
  // Even a small error does not move it: the middle of the three prices is used.
  await slider.fill("10050");
  await expect(verdict).toHaveText("NVDA at $100.00");
  await expect(page.locator(".olab-checks")).toContainText("Binance + Arbitrum");
  await slider.fill("8500");
  await expect(verdict).toHaveText("NVDA at $100.00");
  // Binance wrong too: no two sources agree, the price is held.
  await page.getByRole("button", { name: "Binance wrong too" }).click();
  await expect(verdict).toHaveText("Price held");
  await expect(page.locator(".olab dl")).toContainText("Binance$115.00");
  await page.getByRole("button", { name: "Reset inputs" }).click();
  await expect(verdict).toHaveText("NVDA at $100.00");
  await expect(slider).toHaveValue("11000");
  await expect(page.locator(".st-guard-note")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run on testnet" })).toBeEnabled();
  await expect(page.locator(".olab-hint")).toContainText("no wallet");
  expect(sent).toBe(false);
});
