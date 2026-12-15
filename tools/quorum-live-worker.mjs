// Ephemeral signer process. Generate the key here and send only the public address,
// successful transaction IDs and observation times across IPC. No cached feed inputs.
import { Keypair } from "@stellar/stellar-sdk";
import { friendbot } from "./stellar.mjs";
import { prepareOperator, submitObservation } from "./quorum.mjs";

if (typeof process.send !== "function") throw new Error("Start via quorum-live.mjs");

const pair = Keypair.random();
let operator;
let writing = false;
process.on("disconnect", () => process.exit(0));
process.on("message", async ({ action, deployment, source }) => {
  if (writing) return process.send({ error: "Busy" });
  writing = true;
  try {
    if (action === "fund") {
      await friendbot(pair.publicKey());
      process.send({ result: pair.publicKey() });
    } else if (action === "prepare") {
      operator = await prepareOperator(deployment, pair.secret());
      process.send({ result: operator.index });
    } else if (action === "post") {
      const leg = operator.relays.find((r) => r.key === source);
      const vote = await submitObservation(leg, operator.signer);
      process.send({ result: { ...vote, signer: operator.index } });
    } else throw Error("Unknown operation");
  } catch (e) {
    const reason = String(e.message)
      .split("\n")[0]
      .slice(0, 150)
      .replace(/S[A-Z2-7]{55}/g, "[redacted]")
      .replace(/https?:\/\/\S+/g, "[endpoint]");
    process.send({ error: reason });
  } finally {
    writing = false;
  }
});
