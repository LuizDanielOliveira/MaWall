/** Manual refresh and the serial poll share one read already in flight. */
export function sharedOrderRead(task: () => Promise<void>): () => Promise<void> {
  let active: Promise<void> | null = null;
  return () => {
    if (active) return active;
    active = Promise.resolve().then(task).finally(() => { active = null; });
    return active;
  };
}
