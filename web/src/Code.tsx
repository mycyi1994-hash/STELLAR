// A code block with a copy button, in colours (paintCode.ts).
import { CopyButton } from "./ui";
import { inks } from "./paintCode";
import "./code.css";

export function Code({ code, lang }: { code: string; lang: string }) {
  return (
    <figure className="code">
      <figcaption><CopyButton text={code} label={`Copy the ${lang} code`} /></figcaption>
      <pre tabIndex={0}><code>{inks(code).map((x, i) => (x.ink ? <span key={i} className={`ck-${x.ink}`}>{x.text}</span> : x.text))}</code></pre>
    </figure>
  );
}
