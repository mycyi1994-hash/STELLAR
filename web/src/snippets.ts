// The code shown on Home and Build. examples/lender/src/lib.rs is the first in full, sdk/README.md has the
// others; web/tests/snippets.test.mjs checks that they still say the same.

export const RUST = `#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn checked_prices(env: Env, assets: Vec<Symbol>) -> Vec<i128>;
}

// No price, no loan: the call fails with the reason.
let price = GuardClient::new(env, &guard)
    .checked_prices(&vec![env, symbol_short!("NVDA")])
    .get_unchecked(0); // 8 decimals`;

export const TYPESCRIPT = `import { Orbit7 } from "@orbit7/sdk";

const orbit7 = new Orbit7(); // the strict guard; { strict: false } asks the 24/5 one
const nvda = await orbit7.price("NVDA");

if (nvda.ok) console.log(nvda.price);
else console.log(nvda.reason); // "StalePrice" outside regular hours`;

export const BUNDLE = `// Your own contract client, not simulated yet.
const call = await lender.borrow(
  { user, shares, dollars },
  { simulate: false },
);
const tx = await orbit7.withPrices(["NVDA"], call);
await tx.signAndSend();`;
