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
