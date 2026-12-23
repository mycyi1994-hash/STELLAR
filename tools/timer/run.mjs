// The timer on any machine with Node, in place of the Worker.
//
//   node timer/run.mjs                 one look; without GH_TOKEN it starts nothing and says what it would
//   GH_TOKEN=... node timer/run.mjs --loop   a look every five minutes
//
// GH_TOKEN: a fine-grained GitHub token for this repository with Actions read and write, nothing else.
// Exit code of one look: 0 all confirmed · 2 a source stopped · 3 the chain or GitHub could not be read.
import { tick } from "./timer.mjs";

const EVERY = 300_000;
const once = async () => {
  const r = await tick({ token: process.env.GH_TOKEN });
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
