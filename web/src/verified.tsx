// "Source verified", with the commit: the name leads to this contract in Stellar Registry, and the
// contract runs the wasm published there, which is the hash on record. That much is read from the
// chain when the page opens. That the hash on record is the build of that commit is what
// `npm run verify` proves in CI, by building the commit and comparing; the badge links to it.
import { useEffect, useState } from "react";
import { BadgeCheck, TriangleAlert } from "lucide-react";
import { xdr } from "@stellar/stellar-sdk";
import { reader, server } from "./chain";
import { REPO } from "./Evidence";
import { matches, recorded, REGISTRY } from "./verifiedModel";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

async function check(name: string, id: string): Promise<boolean | null> {
  const rec = recorded(name, id);
  if (!rec) return null;
  const reg = await reader(REGISTRY);
  const [named, published, entry] = await Promise.all([
    reg.fetch_contract_id({ contract_name: name }),
    reg.fetch_hash({ wasm_name: rec.wasm, version: rec.version }),
    server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance()),
  ]);
  // The instance entry names the wasm the contract runs.
  const exe = (entry.val as unknown as { contractData?: { val?: { instance?: { executable?: { wasmHash?: unknown } } } } }).contractData?.val?.instance?.executable;
  const running = exe?.wasmHash === undefined ? "" : String(exe.wasmHash);
  return matches({ id, hash: rec.hash }, { named: named.result.unwrap(), published: hex(published.result.unwrap()), running });
}

/** A badge beside a contract's address. Nothing until the chain has answered. */
export function Verified({ name, id }: { name: string; id: string }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let on = true;
    // A busy public node is asked again, three times in all.
    const ask = (left: number) => check(name, id).then((x) => { if (on) setOk(x); }, () => { if (on && left > 0) setTimeout(() => ask(left - 1), 4_000); });
    ask(2);
    return () => { on = false; };
  }, [name, id]);
  const commit = recorded(name, id)?.commit;
  if (ok === null || !commit) return null;
  if (!ok) return <span className="vf no"><TriangleAlert size={13} aria-hidden /> Code differs from the source</span>;
  return (
    <a className="vf ok" href={`${REPO}/blob/main/docs/evidence.md#the-live-contracts`} target="_blank" rel="noreferrer" title={`Stellar Registry's unverified/${name} leads to this contract, and it runs the code published there. CI builds that code from commit ${commit} and compares.`}>
      <BadgeCheck size={14} aria-hidden /> Source verified · <span className="vf-c">{commit}</span>
    </a>
  );
}
