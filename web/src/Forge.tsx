// "Fake a price": the visitor changes the median in a report Chainlink's nodes really signed, and the
// live feed's contract is asked whether it takes it. Reads only; nothing is stored either way.
import { useRef, useState } from "react";
import { ArrowUpRight, BadgeCheck, CircleSlash, FileSignature } from "lucide-react";
import data from "../../replays/moments.json";
import { C, contractUrl } from "./units";
import SIGNED from "./signedErrors";
import { altered, signedPrice, type Incident, type SignedReport } from "./replayModel";
import { Stamps } from "./priceArt";
import "./replay.css";

const event = (data.events as unknown as Incident[])[0];
const moment = event.moments[0];
const report = (data.reports as unknown as Record<string, SignedReport>)[moment.primary];
const real = signedPrice(data as Parameters<typeof signedPrice>[0], moment);
const TRIES = [
  { price: real, label: "As signed" },
  { price: real + 0.01, label: "One cent more" },
  { price: Math.round(real * 1.1), label: "10% more" },
];
type Reply = { ok: boolean; word: string; why: string };

export default function Forge() {
  const [k, setK] = useState<number | null>(null);
  const [reply, setReply] = useState<Reply | "asking" | "down" | null>(null);
  const press = useRef(0);
  const send = async (i: number) => {
    const mine = ++press.current;
    setK(i);
    setReply("asking");
    let next: Reply | "down";
    try {
      const { verify } = await import("./replayCall");
      const r = await verify(event.symbol, i > 0 ? altered(report, TRIES[i].price) : report);
      next = r.ok
        ? { ok: true, word: "Accepted", why: `${r.signatures} Chainlink nodes signed $${r.price.toFixed(2)}` }
        : { ok: false, word: "Refused", why: `SignedFeed error ${r.code} · ${SIGNED[r.code] ?? "Unknown"}` + (r.code === 4 ? ": the nodes did not sign this price" : "") };
    } catch {
      next = "down";
    }
    // A later press wins over an earlier answer.
    if (press.current === mine) setReply(next);
  };
  const answer = reply && typeof reply === "object" ? reply : null;
  return (
    <div className="fg">
      <Stamps n={report.signatures.length} state={reply === "asking" ? "asking" : answer ? (answer.ok ? "yes" : "no") : "idle"} />
      <div className="fg-do">
      <div className="fg-report">
        <FileSignature size={22} />
        <span><b>{event.symbol} ${real.toFixed(2)}</b></span>
      </div>
      <div className="fg-tries" role="group" aria-label="The price to send">
        {TRIES.map((t, i) => (
          <button key={t.label} type="button" aria-pressed={k === i} aria-label={`${t.label}: $${t.price.toFixed(2)}`} onClick={() => void send(i)}>
            <b>${t.price.toFixed(2)}</b>
          </button>
        ))}
      </div>
      <div className={`rp-verdict ${answer ? (answer.ok ? "yes" : "no") : reply === "asking" ? "wait" : ""}`} aria-live="polite">
        {answer && !answer.ok ? <CircleSlash size={22} /> : <BadgeCheck size={22} />}
        <span>
          <b>{answer ? answer.word : reply === "asking" ? "Asking the contract" : reply === "down" ? "Testnet unreachable" : "Pick a price"}</b>
          {answer && <small>{answer.why}</small>}
        </span>
        <a className="fg-link" href={contractUrl(C.primaryFeed)} target="_blank" rel="noreferrer" aria-label="The contract on Stellar Expert"><ArrowUpRight size={16} /></a>
      </div>
      </div>
    </div>
  );
}
