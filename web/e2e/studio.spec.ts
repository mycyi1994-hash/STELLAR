import { expect, test } from "@playwright/test";

for (const width of [320, 390, 1280]) {
  test("offline basket to hedge replay, SDK and receipts at " + width, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 890 });
    await page.route(/^https:\/\//, (r) => r.abort());
    await page.goto("./#studio/factory");
    const nav = page.getByRole("navigation", { name: "Studio tools" });
    async function checkWidth() {
      const over = await page.locator("main").evaluate((el) =>
        Array.from(el.querySelectorAll("*"))
          .filter((n) => n.clientWidth > 0 && n.getBoundingClientRect().right > innerWidth + 1)
          .map((n) => n.nodeName),
      );
      expect(over).toEqual([]);
    }
    await page.getByRole("button", { name: "Cloud", exact: true }).click();
    await expect(page.locator(".allocation-track")).toContainText("100% allocated");
    await page.getByLabel("AMZN percent").fill("41");
    await expect(page.locator(".allocation-track")).toContainText("101.00% of 100%");
    await expect(page.locator(".basket-editor").getByRole("button", { name: "Fix to 100%" })).toBeVisible();
    await expect(page.locator(".o7-summary [role=alert]")).toHaveCount(0);
    const download = page.getByRole("button", { name: "Export", exact: true });
    await expect(download).toBeDisabled();
    await page.getByLabel("AMZN percent").fill("40");
    const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
    expect(file.suggestedFilename()).toBe("sCLOUD.json");
    await checkWidth();
    await nav.getByText("Simulate").click();
    await page.getByText("LP risk", { exact: true }).click();
    await expect(page.getByRole("button", { name: "sCLOUD draft" })).toHaveAttribute("aria-pressed", "true");
    await checkWidth();
    await page.getByText(/Edit basket/).click();
    await expect(page.getByLabel("Ticker", { exact: true })).toHaveValue("CLOUD");
    await nav.getByText("API").click();
    await expect(page.getByText("Example JSON", { exact: true })).toBeVisible();
    await expect(page.locator(".sdk-value")).toHaveText("—");
    await expect(page.getByRole("group", { name: "Install SDK" })).toBeVisible();
    await checkWidth();
    if (width < 960) {
      const payload = page.locator(".sdk-payload pre");
      await expect(payload).toBeHidden();
      await page.getByText("Example JSON", { exact: true }).click();
      await expect(payload).toBeVisible();
      const reads = page.getByRole("combobox", { name: "Contract read" });
      await reads.selectOption("credit");
      await expect(page.locator(".sdk-value")).toHaveText("—");
      await expect(page.locator(".sdk-payload")).toContainText("Quotes agree");
    }
    await nav.getByText("Proof").click();
    // offline, the live board is one banner
    await expect(page.locator(".proof-offline")).toContainText("Testnet unreachable");
    await page.getByText("Reserves", { exact: true }).click();
    await expect(page.locator(".net-status").filter({ hasText: "Testnet unreachable" })).toBeVisible();
    await checkWidth();
    expect(errors).toEqual([]);
  });
}
