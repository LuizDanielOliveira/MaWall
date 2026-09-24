import { Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { SafeErrorBoundary } from "../../src/components/errors/SafeErrorBoundary";
import { installStaleBundleRecovery } from "../../src/lib/stale-bundle-recovery";
import { retryableLazyComponent } from "../../src/lib/retryable-lazy";

const Alpha = retryableLazyComponent(() => import("./ScreenAlpha"));
const Beta = retryableLazyComponent(() => import("./ScreenBeta"));
const Gamma = retryableLazyComponent(() => import("./ScreenGamma"));
installStaleBundleRecovery();
await i18next.use(initReactI18next).init({ lng: "en-US", resources: {} });

export function App() {
  const [screen, setScreen] = useState("home");
  return <main>
    <h1 data-release={import.meta.env.VITE_APP_COMMIT}>Deploy recovery fixture</h1>
    <form onSubmit={event => event.preventDefault()}>
      <label htmlFor="draft">Unsaved note</label><input id="draft" name="draft" />
    </form>
    <nav>{["alpha", "beta", "gamma"].map(name =>
      <button key={name} type="button" data-open={name} onClick={() => setScreen(name)}>{name}</button>,
    )}</nav>
    <SafeErrorBoundary surface="deploy-fixture" resetKey={screen}>
      <Suspense fallback={<p data-loading>Loading screen</p>}>
        {screen === "alpha" ? <Alpha /> : screen === "beta" ? <Beta /> : screen === "gamma" ? <Gamma /> : <p>Home</p>}
      </Suspense>
    </SafeErrorBoundary>
  </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
