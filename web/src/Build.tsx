// The Build tab: how a lending app uses the guard. Code first; every block is taken from the examples.
import { Suspense, lazy, useEffect } from "react";
import { ArrowUpRight, Download } from "lucide-react";
import { Code } from "./Code";
import { REPO } from "./Evidence";
import ERRORS from "./guardErrors";
import SIGNED from "./signedErrors";
import { BUNDLE, RUST, TYPESCRIPT } from "./snippets";
import { CopyButton } from "./ui";
import { C } from "./units";
import { Verified } from "./verified";
import "./tabs/build.css";

declare const __SDK_VERSION__: string;

// The loan signs and sends: its code, and the Stellar SDK with it, load after the page.
const StrictLoan = lazy(() => import("./StrictLoan"));

const SDK = `orbit7-sdk-${__SDK_VERSION__}.tgz`;
const INSTALL = `npm install https://mycyi1994-hash.github.io/STELLAR/${SDK}`;
const MEANS: Record<number, string> = {
  4: "Weekend or holiday",
  5: "Not confirmed in the last 5 minutes",
  9: "The sources disagree",
  14: "Not a price",
  19: "USDC more than 2% off $1",
  24: "Open by the calendar, but nothing trades",
};
/** SignedFeed numbers its own errors: its 4 is not the guard's 4. */
const SIGNED_MEANS: Record<number, string> = {
  2: "No price for this stock here",
  3: "A report for another feed",
  4: "A signature that is not a node's",
  5: "Too few nodes signed",
  6: "Not a Chainlink report",
  7: "Not a price",
  8: "Signed later than the ledger's time",
};

export function Build() {
  // `#build/loan` opens Build at the loan: after the app's own scroll to the top, and once more
  // when the code blocks above it have their final height, unless the reader has moved meanwhile.
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    const go = () => {
      timers.forEach(clearTimeout);
      if (location.hash !== "#build/loan") return;
      let put = -1;
      const scroll = () => {
        if (put >= 0 && Math.abs(scrollY - put) > 4) return;
        document.getElementById("b-loan")?.scrollIntoView({ block: "start" });
        put = scrollY;
      };
      timers = [60, 500, 1400].map((ms) => setTimeout(scroll, ms));
    };
    go();
    addEventListener("hashchange", go);
    return () => {
      timers.forEach(clearTimeout);
      removeEventListener("hashchange", go);
    };
  }, []);
  return (
    <main className="view bd">
      <header className="gd-head">
        <h1>Build</h1>
        <p>Three ways to use the guard. No key, no fee, no sign-up with us.</p>
      </header>

      <section className="bd-step">
        <div>
          <h2>In your contract</h2>
          <p>Ask for the price where you need it. If there is none, your call fails with the reason.</p>
          <div className="bd-id"><span>Strict guard · two signed prices · regular hours<Verified name="orbit7-strict-guard" id={C.strictGuard} /></span><code>{C.strictGuard}</code><CopyButton text={C.strictGuard} label="Copy the strict guard's address" /></div>
          <div className="bd-id"><span>24/5 guard · at night Binance is the second source<Verified name="orbit7-guard" id={C.guard} /></span><code>{C.guard}</code><CopyButton text={C.guard} label="Copy the 24/5 guard's address" /></div>
          <p className="bd-which">With real money, lend on the strict one. We run a Blend pool on each.</p>
          <a className="text-link" href={`${REPO}/blob/main/examples/lender/src/lib.rs`} target="_blank" rel="noreferrer">A whole lender in one short file <ArrowUpRight size={15} aria-hidden /></a>
        </div>
        <Code lang="Rust" code={RUST} />
      </section>

      <section className="bd-step">
        <div>
          <h2>On your screen</h2>
          <p>Show the price, or say why borrowing is paused.</p>
          <div className="bd-id"><span>Install</span><code>{INSTALL}</code><CopyButton text={INSTALL} label="Copy the install command" /></div>
          <a className="text-link" href={`./${SDK}`} download>Or download the file <Download size={15} aria-hidden /></a>
        </div>
        <Code lang="TypeScript" code={TYPESCRIPT} />
      </section>

      <section className="bd-step">
        <div>
          <h2>Price and loan together</h2>
          <p>Your user carries Chainlink's newest signed price into the same transaction. Both happen, or neither.</p>
          <a className="text-link" href={`${REPO}/tree/main/contracts/bundle`} target="_blank" rel="noreferrer">How Bundle works <ArrowUpRight size={15} aria-hidden /></a>
        </div>
        <Code lang="TypeScript" code={BUNDLE} />
      </section>

      <Suspense fallback={<section className="bd-step bd-run" id="b-loan" aria-busy="true"><div><h2>Try the loan</h2></div></section>}>
        <StrictLoan />
      </Suspense>

      <p className="bd-note">This is a testnet. Before real money, note that Chainlink asks everyone who builds on its stock feeds to <a href="https://docs.chain.link/data-feeds/tokenized-equity-feeds" target="_blank" rel="noreferrer">contact it first</a>. We have not done so yet.</p>

      <section className="card bd-codes">
        <h2>When there is no price</h2>
        <div className="bd-two">
          <div>
            <h3>PriceGuard <small>asked for a price</small></h3>
            <dl>
              {Object.entries(ERRORS).map(([code, name]) => (
                <div key={code}><dt><b>{code}</b> <code>{name}</code></dt><dd>{MEANS[Number(code)]}</dd></div>
              ))}
            </dl>
          </div>
          <div>
            <h3>SignedFeed <small>given a report</small></h3>
            <dl>
              {Object.entries(SIGNED).map(([code, name]) => (
                <div key={code}><dt><b>{code}</b> <code>{name}</code></dt><dd>{SIGNED_MEANS[Number(code)]}</dd></div>
              ))}
            </dl>
          </div>
        </div>
      </section>
    </main>
  );
}
