import type { ReactNode } from "react";
import { useNarrow } from "./lib";

// Keep secondary records accessible without pushing the next tool off a phone screen.
export function ToolRecord({ title, children }: { title: string; children: ReactNode }) {
  const compact = useNarrow("(max-width: 930px)");
  return (
    <details className="card tool-record" open={!compact}>
      <summary>{title}</summary>
      <div className="record-body">{children}</div>
    </details>
  );
}
