// Code in colours: enough of Rust and TypeScript to tell a comment, a string, a keyword, a type, a
// number and a call apart. No imports, so the tests can read it.

export type Ink = "note" | "str" | "key" | "type" | "num" | "call" | "attr" | null;
const KEYS = new Set("as async await const else export fn for from function if import impl in let match mod mut new pub return self struct trait type use while".split(" "));
const TOKEN = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")|(#\[[^\n]*\]$)|([A-Za-z_][\w]*)(!?)|(\d[\d_.]*)/gm;

/** The code cut into pieces, each with its ink; joined again they are the code, letter for letter. */
export function inks(code: string): { text: string; ink: Ink }[] {
  const out: { text: string; ink: Ink }[] = [];
  const add = (text: string, ink: Ink) => {
    const last = out[out.length - 1];
    if (last && last.ink === ink) last.text += text; else if (text) out.push({ text, ink });
  };
  let at = 0;
  for (const m of code.matchAll(TOKEN)) {
    add(code.slice(at, m.index), null);
    const [text, note, str, attr, word, bang] = m;
    at = m.index + text.length;
    const ink: Ink = note ? "note" : str ? "str" : attr ? "attr" : word
      ? KEYS.has(word) ? "key" : bang || code[at] === "(" ? "call" : /^[A-Z]/.test(word) || /^[iu]\d+$/.test(word) ? "type" : null
      : "num";
    add(text, ink);
  }
  add(code.slice(at), null);
  return out;
}
