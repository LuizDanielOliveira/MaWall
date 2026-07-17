import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../components/alerts/AlertsBell.tsx", import.meta.url),
  "utf8",
);
const styles = readFileSync(
  new URL("../components/alerts/alerts-bell.css", import.meta.url),
  "utf8",
);

test("active alerts signal once on the first summary without pretending they are new", () => {
  assert.match(source, /const isInitialState = previous == null/);
  assert.match(
    source,
    /if \(!isInitialState && !pressureIncreased\) return;[\s\S]*?setHasUnacknowledgedSignal\(true\);[\s\S]*?signalBell\(/,
  );
  assert.match(
    source,
    /if \(isInitialState\) return;[\s\S]*?if \(soundEnabled\) playAlertSound/,
    "the initial snapshot must animate but must not create a false new-alert sound",
  );
});

test("new volume or criticality restarts the semantic signal", () => {
  assert.match(
    source,
    /current\.total > previous\.total \|\|[\s\S]*?current\.critical > previous\.critical \|\|[\s\S]*?current\.warning > previous\.warning/,
  );
  assert.match(source, /setSignalVersion\(\(version\) => version \+ 1\)/);
  assert.match(source, /setSignalIsCritical\(isCritical\)/);
  assert.match(
    source,
    /setLiveMessage\(announcement \?\? ""\)/,
    "periodic visual reminders must not repeatedly announce to screen readers",
  );
  assert.match(source, /role="status"/);
  assert.match(source, /aria-live="polite"/);
});

test("reminders are bounded by unseen state and stop when the queue is opened", () => {
  assert.match(source, /const STANDARD_REMINDER_INTERVAL_MS = 45_000/);
  assert.match(source, /const CRITICAL_REMINDER_INTERVAL_MS = 18_000/);
  assert.match(
    source,
    /if \(open \|\| !hasUnacknowledgedSignal \|\| total <= 0\) return;/,
  );
  assert.match(
    source,
    /const nextOpen = !open;[\s\S]*?if \(nextOpen\) \{[\s\S]*?setHasUnacknowledgedSignal\(false\)/,
  );
  assert.match(
    source,
    /if \(isCritical && soundEnabled\) playAlertSound\(true\)/,
    "only a configured critical reminder may repeat audibly",
  );
});

test("the bell exposes deterministic state for visual and browser gates", () => {
  assert.match(source, /data-alert-motion=\{alertMotion\}/);
  assert.match(source, /data-alert-acknowledged=/);
  assert.match(source, /\? "critical"[\s\S]*?: "unread"[\s\S]*?: "idle"/);
  assert.match(
    source,
    /total > 0 && hasUnacknowledgedSignal && signalVersion > 0/,
    "zero-alert and acknowledged states must never receive a signaling class",
  );
});

test("normal and critical motion are finite and reduced-motion safe", () => {
  assert.match(styles, /@keyframes ros-alert-bell-signal/);
  assert.match(styles, /@keyframes ros-alert-bell-critical-signal/);
  assert.match(styles, /@keyframes ros-alert-bell-ring/);
  assert.match(styles, /@keyframes ros-alert-bell-critical-ring/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(
    styles,
    /\.alr-bell-glyph\.is-signaling\.is-critical-signal[\s\S]*?animation: none/,
  );
  assert.doesNotMatch(
    styles,
    /\.alr-bell-(?:glyph|badge)[^{]*\{[^}]*animation-iteration-count:\s*infinite/s,
  );
});
