import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  DesktopPrintBlockedError,
  DesktopPrintUncertainError,
  getDesktopBridge,
  centralPrintingSupported,
} from "./desktop-bridge.ts";
import {
  printEscPosBase64,
  thermalPrintingSupported,
} from "./thermal-printer.ts";

const originals = new Map(
  ["window", "navigator"].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]),
);
let serialCalls;
let writes;

function install(key, value) {
  Object.defineProperty(globalThis, key, { configurable: true, value });
}

function bridgeWith(
  printEscPos = async () => ({
    attemptId: "attempt-1",
    status: "submitted",
    duplicate: false,
  }),
) {
  return {
    version: "1",
    platform: "win32",
    printing: {
      listPrinters: async () => [],
      getRoutes: async () => ({}),
      setRoute: async () => ({}),
      printEscPos,
      openSettings: async () => {},
    },
  };
}

beforeEach(() => {
  serialCalls = [];
  writes = [];
  install("window", {});
  install("navigator", {
    serial: {
      getPorts: async () => {
        serialCalls.push("getPorts");
        return [];
      },
      requestPort: async () => {
        serialCalls.push("requestPort");
        return {
          open: async () => {
            serialCalls.push("open");
          },
          close: async () => {
            serialCalls.push("close");
          },
          writable: {
            getWriter: () => ({
              write: async (bytes) => writes.push([...bytes]),
              releaseLock: () => {},
            }),
          },
        };
      },
    },
  });
});

afterEach(() => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});

test("only the complete Windows v1 API is a desktop capability", () => {
  const valid = bridgeWith();
  for (const candidate of [
    undefined,
    {},
    [],
    { ...valid, version: 1 },
    { ...valid, version: "2" },
    { ...valid, platform: "linux" },
    { ...valid, printing: { printEscPos: async () => {} } },
    { ...valid, printing: { ...valid.printing, openSettings: true } },
  ]) {
    install("window", { mawallDesktop: candidate });
    assert.equal(getDesktopBridge(), null);
  }
  install("window", { mawallDesktop: valid });
  assert.equal(getDesktopBridge(), valid);
});

test("central printing requires the destination-bound capability while older manual printing stays available", () => {
  const legacy = bridgeWith();
  install("window", { mawallDesktop: legacy });
  assert.equal(getDesktopBridge(), legacy);
  assert.equal(centralPrintingSupported(), false);
  legacy.printing.printEscPosTo = async () => ({ status: "submitted", attemptId: "fixture", duplicate: false });
  assert.equal(centralPrintingSupported(), true);
  legacy.platform = "darwin";
  assert.equal(centralPrintingSupported(), false, "the Mac's existing physical-validation gate is preserved");
});

test("native printing works without navigator.serial", async () => {
  const calls = [];
  install("navigator", {});
  install("window", {
    mawallDesktop: bridgeWith(async (...args) => {
      calls.push(args);
      return { attemptId: "native-1", status: "submitted", duplicate: false };
    }),
  });
  assert.equal(thermalPrintingSupported(), true);
  await printEscPosBase64("QQ==", "kitchen");
  assert.deepEqual(calls, [["QQ==", "kitchen"]]);
});

test("native submission takes precedence over WebSerial and sends once", async () => {
  let sends = 0;
  install("window", {
    mawallDesktop: bridgeWith(async () => {
      sends++;
      return { attemptId: "native-1", status: "submitted", duplicate: false };
    }),
  });
  await printEscPosBase64("QQ==", "bar");
  assert.equal(sends, 1);
  assert.deepEqual(serialCalls, []);
  assert.deepEqual(writes, []);
});

test("a missing native destination never picks a port or submits", async () => {
  let sends = 0;
  install("window", {
    mawallDesktop: bridgeWith(async () => {
      sends++;
    }),
  });
  await assert.rejects(
    printEscPosBase64("QQ=="),
    /DESKTOP_PRINT_ROLE_REQUIRED/,
  );
  assert.equal(sends, 0);
  assert.deepEqual(serialCalls, []);
});

test("native rejection propagates without a fallback or retry", async () => {
  let sends = 0;
  const failure = new Error("Escolha a impressora nas configurações.");
  install("window", {
    mawallDesktop: bridgeWith(async () => {
      sends++;
      throw failure;
    }),
  });
  await assert.rejects(
    printEscPosBase64("QQ==", "cashier"),
    (error) => error === failure,
  );
  assert.equal(sends, 1);
  assert.deepEqual(serialCalls, []);
});

for (const duplicate of [false, true]) {
  test(`uncertain native response (duplicate=${duplicate}) cannot become success or retry`, async () => {
    let sends = 0;
    install("window", {
      mawallDesktop: bridgeWith(async () => {
        sends++;
        return { attemptId: "uncertain-1", status: "uncertain", duplicate };
      }),
    });
    await assert.rejects(
      printEscPosBase64("QQ==", "cashier"),
      DesktopPrintUncertainError,
    );
    assert.equal(sends, 1);
    assert.deepEqual(serialCalls, []);
  });
}

test("malformed native acknowledgement is uncertain, with no second send", async () => {
  install("window", {
    mawallDesktop: bridgeWith(async () => ({ status: "submitted" })),
  });
  await assert.rejects(
    printEscPosBase64("QQ==", "kitchen"),
    DesktopPrintUncertainError,
  );
  assert.deepEqual(serialCalls, []);
});

test("a deduplicated submitted result is accepted without sending elsewhere", async () => {
  install("window", {
    mawallDesktop: bridgeWith(async () => ({
      attemptId: "original-1",
      status: "submitted",
      duplicate: true,
    })),
  });
  await printEscPosBase64("QQ==", "cashier");
  assert.deepEqual(serialCalls, []);
});

test("a different unresolved document blocks this submission without claiming uncertainty or retrying", async () => {
  let sends = 0;
  install("window", {
    mawallDesktop: bridgeWith(async () => {
      sends++;
      return {
        attemptId: "previous-document",
        status: "blocked",
        duplicate: true,
      };
    }),
  });
  await assert.rejects(printEscPosBase64("QQ==", "cashier"), (error) => {
    assert.ok(error instanceof DesktopPrintBlockedError);
    assert.equal(error.code, "DESKTOP_PRINT_BLOCKED");
    assert.ok(!(error instanceof DesktopPrintUncertainError));
    return true;
  });
  assert.equal(sends, 1);
  assert.deepEqual(serialCalls, []);
});

test("browser transport still opens the operator-selected serial port", async () => {
  assert.equal(getDesktopBridge(), null);
  assert.equal(thermalPrintingSupported(), true);
  await printEscPosBase64("QUI=");
  assert.deepEqual(serialCalls, ["requestPort", "open", "close"]);
  assert.deepEqual(writes, [[65, 66]]);
  install("navigator", {});
  assert.equal(thermalPrintingSupported(), false);
});
