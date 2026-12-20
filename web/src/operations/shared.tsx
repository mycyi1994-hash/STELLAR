import { useEffect, useState } from "react";
import { NetStatus, isNetError } from "../ui";
import { plainError } from "../ToolRecord";
import { ExternalLink, RefreshCw } from "lucide-react";
import { contractUrl, txUrl } from "../chain";
import { short } from "../lib";
export function Tx({ id, label, name }: { id: string; label: string; name?: string }) {
  return (
    <a className="op-tx" href={txUrl(id)} target="_blank" rel="noreferrer" aria-label={name}>
      {label}
      <ExternalLink size={14} />
    </a>
  );
}
// G… is an account, C… a contract: each opens its own explorer page.
const accountUrl = (id: string) => contractUrl(id).replace("/contract/", "/account/");
export function AddressLink({ id }: { id: string }) {
  return (
    <a className="op-tx" title={id} href={id.startsWith("G") ? accountUrl(id) : contractUrl(id)} target="_blank" rel="noreferrer">
      {short(id)} <ExternalLink size={14} />
    </a>
  );
}
export function Query<T>({
  load,
  children,
  title = "Read contract",
}: {
  title?: string;
  load: () => Promise<T>;
  children: (result: T) => React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [value, show] = useState<T | null>(null);
  const [error, warn] = useState("");
  async function sync() {
    setBusy(true);
    show(null);
    warn("");
    try {
      show(await load());
    } catch (e) {
      warn(plainError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="op-live">
      {error && !busy && isNetError(error) ? <NetStatus slow={/slow/i.test(error)} retry={sync} /> : <>
      <button className="chip in" onClick={sync} disabled={busy}>
        <RefreshCw size={14} className={busy ? "spin-ico" : ""} />
        {busy ? "Reading testnet…" : error ? "Retry · " + title : title}
      </button>
      {error && (
        <p role="alert" className="down">
          {error}
        </p>
      )}
      </>}
      {value !== null && children(value)}
    </section>
  );
}
export function useSection() {
  const [current, set] = useState(() => location.hash.split("/")[2]);
  useEffect(() => {
    function changed() {
      set(location.hash.split("/")[2]);
    }
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  return current;
}
