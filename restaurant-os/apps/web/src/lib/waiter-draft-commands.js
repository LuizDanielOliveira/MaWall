/** Serialize draft writes; closing/sending must never overtake an accepted edit. */
export function createWaiterDraftCommands(onChange = () => {}) {
  let tail = Promise.resolve();
  let pending = 0;
  let exclusive = false;
  const snapshot = () => ({ pending, exclusive });
  function busy() {
    const error = new Error("Draft commands are still pending");
    error.code = "WAITER_DRAFT_BUSY";
    return Promise.reject(error);
  }
  function run(operation, finish = false) {
    if (exclusive || (finish && pending > 0)) return busy();
    pending += 1;
    exclusive = finish;
    onChange(snapshot());
    const result = tail.then(operation);
    const settled = result.finally(() => {
      pending -= 1;
      if (finish) exclusive = false;
      onChange(snapshot());
    });
    // A rejected edit must not poison the next independent operation.
    tail = settled.then(
      () => undefined,
      () => undefined,
    );
    return settled;
  }
  return {
    snapshot,
    run: (operation) => run(operation),
    finish: (operation) => run(operation, true),
  };
}

/** Device shortcuts are optional; storage failure cannot change a saved order's result. */
export function rememberWaiterProduct(current, productId, storage) {
  const next = [productId, ...current.filter((id) => id !== productId)].slice(
    0,
    8,
  );
  try {
    storage?.setItem("ros-waiter-recent-products", JSON.stringify(next));
  } catch {
    /* In-memory shortcuts still work. */
  }
  return next;
}

export function waiterSearchText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .trim();
}
