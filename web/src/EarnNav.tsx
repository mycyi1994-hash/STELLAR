// The head of a page under a tab: back to the page it was opened from, and what this page is.
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

export function EarnHead({ title, back = "Earn", children }: { title: string; back?: "Earn" | "Portfolio"; children?: ReactNode }) {
  return (
    <header className="pl-head">
      <a className="pl-back" href={back === "Earn" ? "#pool" : "#portfolio"} aria-label={`Back to ${back}`} title={`Back to ${back}`}><ArrowLeft size={19} /></a>
      <h1>{title}</h1>
      {children}
    </header>
  );
}
