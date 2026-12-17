// Capture the local simulation with Playwright. No network requests outside the local app.
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const url = new URL("#demo", process.env.URL || "http://127.0.0.1:4173/");
if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw Error("Use a local preview");
const tmp = mkdtempSync(join(tmpdir(), "orbit7-tour-"));
const browser = await chromium.launch({ executablePath: process.env.ORBIT_CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort(),
  );
  await page.goto(url.href);
  await page.getByRole("heading", { name: "Trade the seven" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const frames = [];
  async function capture(seconds, button) {
    if (button) await page.getByRole("button", { name: button }).click();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(180);
    const name = frames.length + ".png";
    await page.screenshot({ path: join(tmp, name) });
    frames.push("file " + name + "\nduration " + seconds);
  }
  await capture(3);
  await capture(3, /Place buy/);
  await capture(4, /Price gap/);
  await capture(3, /Normal/);
  await capture(3, /Signer C/);
  await capture(3, /Signer B/);
  await capture(2, /Restore normal/);
  await capture(4, /Advance/);
  await capture(4, /Borrow \$/);
  await capture(3, /Repay \$/);
  await capture(4, /Sell all/);
  writeFileSync(join(tmp, "shots.txt"), frames.join("\n") + "\nfile " + (frames.length - 1) + ".png\n");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "concat",
    "-i",
    join(tmp, "shots.txt"),
    "-vf",
    "fps=15,format=yuv420p",
    "-c:v",
    "libx264",
    "-crf",
    "18",
    "-movflags",
    "+faststart",
    resolve(process.argv[2] || "practice.mp4"),
  ]);
} finally {
  await browser.close();
  rmSync(tmp, { force: true, recursive: true });
}
