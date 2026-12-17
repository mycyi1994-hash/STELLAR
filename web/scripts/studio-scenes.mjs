// The Studio part of the demo video (scripts/video.mjs), with the marker frame that lines the
// captions up with the recording. Starts on the Studio factory page.
export async function studioScenes(page, scene, enter = async () => {}) {
  const pause = (ms) => page.waitForTimeout(ms);
  const nav = () => page.getByRole("navigation", { name: "Studio tools" });
  const preset = (name) => page.getByRole("button", { name, exact: true });

  scene("Studio: build your own index from the seven");
  await enter();
  await preset("Cloud").waitFor({ timeout: 60_000 });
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

  scene("Proof center: live reads, cross-checked against Chainlink on Base and Arbitrum");
  await nav().getByText("Proof").click();
  await pause(2000);
  await page.getByRole("button", { name: "Check source rounds" }).click();
  await page.locator(".audit summary").first().waitFor({ timeout: 40_000 }).catch(() => {});
  await pause(3000);

  scene("Every Studio result links to a testnet transaction");
  const records = page.locator("details.proof-history");
  if (!(await records.evaluate((d) => d.open))) await records.locator(":scope > summary").click();
  await page.getByRole("button", { name: "Hybrid", exact: true }).scrollIntoViewIfNeeded();
  await pause(800);
  await page.getByRole("button", { name: "Hybrid", exact: true }).click();
  await pause(1500);
  await page.getByRole("button", { name: /Redeem 5/ }).click();
  await pause(2500);
}

/**
 * Shows one magenta frame and returns when it was asked for on the script's clock. recordingLead
 * finds that frame in the recording, so scene times map onto video times, paint delay included.
 */
export async function calibrate(page, t0) {
  const at = (Date.now() - t0) / 1000;
  await page.setContent('<html><body style="margin:0;height:100vh;background:#ff00ff"></body></html>');
  await page.waitForTimeout(500);
  return at;
}

/** Video time minus script time, from the magenta frame shown by calibrate (0 if it is not found). */
export function recordingLead(execFileSync, webm, markAt) {
  const rgb = execFileSync("ffmpeg", ["-v", "error", "-t", "15", "-i", webm, "-vf", "fps=30,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], {
    maxBuffer: 1 << 20,
  });
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    if (rgb[i] > 200 && rgb[i + 1] < 90 && rgb[i + 2] > 200) return i / 3 / 30 - markAt;
  }
  return 0;
}
