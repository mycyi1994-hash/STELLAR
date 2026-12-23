// The timer on any machine with Node, in place of the Worker.
//
//   node timer/run.mjs                           one look. It starts nothing and says what it would start
//   GH_TOKEN=... node timer/run.mjs --start        one look, and the job of a stopped source is started
//   GH_TOKEN=... node timer/run.mjs --start --loop a look every five minutes
//
// GH_TOKEN: a fine-grained GitHub token for this repository with Actions read and write, nothing else.
// It is used with --start only: a token that happens to be in the shell starts nothing.
// Exit code of one look: 0 all confirmed · 2 a source stopped · 3 the chain or GitHub could not be read.
import { tick, tokenFor } from "./timer.mjs";

const EVERY = 300_000;
const token = tokenFor(process.argv, process.env);
if (process.argv.includes("--start") && !token) {
  console.error("--start needs GH_TOKEN");
  process.exit(1);
}
const once = async () => {
  const r = await tick({ token });
  console.log(JSON.stringify(r));
  return r;
};

if (process.argv.includes("--loop")) {
  for (;;) {
    await once();
    await new Promise((r) => setTimeout(r, EVERY));
  }
} else {
  const r = await once();
  process.exit(r.error ? 3 : r.stale.length ? 2 : 0);
}
