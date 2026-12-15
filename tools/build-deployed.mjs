// Reproduce all testnet binaries with the Stellar CLI release that includes the optimizer.
// No signing keys or writes to any network. Keep the quorum fixture's optimized guard
// and clock separately because the public market uses their unoptimized builds.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import hedge from "../deployments/hedge-testnet.json" with { type: "json" };
import factory from "../deployments/factory-testnet.json" with { type: "json" };
import quorum from "../deployments/quorum-proof.json" with { type: "json" };
import backing from "../deployments/backing-testnet.json" with { type: "json" };

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const dir = "target/wasm32v1-none/release";
const wasm = (name) => dir + "/orbit7_" + name + ".wasm";
const digest = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
function build(...args) {
  execFileSync("stellar", ["contract", "build", "--locked", ...args], {
    stdio: "inherit",
  });
}
function compare(name, expected) {
  const got = digest(wasm(name));
  if (got !== expected)
    throw Error(name + ": expected " + expected + ", got " + got);
  console.log(name, got);
}
const version = execFileSync("stellar", ["version"], { encoding: "utf8" });
if (!/^stellar 30\.0\.1\b/m.test(version))
  throw Error("Use Stellar CLI 30.0.1 with additional-libs");
build("--optimize=true");
const studio = {
  hedge: hedge.wasmHash,
  weighted: factory.vaultHash,
  factory: factory.factoryHash,
  backing: backing.wasmHash,
  ...quorum.wasm,
  lab_fixture: digest("web/public/lab-fixture.wasm"),
};
for (const [name, expected] of Object.entries(studio)) compare(name, expected);
mkdirSync(dir + "/quorum", { recursive: true });
for (const name of ["clock", "guard"])
  copyFileSync(wasm(name), dir + "/quorum/orbit7_" + name + ".wasm");
const market = {
  clock: "88f764fb6e2814aeb7564ba70b88b20d426731f4da2d9b7b4abdb5272a95389f",
  guard: "84212bba2fa5d24803829c12422b25b74bc4de86c1850f5e7d4600b4053e6ac8",
  navfeed: "1f753495b27f09de8c7d8c34b5f57a0fb5d02bba48d7d1476242f9eddbbeceb8",
  index: "1da8b4d4ed577e14e266347a77fb3cc8357f8e25205f47bb7851759edcc15f67",
  oracle: "e9a56a2220e4fca8db2fb98cdffb28a5daff66a861c8af58fcb2f9f1b3ac3694",
};
for (const [name, expected] of Object.entries(market)) {
  build("--package", "orbit7-" + name, "--optimize=false");
  compare(name, expected);
}
