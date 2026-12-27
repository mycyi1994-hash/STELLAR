// The figures a pool is judged by, in one line under its name.
import type { ReactNode } from "react";

/** `v` null: not read yet, a placeholder in its place. */
export function Facts({ of, label }: { of: { k: string; v: ReactNode | null; mark?: string }[]; label: string }) {
  return (
    <dl className="facts" aria-label={label} style={{ ["--n" as string]: of.length }}>
      {of.map((x) => <div key={x.k}><dt>{x.mark && <i className={x.mark} aria-hidden />}{x.k}</dt><dd>{x.v ?? <span className="sk" />}</dd></div>)}
    </dl>
  );
}
