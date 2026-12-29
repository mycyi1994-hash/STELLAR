// An auto-buy drawn as a calendar: five weeks from this one, a coin on each day it buys, and beside
// them the coins it has bought already.
import type { CSSProperties } from "react";
import "./worthChart.css";

const DAY = 86_400;
const day = (t: number) => { const d = new Date(t * 1000); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000; };

export function Calendar({ now, next, every, left, done = 0 }: { now: number; /** The next buy, in seconds. */ next: number; every: number; left: number; done?: number }) {
  const today = day(now), first = today - new Date(today * 1000).getDay() * DAY;
  const buys = new Set(Array.from({ length: Math.min(left, 60) }, (_, i) => day(Math.max(next, now) + i * every)));
  const cells = Array.from({ length: 35 }, (_, i) => day(first + i * DAY + DAY / 2));
  const upcoming = [...buys].sort((a, b) => a - b)[0];
  const pile = Math.min(done, 12);
  return (
    <div className="ab-cal" role="img" aria-label={`${left} buys to come, ${done} made`}>
      <div className="ab-cal-days">
        {cells.map((t, i) => <span key={t} className={[t === today && "now", t < today && "past", t === upcoming && "next"].filter(Boolean).join(" ")}>{buys.has(t) && <img alt="" src="./smag7.svg" draggable={false} style={{ animationDelay: `${i * 22}ms` }} />}</span>)}
      </div>
      {pile > 0 && <div className="ab-cal-pile" aria-hidden>{Array.from({ length: pile }, (_, i) => <i key={i} style={{ bottom: 6 + i * 9, animationDelay: `${i * 80}ms` } as CSSProperties} />)}</div>}
    </div>
  );
}
