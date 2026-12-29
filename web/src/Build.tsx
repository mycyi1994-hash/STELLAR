// The Build tab: how a lending app uses the guard. Code first; every block is taken from the examples.
import { Suspense, lazy, useEffect } from "react";
import { Activity, ArrowUpRight, CalendarX2, ChevronDown, CircleAlert, CircleDollarSign, CircleHelp, Fingerprint, Hourglass, Moon, Route, Scale, TimerReset, Users } from "lucide-react";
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
  5: "Fewer than two current sources",
  9: "The sources disagree",
  14: "Not a price",
  19: "USDC more than 2% off $1",
  24: "Open by the calendar, but nothing trades",
};
const GUARD_ICON: Record<number, typeof Moon> = { 4: Moon, 5: Hourglass, 9: Scale, 14: CircleAlert, 19: CircleDollarSign, 24: Activity };
const SIGNED_ICON: Record<number, typeof Moon> = { 2: CircleHelp, 3: Route, 4: Fingerprint, 5: Users, 6: CalendarX2, 7: CircleAlert, 8: TimerReset };
/** A contract's codes, a tile each. */
function Codes({ of, means, icon }: { of: Record<number, string>; means: Record<number, string>; icon: Record<number, typeof Moon> }) {
  return (
    <dl>
      {Object.entries(of).map(([code, name]) => {
        const Ico = icon[Number(code)] ?? CircleAlert;
        return <div key={code}><i aria-hidden><Ico size={22} /></i><dt><b>{code}</b> <code>{name}</code></dt><dd>{means[Number(code)]}</dd></div>;
      })}
    </dl>
  );
}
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
        <h1>Developers</h1>
      </header>

      <section className="bd-step">
        <div>
          <h2>In your contract</h2>
          <div className="bd-id"><span>Strict guard<Verified name="orbit7-strict-guard" id={C.strictGuard} /></span><code>{C.strictGuard}</code><CopyButton text={C.strictGuard} label="Copy the strict guard's address" /></div>
          <div className="bd-id"><span>24/5 guard<Verified name="orbit7-guard" id={C.guard} /></span><code>{C.guard}</code><CopyButton text={C.guard} label="Copy the 24/5 guard's address" /></div>
          <a className="text-link" href={`${REPO}/blob/main/examples/lender/src/lib.rs`} target="_blank" rel="noreferrer">Example lender <ArrowUpRight size={15} aria-hidden /></a>
        </div>
        <Code lang="Rust" code={RUST} />
      </section>

      <section className="bd-step">
        <div>
          <h2>In your app</h2>
          <div className="bd-id"><span>Install</span><code>{INSTALL}</code><CopyButton text={INSTALL} label="Copy the install command" /></div>
        </div>
        <Code lang="TypeScript" code={TYPESCRIPT} />
      </section>

      <section className="bd-step">
        <div>
          <h2>Price and loan in one transaction</h2>
          <a className="text-link" href={`${REPO}/tree/main/contracts/bundle`} target="_blank" rel="noreferrer">Bundle <ArrowUpRight size={15} aria-hidden /></a>
        </div>
        <Code lang="TypeScript" code={BUNDLE} />
      </section>

      <Suspense fallback={<section className="bd-step bd-run" id="b-loan" aria-busy="true"><div><h2>Try the loan</h2></div></section>}>
        <StrictLoan />
      </Suspense>

      <details className="card bd-codes fold">
        <summary><h2>Error codes</h2><ChevronDown size={18} className="fold-chev" aria-hidden /></summary>
        <div className="bd-two">
          <div>
            <h3>PriceGuard</h3>
            <Codes of={ERRORS} means={MEANS} icon={GUARD_ICON} />
          </div>
          <div>
            <h3>SignedFeed</h3>
            <Codes of={SIGNED} means={SIGNED_MEANS} icon={SIGNED_ICON} />
          </div>
        </div>
      </details>
    </main>
  );
}
