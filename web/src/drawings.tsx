// What stands where there is nothing to show: an empty glass being searched, a pipe that is cut, a
// glass that fell over. No words of their own; the line under each says what happened.
import "./shared.css";

export function Drawing({ kind }: { kind: "none" | "cut" | "drip" | "fell" }) {
  return (
    <span className={`dw dw-${kind}`} aria-hidden>
      {kind === "none" ? (
        <svg viewBox="0 0 200 130">
          <ellipse className="dw-shade" cx="92" cy="118" rx="54" ry="6" />
          <rect className="dw-glass" x="48" y="14" width="88" height="102" rx="20" />
          <path className="dw-water" d="M52 98q10-6 20 0t20 0 20 0 20 0v2q0 12-14 12H66q-14 0-14-12Z" />
          <path className="dw-shine" d="M60 34v44" />
          <g className="dw-lens"><circle cx="118" cy="60" r="24" /><path d="m136 78 20 20" /></g>
        </svg>
      ) : kind === "fell" ? (
        <svg viewBox="0 0 200 130">
          <path className="dw-water" d="M70 104q30-9 62-4 40 5 54 14 6 5-6 5H60q-12 0-8-7Z" />
          <g transform="rotate(-78 78 78)"><rect className="dw-glass" x="42" y="38" width="72" height="84" rx="17" /><path className="dw-shine" d="M53 56v36" /></g>
          <circle className="dw-drop" cx="150" cy="88" r="5" /><circle className="dw-drop b" cx="168" cy="96" r="3.5" />
        </svg>
      ) : (
        <svg viewBox="0 0 200 130">
          <path className="dw-pipe" d={kind === "cut" ? "M4 46h64M132 46h64" : "M4 46h192"} />
          <path className="dw-run" d="M4 46h64" /><path className="dw-cap" d="M70 32v28M130 32v28" />
          <path className="dw-water" d="M62 112q10-5 20 0t20 0 20 0 18 0v2q0 6-8 6H70q-8 0-8-6Z" />
          <circle className="dw-fall" cx="80" cy="56" r="5.5" /><circle className="dw-fall b" cx="80" cy="56" r="4" />
        </svg>
      )}
    </span>
  );
}
