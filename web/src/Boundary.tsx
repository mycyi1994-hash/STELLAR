import { Component, type ReactNode } from "react";
import { Drawing } from "./drawings";

// A failed lazy chunk (a flaky network, or a Pages deploy that renamed the chunks while the tab
// was open) or a render error shows a reload button instead of a blank page.
const once = "orbit7.reloaded";
const stale = (e: unknown) => /dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(String(e));

export class Boundary extends Component<{ children: ReactNode; area?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(`${this.props.area ?? "page"} failed:`, error);
    // After a redeploy, one automatic reload fetches the new chunk names.
    try {
      if (stale(error) && !sessionStorage.getItem(once)) {
        sessionStorage.setItem(once, "1");
        location.reload();
      }
    } catch {
      /* storage blocked: the button still works */
    }
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="fell" role="alert">
        <Drawing kind="fell" />
        <span>This part did not load.</span>
        <button type="button" className="ghost" style={{ width: "auto", minHeight: 44, padding: "10px 20px" }} onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
