// A code block with a copy button. Comments are dimmed; nothing else is coloured.
import { CopyButton } from "./ui";
import "./code.css";

export function Code({ code, lang }: { code: string; lang: string }) {
  return (
    <figure className="code">
      <figcaption>{lang}<CopyButton text={code} label={`Copy the ${lang} code`} /></figcaption>
      <pre tabIndex={0}><code>{code.split(/(\/\/.*)/).map((part, i) => (i % 2 ? <span key={i} className="code-note">{part}</span> : part))}</code></pre>
    </figure>
  );
}
