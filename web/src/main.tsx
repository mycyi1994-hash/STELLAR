import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;
import React, { lazy, Suspense, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope/index.css";
import "./styles.css";
import "./finish.css";
import "./market.css";
import "./theme.css";
import "./home.css";
import "./tabs/market.css";
import "./tabs/portfolio.css";
import "./tabs/guard.css";
import "./tabs/pool.css";
import "./tabs/demo.css";
import "./shell.css";
import { applyTheme } from "./theme";
applyTheme();
import { Boundary } from "./Boundary";
import { AppShell } from "./AppShell";

const Walkthrough = lazy(() => import("./Walkthrough"));
const Home = lazy(() => import("./Home"));
const Dashboard = lazy(() => import("./App").then(({ App }) => ({ default: App })));
function listen(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}
function Root() {
  // Keep the demo independent of account restoration, RPC polling and auto-settlement.
  const route = useSyncExternalStore(listen, () => (location.hash === "#demo" ? "demo" : location.hash === "" || location.hash === "#" || location.hash === "#home" ? "home" : "app"));
  return (
    <Boundary>
    <Suspense
      fallback={
        route === "app" ? <AppShell /> : (
          <div className="center-pad" role="status">
            Loading Orbit7…
          </div>
        )
      }
    >
      {route === "demo" ? <Walkthrough /> : route === "home" ? <Home /> : <Dashboard />}
    </Suspense>
    </Boundary>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
