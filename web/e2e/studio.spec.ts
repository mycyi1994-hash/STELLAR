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
    await expect(page.getByText(/Weights must/)).toBeVisible();
    const download = page.getByRole("button", { name: "JSON", exact: true });
    await expect(download).toBeDisabled();
    await page.getByLabel("AMZN percent").fill("40");
    if (width < 900) {
      await page.getByRole("button", {name: "Summary ↓"}).click();
      await expect(download).toBeInViewport();
      await page.getByRole("button", {name: "Edit weights"}).click();
      await expect(page.getByText("Choose your basket")).toBeInViewport();
    }
    const [file] = await Promise.all([page.waitForEvent("download"), download.click()]);
    expect(file.suggestedFilename()).toBe("sCLOUD.json");
    await checkWidth();
    await nav.getByText("LP risk").click();
    await expect(page.getByRole("button", { name: "sCLOUD draft" })).toHaveAttribute("aria-pressed", "true");
    await checkWidth();
    await page.getByText(/Edit basket/).click();
    await expect(page.getByLabel("Ticker", { exact: true })).toHaveValue("CLOUD");
    await nav.getByText("API").click();
    await expect(page.getByText("Recorded example", { exact: true })).toBeVisible();
    await checkWidth();
    if (width < 960) {
      const payload = page.locator(".sdk-payload pre");
      await expect(payload).toBeHidden();
      await page.getByText("Raw JSON", { exact: true }).click();
      await expect(payload).toBeVisible();
      const reads = page.getByRole("combobox", { name: "Contract read" });
      await reads.selectOption("credit");
      await expect(page.locator(".sdk-value")).toHaveText("Quotes agree");
      await expect(page.getByText("Install SDK", { exact: true })).toBeVisible();
    }
    await nav.getByText("Proof").click();
    await expect(page.getByText("Sources not checked")).toBeVisible();
    await page.getByText(/Recorded experiments/).click();
    await page.getByRole("button", { name: "Hybrid", exact: true }).click();
    await page.getByRole("button", { name: /Redeem 5/ }).click();
    await expect(page.getByText("0.000 / 0.000")).toHaveCount(2);
    await checkWidth();
    expect(errors).toEqual([]);
  });
}
