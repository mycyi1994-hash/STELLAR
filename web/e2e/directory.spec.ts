import { expect, test } from "@playwright/test";
import example from "../../deployments/factory-example-testnet.json" with { type: "json" };
import preset from "../../docs/factory-example.json" with { type: "json" };
import factory from "../../deployments/factory-testnet.json" with { type: "json" };
import testnet from "../../deployments/testnet.json" with { type: "json" };

const route = "#studio/factory/" + example.creator + "/" + example.symbol;
// While Studio's factory names an older guard than the live market's, vaults say so instead of
// offering a check that cannot pass (web/src/studioGuard.ts).
const behind = factory.guard !== testnet.contracts.guard;
// The recorded example is marked retired once it is not from the live factory and guard.
const retired = behind || example.factory !== factory.factory;

for (const width of [320, 1160]) {
  test("import and validate baskets, browse a local list offline at " + width, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 930 });
    await page.route(/^https:\/\//, (r) => r.abort());
    await page.addInitScript(
      (sample) =>
        localStorage.setItem(
          "orbit7.vaults.v1." + sample.now + ".guest",
          JSON.stringify({ saved: [sample], recent: [sample] }),
        ),
      { ...example, now: factory.factory },
    );
    await page.goto("./#studio/factory");
    const importFile = page.getByLabel("Import basket file");
    const upload = (p: unknown) =>
      importFile.setInputFiles({
        name: "plan.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(p)),
      });
    const assertWidth = async () =>
      expect(
        await page.locator("main").evaluate((main) =>
          Array.from(main.querySelectorAll("*"))
            .filter((n) => n.clientWidth > 0 && n.getBoundingClientRect().right > innerWidth + 1)
            .map((n) => n.nodeName),
        ),
      ).toEqual([]);
    await page.getByText("Cloud", { exact: true }).click();
    await upload({ ...preset, fee_bps: 105 });
    await expect(page.getByRole("alert")).toContainText("Base fee");
    await expect(page.getByLabel("Ticker", { exact: true })).toHaveValue("CLOUD");
    await upload(preset);
    await expect(page.getByRole("group", { name: "Plan preview" })).toContainText("100 test USDC");
    await assertWidth();
    await page.getByText("Replace draft").click();
    await expect(page.getByLabel("Ticker", { exact: true })).toHaveValue("AI");
    await expect(page.getByLabel("NVDA percent")).toHaveValue("50");
    await page.getByRole("link", { name: "Vault directory" }).click();
    await expect(page.getByRole("heading", { name: "Vault directory" })).toBeVisible();
    await page.getByRole("button", { name: "Recent", exact: true }).click();
    await page.getByRole("button", { name: "Clear recent" }).click();
    await expect(page.getByText(/last 12/)).toBeVisible();
    await page.getByRole("button", { name: "Saved", exact: true }).click();
    await expect(page.locator(".dir-open")).toHaveAttribute("href", route);
    if (retired) {
      await expect(page.getByText("Retired example", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Verify basket" })).toHaveCount(0);
    }
    else {
      await page.getByRole("button", {name: "Verify basket"}).click();
      await expect(page.getByRole("button", {name: "Can't verify · Retry"})).toBeVisible();
    }
    await assertWidth();
    await page.locator(".dir-open").click();
    if (retired) await expect(page.getByText(/retired example on an older price guard/)).toBeVisible();
    else await expect(page.getByRole("alert")).toContainText("Unable to verify", { timeout: 30000 });
    await expect(page.getByText("Confirm on testnet")).toHaveCount(0);
    await page.goto("./" + route + "/send");
    await expect(page.getByRole("alert")).toContainText("Invalid vault link");
    await expect(page.getByText("Registry & code checked")).toHaveCount(0);
    await assertWidth();
    expect(errors).toEqual([]);
  });
}
