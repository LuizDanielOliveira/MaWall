'use strict';

// Size, position, theme and one-time notice of the main window. Reading never
// throws: anything unexpected falls back to the default window.

const fs = require('node:fs');
const path = require('node:path');

const WINDOW_STATE_FILE = 'window-state.json';
const MAX_STATE_BYTES = 16 * 1024;
const MIN_WIDTH = 960;
const MIN_HEIGHT = 640;
const MAX_SIZE = 10000;
const MAX_COORDINATE = 100000;
const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 960;
const SAVE_DELAY_MS = 500;
// The title bar strip must stay reachable: at least this much of it on a work area.
const USEFUL_WIDTH = 160;
const USEFUL_HEIGHT = 20;
const TITLE_STRIP = 40;

// rosettaNoticeShown: o aviso "baixe a versão para chip Apple" (app Intel no Rosetta) sai uma vez só.
function defaultWindowState() {
  return { version: 1, bounds: null, maximized: false, theme: null, trayNoticeShown: false, rosettaNoticeShown: false };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validBounds(value) {
  if (!isPlainObject(value)) return null;
  const { x, y, width, height } = value;
  if (![x, y, width, height].every(Number.isSafeInteger)) return null;
  if (width < MIN_WIDTH || height < MIN_HEIGHT || width > MAX_SIZE || height > MAX_SIZE) return null;
  if (Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) return null;
  return { x, y, width, height };
}

function normalizeWindowState(value) {
  const state = defaultWindowState();
  if (!isPlainObject(value) || value.version !== 1) return state;
  state.bounds = validBounds(value.bounds);
  state.maximized = value.maximized === true;
  state.theme = value.theme === 'dark' || value.theme === 'light' ? value.theme : null;
  state.trayNoticeShown = value.trayNoticeShown === true;
  state.rosettaNoticeShown = value.rosettaNoticeShown === true;
  return state;
}

function readWindowState(file, fileSystem = fs) {
  try {
    const stat = fileSystem.statSync(file);
    if (!stat.isFile() || stat.size > MAX_STATE_BYTES) return defaultWindowState();
    const text = fileSystem.readFileSync(file, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_STATE_BYTES) return defaultWindowState();
    return normalizeWindowState(JSON.parse(text));
  } catch {
    return defaultWindowState();
  }
}

function validArea(area) {
  return isPlainObject(area) && [area.x, area.y, area.width, area.height].every(Number.isFinite) &&
    area.width > 0 && area.height > 0;
}

function usefulOverlap(bounds, area) {
  if (!validArea(area)) return false;
  const width = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
  const height = Math.min(bounds.y + TITLE_STRIP, area.y + area.height) - Math.max(bounds.y, area.y);
  return width >= USEFUL_WIDTH && height >= USEFUL_HEIGHT;
}

function fit(size, available, minimum) {
  return Math.max(minimum, Math.min(size, Math.max(minimum, Math.floor(available))));
}

/**
 * Keeps the saved position when its title bar is reachable on a current work
 * area (for example, a monitor that is still connected); otherwise centers the
 * window on the primary display.
 */
function placeWindow(saved, { displays, primary } = {}) {
  const bounds = validBounds(saved);
  const areas = (Array.isArray(displays) ? displays : []).map((display) => display?.workArea).filter(validArea);
  if (bounds) {
    const area = areas.find((candidate) => usefulOverlap(bounds, candidate));
    if (area) {
      return { x: bounds.x, y: bounds.y, width: fit(bounds.width, area.width, MIN_WIDTH),
        height: fit(bounds.height, area.height, MIN_HEIGHT) };
    }
  }
  const area = validArea(primary?.workArea) ? primary.workArea : areas[0];
  const width = bounds?.width ?? DEFAULT_WIDTH;
  const height = bounds?.height ?? DEFAULT_HEIGHT;
  if (!area) return { width, height };
  const fitted = { width: fit(width, area.width, MIN_WIDTH), height: fit(height, area.height, MIN_HEIGHT) };
  return { x: Math.round(area.x + (area.width - fitted.width) / 2),
    y: Math.round(area.y + (area.height - fitted.height) / 2), ...fitted };
}

/** Same durable pattern as the device store: temporary file, fsync, rename. */
function writeWindowState(file, value, fileSystem = fs) {
  const state = normalizeWindowState(value);
  fileSystem.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  const fd = fileSystem.openSync(temporary, 'w', 0o600);
  try {
    fileSystem.writeFileSync(fd, JSON.stringify(state), 'utf8');
    fileSystem.fsyncSync(fd);
  } finally { fileSystem.closeSync(fd); }
  fileSystem.renameSync(temporary, file);
  return state;
}

/** Debounced saver; `flush` writes now (used when leaving). Never throws. */
function createWindowStateSaver({ file, snapshot, delayMs = SAVE_DELAY_MS, fileSystem = fs,
  timers = { setTimeout, clearTimeout } }) {
  let timer = null;
  const write = () => {
    timer = null;
    try {
      writeWindowState(file, snapshot(), fileSystem);
      return true;
    } catch { return false; }
  };
  return {
    schedule() {
      if (timer) timers.clearTimeout(timer);
      timer = timers.setTimeout(write, delayMs);
      timer?.unref?.();
    },
    flush() {
      if (timer) { timers.clearTimeout(timer); timer = null; }
      return write();
    },
    pending: () => timer !== null,
  };
}

module.exports = { WINDOW_STATE_FILE, MAX_STATE_BYTES, MIN_WIDTH, MIN_HEIGHT, MAX_SIZE, DEFAULT_WIDTH,
  DEFAULT_HEIGHT, SAVE_DELAY_MS, defaultWindowState, normalizeWindowState, readWindowState, placeWindow,
  writeWindowState, createWindowStateSaver };
