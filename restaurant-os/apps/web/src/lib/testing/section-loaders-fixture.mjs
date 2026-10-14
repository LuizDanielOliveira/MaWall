export const state = { calls: 0, fail: false };
export const result = { route: "overview" };
export const failure = new Error("route chunk unavailable");
export const SECTION_LOADERS = {
  overview: async () => {
    state.calls += 1;
    if (state.fail) throw failure;
    return result;
  },
};
