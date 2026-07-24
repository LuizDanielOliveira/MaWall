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

test("active alerts mark the first summary as unseen without pretending they are new", () => {
  assert.match(source, /const isInitialState = previous == null/);
  assert.match(
    source,
    /if \(!isInitialState && !pressureIncreased\) return;[\s\S]*?setHasUnacknowledgedSignal\(true\);[\s\S]*?setLiveMessage\(/,
  );
  assert.match(
    source,
    /const totalIncreased = previous != null && current\.total > previous\.total;/,
    "the one-shot shake must be impossible on the initial snapshot",
  );
  assert.match(
    source,
    /if \(isInitialState\) return;[\s\S]*?if \(soundEnabled\) playAlertSound/,
    "the initial snapshot must not create a false new-alert sound",
  );
});

test("only a growing open total shakes the bell, once, and announcements stay polite", () => {
  assert.match(
    source,
    /current\.total > previous\.total \|\|[\s\S]*?current\.critical > previous\.critical \|\|[\s\S]*?current\.warning > previous\.warning/,
  );
  assert.match(
    source,
    /if \(totalIncreased && !prefersReducedMotion\(\)\) setIsShaking\(true\);/,
    "the shake fires only when totalOpen increases and motion is allowed",
  );
  assert.match(
    source,
    /onAnimationEnd=\{\(\) => setIsShaking\(false\)\}/,
    "the shake class must be one-shot: removed as soon as the animation ends",
  );
  assert.match(source, /role="status"/);
  assert.match(source, /aria-live="polite"/);
});

test("reminders are audible-only, bounded by unseen state, and stop when the queue is opened", () => {
  assert.match(source, /const CRITICAL_REMINDER_INTERVAL_MS = 18_000/);
  assert.match(
    source,
    /if \(open \|\| !hasUnacknowledgedSignal \|\| total <= 0\) return;/,
  );
  assert.match(
    source,
    /if \(critical <= 0 \|\| !soundEnabled\) return;/,
    "only a configured critical reminder may repeat, and only audibly",
  );
  assert.match(
    source,
    /window\.setInterval\(\(\) => \{\s*playAlertSound\(true\);\s*\}, CRITICAL_REMINDER_INTERVAL_MS\)/,
  );
  assert.doesNotMatch(
    source,
    /setInterval\(\(\) => \{[\s\S]{0,220}?setIsShaking/,
    "the periodic reminder must never re-animate the bell visually",
  );
  assert.match(
    source,
    /const nextOpen = !open;[\s\S]*?if \(nextOpen\) \{[\s\S]*?setHasUnacknowledgedSignal\(false\)/,
  );
});

test("the bell exposes deterministic state for visual and browser gates", () => {
  assert.match(source, /data-alert-motion=\{alertMotion\}/);
  assert.match(source, /data-alert-acknowledged=/);
  assert.match(source, /\? "critical"[\s\S]*?: "unread"[\s\S]*?: "idle"/);
  assert.match(
    source,
    /isShaking \? "is-shaking" : ""/,
    "the signaling class only exists while the one-shot shake state is active",
  );
  assert.match(
    source,
    /\{total > 0 && \(\s*<span className=\{`alr-bell-badge tone-\$\{badgeTone\}`\}/,
    "zero-alert states must never render a badge",
  );
  assert.match(source, /total > 9 \? "9\+" : String\(total\)/);
});

test("bell motion is a single short shake, finite and reduced-motion safe", () => {
  assert.match(
    styles,
    /\.alr-bell-glyph\.is-shaking \{\s*animation: ros-alert-bell-shake 280ms [^;]*\b1\b/,
    "the shake runs once and stays under 300ms",
  );
  assert.match(styles, /@keyframes ros-alert-bell-shake/);
  assert.match(styles, /rotate\(4deg\)/);
  assert.match(styles, /rotate\(-4deg\)/);
  assert.doesNotMatch(
    styles,
    /rotate\((?:-?(?:[5-9]|\d{2,}))deg\)/,
    "the shake never exceeds ±4 degrees",
  );
  assert.match(styles, /animation: ros-alert-badge-value-in 160ms/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(styles, /\.alr-bell-glyph\.is-shaking,[\s\S]*?animation: none/);
  assert.doesNotMatch(
    styles,
    /infinite/,
    "no permanent or looping bell animation is allowed",
  );
});
