// The Studio part of the demo video, shared by scripts/video.mjs (full recording) and
// scripts/video-studio.mjs (splice into an earlier recording). Starts on the Studio factory page.
export async function studioScenes(page, scene) {
  const pause = (ms) => page.waitForTimeout(ms);
  const nav = () => page.getByRole("navigation", { name: "Studio tools" });
  const preset = (name) => page.getByRole("button", { name, exact: true });
  await preset("Cloud").waitFor({ timeout: 60_000 });

  scene("Studio: build your own index from the seven");
  await pause(1800);
  await preset("Cloud").click();
  await pause(1600);
  await preset("Social").click();
  await pause(1600);
  await preset("AI").click();
  await pause(1500);

  scene("Demo lab: what the guard does in eight cases, even on weekends");
  await nav().getByText("Demo lab").click();
  const toggle = page.locator(".olab-output button");
  await toggle.waitFor({ timeout: 30_000 });
  await pause(1500);
  await toggle.click();
  await pause(1800);
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Next scenario" }).click();
    await pause(1400);
    await toggle.click();
    await pause(1600);
  }

  scene("LP risk: test a hedge on real price history before you launch");
  await nav().getByText("LP risk").click();
  await pause(2500);
  await page.evaluate(() => window.scrollTo({ top: 380, behavior: "smooth" }));
  await pause(3000);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await pause(600);

  scene("Every Studio result links to a testnet transaction");
  await nav().getByText("Proof").click();
  await pause(2500);
  await page.getByRole("button", { name: "Hybrid", exact: true }).click();
  await pause(1500);
  await page.getByRole("button", { name: /Redeem 5/ }).click();
  await pause(2500);
}

/** Seconds the browser recording started before the script's clock, so captions line up with cuts. */
export function recordingLead(execFileSync, webm, end) {
  const probed = execFileSync("ffprobe", ["-v", "error", "-count_packets", "-show_entries", "format=duration", "-of", "csv=p=0", webm])
    .toString()
    .trim();
  return Number.isFinite(Number(probed)) ? Math.max(0, Number(probed) - end) : 0;
}
