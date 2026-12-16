// Records a short Studio segment from the live app and splices it into an existing demo video,
// so Studio can join the demo while the US market is closed (the main recording needs a fill).
// The input video is cut at --at seconds and resumes at --resume seconds; the Studio segment
// goes in between with one caption per scene, in the same style as scripts/video.mjs.
//   URL=https://mycyi1994-hash.github.io/STELLAR/ node scripts/video-studio.mjs public/demo.mp4 out.mp4 --at 72.33 --resume 72.56
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0 || !args[i + 1]) throw new Error(`Missing ${name} <seconds>`);
  return Number(args[i + 1]);
};
const [input, output] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!input || !output) throw new Error("Usage: video-studio.mjs <in.mp4> <out.mp4> --at <s> --resume <s>");
const cutAt = flag("--at");
const resumeAt = flag("--resume");
const url = process.env.URL ?? "http://localhost:4173/";
const font = process.env.FONT ?? "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf";
const W = 1280;
const H = 720;
const raw = mkdtempSync(join(tmpdir(), "orbit7-studio-video-"));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: raw, size: { width: W, height: H } } });
const page = await context.newPage();
const t0 = Date.now();
const scenes = [];
const scene = (caption, speed = 1) => scenes.push({ t: (Date.now() - t0) / 1000, caption, speed });
const pause = (ms) => page.waitForTimeout(ms);
const nav = () => page.getByRole("navigation", { name: "Studio tools" });

try {
  scene("", 6);
  await page.goto(new URL("#studio/factory", url).href);
  await page.getByRole("button", { name: "Cloud", exact: true }).waitFor({ timeout: 60_000 });
  await pause(1500);

  scene("Studio: build your own index from the seven");
  await pause(1800);
  await page.getByRole("button", { name: "Cloud", exact: true }).click();
  await pause(1600);
  await page.getByRole("button", { name: "Social", exact: true }).click();
  await pause(1600);
  await page.getByRole("button", { name: "AI", exact: true }).click();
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
} finally {
  await context.close();
  await browser.close();
}
const end = (Date.now() - t0) / 1000;
const webm = join(raw, readdirSync(raw).find((f) => f.endsWith(".webm")));
// The recording starts a little before t0; shift scene times by that lead so captions match the cuts.
const probed = execFileSync("ffprobe", ["-v", "error", "-count_packets", "-show_entries", "format=duration", "-of", "csv=p=0", webm]).toString().trim();
const lead = Number.isFinite(Number(probed)) ? Math.max(0, Number(probed) - end) : 0;

const parts = [];
const captions = [];
let at = cutAt;
scenes.forEach((s, i) => {
  const until = i + 1 < scenes.length ? scenes[i + 1].t : end;
  if (until - s.t < 0.05) return;
  parts.push(`[1:v]trim=start=${(s.t + lead).toFixed(3)}:end=${(until + lead).toFixed(3)},setpts=(PTS-STARTPTS)/${s.speed},fps=30,setsar=1[s${parts.length}]`);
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
const head = `[0:v]trim=end=${cutAt},setpts=PTS-STARTPTS,fps=30,setsar=1[head]`;
const tail = `[0:v]trim=start=${resumeAt},setpts=PTS-STARTPTS,fps=30,setsar=1[tail]`;
const joined = `[head]${parts.map((_, i) => `[s${i}]`).join("")}[tail]concat=n=${parts.length + 2}:v=1:a=0[j]`;
const filter = `${head};${tail};${parts.join(";")};${joined};[j]${draw},format=yuv420p[out]`;
writeFileSync(join(raw, "filter.txt"), filter);
execFileSync("ffmpeg", ["-y", "-i", resolve(input), "-i", webm, "-filter_complex_script", join(raw, "filter.txt"), "-map", "[out]", "-r", "30", "-c:v", "libx264", "-crf", "26", "-preset", "slow", "-movflags", "+faststart", resolve(output)], { stdio: "inherit" });
console.log(`${output}: Studio segment ${(at - cutAt).toFixed(0)} s from ${end.toFixed(0)} s recorded, spliced at ${cutAt} s (recording lead ${lead.toFixed(2)} s)`);
