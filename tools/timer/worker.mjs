// The second timer as a Cloudflare Worker: the cron trigger takes a look (timer.mjs), and a page
// says what it last saw. A Worker's module may export handlers only, so the logic is next door.
import { tick } from "./timer.mjs";

let last = null;
export default {
  /** The cron trigger. */
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      tick({ token: env.GH_TOKEN }).then((r) => {
        last = r;
        console.log(JSON.stringify(r));
      }),
    );
  },
  /** A page that says what the timer last saw. It reads at most once a minute and starts nothing. */
  async fetch() {
    if (!last || Date.now() - Date.parse(last.at) > 60_000) last = { ...(await tick({})), note: "read for this page; only the cron trigger starts jobs" };
    return new Response(JSON.stringify(last, null, 1), { headers: { "content-type": "application/json", "cache-control": "max-age=60" } });
  },
};
