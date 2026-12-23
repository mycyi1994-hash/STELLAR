// The head of an Earn page under the hub: back to everything one can earn on, and what this page is.
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

export function EarnHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="pl-head">
      <a className="pl-back" href="#pool" aria-label="Back to Earn" title="Back to Earn"><ArrowLeft size={19} /></a>
      <h1>{title}</h1>
      {children}
    </header>
  );
}
