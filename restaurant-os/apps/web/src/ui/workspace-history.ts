const key = "__mawallWorkspaceHistory";
export const WORKSPACE_HISTORY_WRITE = "restaurant-os:workspace-history-write";
type Marker = { session: string; index: number };
type Tracking = {
  entry: (state: unknown) => number | null;
  release: () => void;
};
type Controller = {
  users: number;
  entry: Tracking["entry"];
  dispose: () => void;
};
const controllers = new WeakMap<Window, Controller>();

function marker(state: unknown): Marker | null {
  if (!state || typeof state !== "object") return null;
  const value = (state as Record<string, unknown>)[key] as Marker | undefined;
  return value &&
    typeof value.session === "string" &&
    Number.isSafeInteger(value.index)
    ? value
    : null;
}

/** Track the dashboard's actual entries, including writes by nested sections.
 * A traversal is undone/replayed with go(), never by adding a duplicate entry.
 * Unknown entries from before this dashboard session remain native history.
 */
export function retainWorkspaceHistory(
  win: Window & typeof globalThis,
): Tracking {
  let controller = controllers.get(win);
  if (!controller) {
    const history = win.history;
    const push = history.pushState;
    const replace = history.replaceState;
    // This is a history namespace, not a credential. Local HTTP previews may
    // lack randomUUID even though they support the History API.
    const newSession = () =>
      win.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    let session = marker(history.state)?.session ?? newSession();
    const entry = (state: unknown) => {
      const value = marker(state);
      return value?.session === session ? value.index : null;
    };
    const tagged = (data: unknown, index: number) => {
      // The dashboard uses plain objects/null. Preserve unrelated state shapes.
      if (data !== null && Object.prototype.toString.call(data) !== "[object Object]") return data;
      return { ...(data as object | null), [key]: { session, index } };
    };
    if (entry(history.state) === null)
      replace.call(history, tagged(history.state, 0), "");
    const write = (
      original: History["pushState"],
      append: boolean,
    ): History["pushState"] =>
      function (data, unused, url) {
        let index = entry(history.state);
        if (index === null) {
          session = newSession();
          index = 0;
          replace.call(history, tagged(history.state, index), "");
        }
        original.call(
          history,
          tagged(data, index + (append ? 1 : 0)),
          unused,
          url,
        );
        win.dispatchEvent(new win.Event(WORKSPACE_HISTORY_WRITE));
      };
    const trackedPush = write(push, true);
    const trackedReplace = write(replace, false);
    history.pushState = trackedPush;
    history.replaceState = trackedReplace;
    controller = {
      users: 0,
      entry,
      dispose: () => {
        if (history.pushState === trackedPush) history.pushState = push;
        if (history.replaceState === trackedReplace)
          history.replaceState = replace;
        controllers.delete(win);
      },
    };
    controllers.set(win, controller);
  }
  const active = controller;
  active.users++;
  let released = false;
  return {
    entry: active.entry,
    release: () => {
      if (released) return;
      released = true;
      if (--active.users === 0) active.dispose();
    },
  };
}
