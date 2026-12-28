// Earn → Borrow and lend (#pool/borrow, #pool/lend): one page for the one lending pool. Cash goes out
// of it against tokens put up, and comes into it from those who lend; what the first pay is what the
// second earn. The switch in the head turns the page from one side to the other, and the figures
// under it, the pool's own, stay where they are.
import { ReactNode, useState } from "react";
import type { Account } from "./account";
import { BorrowTab } from "./borrowPage";
import { Holdings, type Market, usd7 } from "./chain";
import { EarnHead } from "./EarnNav";
import { Facts } from "./Facts";
import { LendTab, useLent } from "./lend";
import type { Toast } from "./lib";
import { aprText } from "./portfolioModel";

type Side = "borrow" | "lend";

export function LoansTab({ side: from, m, me, connecting, h, now, refresh, toast, start }: { side: Side; m: Market | null; me: Account | null; connecting: boolean; h: Holdings | null; now: number; refresh: () => Promise<unknown>; toast: (t: Toast) => void; start: ReactNode }) {
  const { lent, reload } = useLent(me?.address);
  const [side, setSide] = useState<Side>(from);
  // The address follows the switch without an entry of its own: Back leaves the page.
  const turn = (to: Side) => { setSide(to); history.replaceState(history.state, "", `#pool/${to}`); };
  const none = lent === null ? "–" : null;
  return (
    <div className="ld bw">
      <EarnHead title="Borrow and lend">
        <div className="seg ln-turn" role="tablist" aria-label="Side">
          {(["borrow", "lend"] as const).map((s) => <button key={s} role="tab" aria-selected={side === s} className={side === s ? "on" : ""} onClick={() => turn(s)}>{s === "borrow" ? "Borrow" : "Lend"}</button>)}
        </div>
      </EarnHead>
      <Facts label="The pool" of={[
        { k: "Borrowers pay a year", v: lent ? aprText(lent.cost) : none },
        { k: "Lenders earn a year", v: lent ? aprText(lent.apr) : none },
        { k: "Lent to the pool", v: lent ? usd7(lent.supplied, 0) : none },
        { k: "Borrowed from it", v: lent ? usd7(lent.borrowed, 0) : none },
      ]} />
      {side === "borrow"
        ? <BorrowTab m={m} me={me} connecting={connecting} h={h} now={now} refresh={async () => { await Promise.all([refresh(), reload()]); }} toast={toast} start={start} />
        : <LendTab lent={lent} reload={reload} me={me} h={h} refresh={refresh} toast={toast} start={start} />}
    </div>
  );
}
