// Records the demo video from the live app: Playwright drives a real browser on the testnet
// contracts (a virtual authenticator stands in for Face ID), then ffmpeg speeds up the waits and
// adds one caption per scene, Studio included. Needs the market in session for the fill.
//   npm run build && npx vite preview --port 4173 &
//   node scripts/video.mjs [out.mp4]
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { calibrate, recordingLead, studioScenes } from "./studio-scenes.mjs";

const url = process.env.URL ?? "http://localhost:4173/";
const out = resolve(process.argv[2] ?? "orbit7-demo.mp4");
const font = process.env.FONT ?? "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf";
const W = 1280;
const H = 720;
const raw = mkdtempSync(join(tmpdir(), "orbit7-video-"));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: raw, size: { width: W, height: H } } });
const page = await context.newPage();
const t0 = Date.now();
const scenes = [];
/** A new scene starts now; `speed` > 1 fast-forwards it in the video. */
const scene = (caption, speed = 1) => scenes.push({ t: (Date.now() - t0) / 1000, caption, speed });
const pause = (ms) => page.waitForTimeout(ms);
const tab = (name) => page.click(`.tabs button:has-text("${name}")`);
const scroll = async (y) => {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), y);
  await pause(900);
};

const cdp = await context.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
});

const mark = await calibrate(page, t0);
try {
  scene("", 4);
  await page.goto(url);
  await page.locator(".stocks:not(.archive-stocks) .stock").first().waitFor({ timeout: 60_000 });
  await page.locator(`.legend[aria-label="Two price sources"]`).count();
  scene("Seven US stocks in one token, on Stellar");
  await pause(3500);
  await page.locator(".stocks:not(.archive-stocks) .stock").nth(2).click();
  await pause(3000);
  await page.locator(".stocks:not(.archive-stocks) .stock").nth(2).click();

  scene("Sign up with a passkey: no seed phrase, no XLM", 3);
  await page.click(".onboard .cta");
  await page.locator(".trade").waitFor({ timeout: 180_000 });
  scene("$1,000 of testnet USDC, bought on the Stellar DEX for you");
  await pause(2500);

  scene("Buy $100 of sMAG7");
  await page.click('.presets button:has-text("$100")');
  await pause(1200);
  await page.click(".trade .cta");
  await page.locator(".order").waitFor({ timeout: 120_000 });
  scene("It fills at the next price both sources confirm", 4);
  await page.locator(".filled").waitFor({ timeout: 240_000 });
  scene("Filled");
  await pause(2500);
  await page.click(".filled");

  scene("Your portfolio, read back from the contracts");
  await tab("Portfolio");
  await pause(3500);
  scene("Borrow USDC against it on Blend");
  await page.locator(".borrow .cta").scrollIntoViewIfNeeded();
  await pause(1500);
  scene("Borrow USDC against it on Blend", 3);
  await page.click(".borrow .cta");
  await page.locator(".toast", { hasText: "Borrowed" }).waitFor({ timeout: 120_000 });
  scene("Borrowed: the sMAG7 stays yours, posted on Blend");
  await pause(4000);
  scene("Repay and take the sMAG7 back", 2);
  await page.click('.borrow button:has-text("Repay")');
  await page.locator(".toast", { hasText: "Repaid" }).waitFor({ timeout: 120_000 });
  await pause(2000);
  await scroll(0);

  scene("PriceGuard: fills only while the market is open and two Chainlink sources agree");
  await tab("Guard");
  await pause(3000);
  await scroll(700);
  await pause(2500);
  await scroll(1500);
  await pause(2500);
  await scroll(0);
  scene("Liquidity providers take the other side");
  await tab("Pool");
  await pause(3500);
  await studioScenes(page, scene, () => tab("Studio"));
  await scroll(0);

  scene("No wallet? Practice the round trip in a simulation, no funds");
  await page.evaluate(() => (location.hash = "#demo"));
  const practice = (name) => page.getByRole("button", { name });
  await practice(/Place buy/).click();
  await pause(1200);
  await practice(/Price gap/).click();
  await pause(1800);
  await practice(/Normal/).click();
  await pause(900);
  await practice(/Advance/).click();
  await pause(1800);

  scene("Orbit7 · Soroban testnet · github.com/mycyi1994-hash/STELLAR");
  await page.evaluate(() => (location.hash = "#market"));
  await page.locator(".stocks:not(.archive-stocks) .stock").first().waitFor({ timeout: 60_000 });
  await pause(3500);
} finally {
  await context.close();
  await browser.close();
}
const end = (Date.now() - t0) / 1000;
const webm = join(raw, readdirSync(raw).find((f) => f.endsWith(".webm")));
const lead = recordingLead(execFileSync, webm, mark);

// One trimmed, re-timed segment per scene, then the captions on the joined video.
const parts = [];
const captions = [];
let at = 0;
scenes.forEach((s, i) => {
  const until = i + 1 < scenes.length ? scenes[i + 1].t : end;
  if (until - s.t < 0.05) return;
  parts.push(`[0:v]trim=start=${Math.max(0, s.t + lead).toFixed(3)}:end=${(until + lead).toFixed(3)},setpts=(PTS-STARTPTS)/${s.speed}[v${parts.length}]`);
  const len = (until - s.t) / s.speed;
  if (s.caption) captions.push({ text: s.caption, from: at, to: at + len });
  at += len;
});
const esc = (t) => t.replace(/\\/g, "\\\\").replace(/'/g, "\u2019").replace(/:/g, "\\:").replace(/,/g, "\\,");
const draw = captions
  .map(
    (c) =>
      `drawtext=fontfile=${font}:text='${esc(c.text)}':fontsize=30:fontcolor=white:box=1:boxcolor=black@0.62:boxborderw=18:x=(w-text_w)/2:y=h-text_h-44:enable='between(t,${c.from.toFixed(2)},${c.to.toFixed(2)})'`,
  )
  .join(",");
const filter = `${parts.join(";")};${parts.map((_, i) => `[v${i}]`).join("")}concat=n=${parts.length}:v=1:a=0[j];[j]${draw},format=yuv420p[out]`;
writeFileSync(join(raw, "filter.txt"), filter);
execFileSync("ffmpeg", ["-y", "-i", webm, "-filter_complex_script", join(raw, "filter.txt"), "-map", "[out]", "-r", "30", "-c:v", "libx264", "-crf", "26", "-preset", "slow", "-movflags", "+faststart", out], { stdio: "inherit" });
console.log(`${out}: ${at.toFixed(0)} s from ${end.toFixed(0)} s recorded (video leads the script clock by ${lead.toFixed(2)} s)`);
