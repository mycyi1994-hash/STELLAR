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
  guard: "41ae75e1a48c8cfe99bf21c2ccf54ec4d48a02988becf760fb0fe64694c42233",
  navfeed: "11237fcdf6f8312ac7020577e8ee470ab52e5dcf49c4052ebf6acf15ae81fafe",
  index: "f79ef3e343fd382e81412f15cad5aab6794e9869235aec7d2f59d8b434a7880f",
  oracle: "d841c5e2a665c7cf8cf26dce9591a4b1c0c7f5b446ff4519a64235234e477523",
};
for (const [name, expected] of Object.entries(market)) {
  build("--package", "orbit7-" + name, "--optimize=false");
  compare(name, expected);
}
