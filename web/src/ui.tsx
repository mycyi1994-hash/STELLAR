// Small shared pieces: account chip, sheet, progress track, countdown ring.
import { ReactNode, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy, ExternalLink, FingerprintPattern, Info, KeyRound, LoaderCircle, LogOut, RefreshCw, Wallet, X } from "lucide-react";
import type { Account } from "./account";
import { short } from "./lib";

/** `page` holds a full screen, for a tab whose page is taller than the spinner (the footer stays below the fold). */
/** A testnet read that failed: one voice everywhere ("Testnet slow" or "Testnet unreachable",
 * with Retry where nothing retries on its own). */
export function NetStatus({ slow = false, retry, busy = false }: { slow?: boolean; retry?: () => void; busy?: boolean }) {
  return (
    <div className="tool-status held net-status" role="status">
      <strong>{slow ? "Testnet slow" : "Testnet unreachable"}</strong>
      {retry && (
        <button className="chip in" onClick={retry} disabled={busy}>
          <RefreshCw size={14} className={busy ? "spin-ico" : undefined} /> Retry
        </button>
      )}
    </div>
  );
}
/** Whether an explained error is the network, not the contract. */
export const isNetError = (msg: string) => /^Testnet (unreachable|is slow|slow)/i.test(msg);

export function Skeleton({ page = false }: { page?: boolean }) {
  return (
    <div className={page ? "skeleton skeleton-page" : "skeleton"} aria-label="Loading">
      <div className="orbit">
        <div className="ring" />
        <div className="ring r2" />
        <div className="core">
          <LoaderCircle className="spin-ico" size={30} />
        </div>
      </div>
    </div>
  );
}

/** A card heading: an icon and one or two words, with an optional control on the right. */
export function Head({ icon, title, right }: { icon: ReactNode; title: string; right?: ReactNode }) {
  return (
    <div className="head">
      <span className="head-ico">{icon}</span>
      <h2>{title}</h2>
      {right && <div className="head-right">{right}</div>}
    </div>
  );
}

function hue(a: string) {
  let x = 0;
  for (const ch of a) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  return x % 360;
}
export function Avatar({ addr, size = 30 }: { addr: string; size?: number }) {
  const a = hue(addr);
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, background: `conic-gradient(from ${a}deg, hsl(${a} 90% 60%), hsl(${(a + 120) % 360} 90% 55%), hsl(${(a + 240) % 360} 90% 60%), hsl(${a} 90% 60%))` }}
    />
  );
}
export const explorerOf = (addr: string) => `https://stellar.expert/explorer/testnet/${addr.startsWith("G") ? "account" : "contract"}/${addr}`;

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <button
      className="icon-btn sm"
      aria-label={done ? "Copied" : failed ? "Copy failed. Retry " + label : label}
      title={failed ? "Clipboard unavailable. Select and copy the address." : label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setFailed(false);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          setFailed(true);
        }
      }}
    >
      {done ? <Check size={16} /> : failed ? <X className="down" size={16}/> : <Copy size={16} />}
      {/* the result is said, not only shown: a changed aria-label is not announced */}
      <span className="sr-only" role="status">{done ? "Copied" : failed ? "Clipboard unavailable. Select and copy the address." : ""}</span>
    </button>
  );
}

export function AccountChip({ me, onForget }: { me: Account; onForget: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return (
    <div className="acct" ref={root} onKeyDown={e => {
      if (open && e.key === "Escape") {
        setOpen(false);
        root.current?.querySelector("button")?.focus();
      }
    }}>
      <button className="addr" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Account">
        <Avatar addr={me.address} />
        <span className="addr-text mono">{short(me.address)}</span>
        <ChevronDown size={15} aria-hidden />
      </button>
      {open && (
        <div className="menu">
          <div className="menu-row mono">
            {me.kind === "passkey" ? <FingerprintPattern size={16} /> : me.kind === "wallet" ? <Wallet size={16} /> : <KeyRound size={16} />} {short(me.address)}
            <CopyButton text={me.address} label="Copy address" />
          </div>
          <a className="menu-row" href={explorerOf(me.address)} target="_blank" rel="noreferrer">
            <ExternalLink size={16} /> Explorer
          </a>
          <button className="menu-row danger" onClick={() => confirm("Forget this account on this device? Its test funds stay on Stellar; only the same passkey, wallet or key can reach them again.") && onForget()}>
            <LogOut size={16} /> Forget
          </button>
        </div>
      )}
    </div>
  );
}

export function SheetView({ children, onClose, label }: { children: ReactNode; onClose: () => void; label: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}

export type Step = { icon: ReactNode; label: string; state: "done" | "now" | "todo" };
export function Track({ steps }: { steps: Step[] }) {
  return (
    <ol className="track">
      {steps.map((s, i) => (
        <li key={i} className={s.state} aria-current={s.state === "now" ? "step" : undefined}>
          <span className="sr-only">{s.state === "done" ? "Done: " : s.state === "now" ? "Current: " : "Next: "}</span>
          <span className="node">{s.state === "done" ? <Check size={20} /> : s.icon}</span>
          <span className="lbl">{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

export function Countdown({ left, total, size = 40 }: { left: number; total: number; size?: number }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <span className="countdown" style={{ width: size, height: size }}>
      <svg viewBox="0 0 36 36" aria-hidden>
        <circle cx="18" cy="18" r={r} className="track-c" />
        <circle cx="18" cy="18" r={r} className="prog" strokeDasharray={`${(left / total) * c} ${c}`} />
      </svg>
      <b>{left}</b>
    </span>
  );
}

// Long explanations stay behind an info icon and open as a small popover, so layouts keep their shape.
export function More({ children, label = "Details", align = "left" }: { children: ReactNode; label?: string; align?: "left" | "right" }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const d = ref.current;
      if (d?.open && !d.contains(e.target as Node)) d.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && ref.current) ref.current.open = false;
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, []);
  // Keep the popover inside the viewport: shift it sideways if it would spill over an edge.
  function place() {
    const d = ref.current;
    const body = d?.querySelector<HTMLElement>(".more-body");
    if (!d?.open || !body) return;
    body.style.transform = "";
    const r = body.getBoundingClientRect();
    const edge = 12;
    const room = document.documentElement.clientWidth - edge;
    const dx = r.right > room ? room - r.right : r.left < edge ? edge - r.left : 0;
    if (dx) body.style.transform = `translateX(${Math.round(dx)}px)`;
  }
  return (
    <details ref={ref} className={"more " + align} onToggle={place}>
      <summary aria-label={label} title={label} onClick={() => requestAnimationFrame(place)}>
        <Info size={15} />
      </summary>
      <div className="more-body" role="note">
        {children}
      </div>
    </details>
  );
}

/** A card heading with its explanation behind an info icon on the right. */
export function Titled({ title, children, as = "h2", inline = false }: { title: ReactNode; children: ReactNode; as?: "h1" | "h2" | "h3"; inline?: boolean }) {
  const Heading = as;
  return (
    <div className={inline ? "titled inline" : "titled"}>
      <Heading>{title}</Heading>
      <More align={inline ? "left" : "right"}>{children}</More>
    </div>
  );
}
