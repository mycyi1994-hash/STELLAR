import { expect, test } from "@playwright/test";
import q from "../../deployments/quorum-live.json" with { type: "json" };
import h from "../../deployments/hedge-testnet.json" with { type: "json" };
import k from "../../deployments/keeper-testnet.json" with { type: "json" };

for (const width of [320, 390, 1024, 1280]) {
  test("operations stays inspectable without RPC at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let funded = false;
    await page.route(/^https:\/\//, (r) => {
      if (r.request().url().includes("friendbot")) funded = true;
      return r.abort();
    });
    const widthOk = async () =>
      expect(
        await page.locator("main").evaluate((el) =>
          Array.from(el.querySelectorAll("*"))
            .filter((n) => n.clientWidth > 0 && n.getBoundingClientRect().right > window.innerWidth + 1)
            .map((n) => n.nodeName),
        ),
      ).toEqual([]);
    await page.goto("./#studio/ops/basket");
    const tab = page.locator(".proof-run summary");
    await page.getByRole("button", { name: "Try it" }).click();
    await expect(page.getByText("1 USDC + 0.5 XLM")).toBeVisible();
    const lots = page.getByLabel("Whole lots");
    const quote = page.locator(".op-quote");
    await page.getByRole("button", { name: "Add one lot" }).click();
    await expect(lots).toHaveValue("5");
    await expect(quote.locator("strong")).toHaveText(["1.25 USDC + 0.625 XLM", "5 basket tokens"]);
    await page.getByRole("button", { name: "Remove one lot" }).click();
    await page.getByRole("button", { name: "Redeem", exact: true }).click();
    await expect(quote.locator("span")).toHaveText(["Burn", "Receive"]);
    await expect(quote.locator("strong")).toHaveText(["4 basket tokens", "1 USDC + 0.5 XLM"]);
    await lots.fill("101");
    await expect(quote.locator("strong")).toHaveText(["—", "—"]);
    await expect(page.getByText("Use 1–100 whole lots.")).toBeVisible();
    // offline, the reserve snapshot says so in the shared testnet voice
    await expect(page.locator(".net-status").filter({ hasText: "Testnet unreachable" })).toBeVisible();
    await widthOk();
    await tab.getByText("Price relays").click();
    const verdict = page.getByText("View verdict", { exact: true });
    await expect(verdict).toHaveAttribute("href", new RegExp(q.phases[1].verdict.tx + "$"));
    await page.getByRole("button", { name: "All signers" }).click();
    await expect(verdict).toHaveAttribute("href", new RegExp(q.phases[0].verdict.tx + "$"));
    await page.getByText("Check current feed age").click();
    await expect(page.locator(".op-live .net-status")).toContainText("Testnet unreachable", { timeout: 15000 });
    await widthOk();
    await tab.getByText("LP hedge").click();
    await page.getByText("Close hedge", { exact: true }).click();
    await expect(page.getByText("Hedge trade", { exact: true })).toHaveAttribute(
      "href",
      new RegExp(h.close.tx + "$"),
    );
    await expect(page.locator(".op-table b.up")).toHaveText(["0.0000", "0.0000"]);
    await widthOk();
    await tab.getByText("Keeper").click();
    await expect(page.getByText("Inspect vault")).toHaveAttribute(
      "href",
      "#studio/factory/" + k.creator + "/" + k.symbol,
    );
    await widthOk();
    await page.goBack();
    await expect(page.getByText("Open hedge", { exact: true })).toBeVisible();
    expect(funded).toBe(false);
    expect(errors).toEqual([]);
  });
}
