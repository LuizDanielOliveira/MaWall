import { spawn, spawnSync } from "node:child_process";

const cleanupTimeoutMs = 10_000;
const failure = (code, message) => Object.assign(new Error(message), { code });

export function terminateOwnedTree(child, { run = spawnSync } = {}) {
  if (!child.pid) return;
  if (process.platform !== "win32") {
    try {
      // Each stage owns its process group, including grandchildren.
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    return;
  }

  // Kill the tree BEFORE killing cmd/pnpm: after its parent exits, Windows
  // cannot reliably discover the descendants through that parent PID.
  const killed = run("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
    windowsHide: true,
    encoding: "utf8",
    timeout: cleanupTimeoutMs,
  });
  // A shell may exit naturally while taskkill terminates its children. Keep
  // any nonzero result inconclusive: root exit alone cannot prove tree exit.
  if (killed.error || killed.status !== 0) {
    throw failure(
      "GATE_TREE_CLEANUP_FAILED",
      `taskkill PID ${child.pid}: ${killed.error?.message ?? killed.stderr?.trim() ?? killed.status}`,
    );
  }
}

/**
 * The stage-facing spawnSync result contract, with an asynchronous deadline:
 * timeout must terminate the owned tree before the next gate stage can start.
 * cleanupError requires the caller to stop, even without --fail-fast.
 */
export async function runGateStep(
  command,
  args,
  options,
  { terminateTree = terminateOwnedTree } = {},
) {
  const {
    timeout,
    encoding,
    maxBuffer = 1024 * 1024,
    ...spawnOptions
  } = options;
  const child = spawn(command, args, {
    ...spawnOptions,
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  let error = null;
  let cleanupError = null;
  let interruptedSignal = null;
  let bytes = 0;
  const stdout = [];
  const stderr = [];
  let interrupt;
  const interrupted = new Promise((resolve) => {
    interrupt = resolve;
  });
  const onInterrupt = (signal) => {
    interruptedSignal ??= signal;
    interrupt(failure("GATE_INTERRUPTED", `Stage interrupted by ${signal}`));
  };
  const onSigint = () => onInterrupt("SIGINT");
  const onSigterm = () => onInterrupt("SIGTERM");
  // POSIX stages have their own group: cancellation of the gate must also
  // terminate that group, rather than leave it running without its deadline.
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  const closed = new Promise((resolve) => {
    child.once("error", (cause) => {
      error ??= cause;
    });
    child.once("close", (status, signal) => resolve({ status, signal }));
  });
  const capture = (chunks, chunk) => {
    const remaining = Math.max(0, maxBuffer - bytes);
    chunks.push(chunk.subarray(0, remaining));
    bytes += chunk.length;
    if (bytes > maxBuffer) {
      interrupt(failure("ENOBUFS", `Stage output exceeded ${maxBuffer} bytes`));
    }
  };
  child.stdout?.on("data", (chunk) => capture(stdout, chunk));
  child.stderr?.on("data", (chunk) => capture(stderr, chunk));
  // spawnSync with no input delivers EOF; keep this true for captured stages.
  child.stdin?.end();
  const timer = setTimeout(
    () => interrupt(failure("ETIMEDOUT", `Stage exceeded ${timeout} ms`)),
    timeout,
  );
  let exit = await Promise.race([closed, interrupted]);
  clearTimeout(timer);
  if (exit instanceof Error) {
    error = exit;
    exit = null;
    let closeTimer;
    try {
      await terminateTree(child);
      // A child may exit while a descendant still holds the output pipe.
      exit = await Promise.race([
        closed,
        new Promise((_, reject) => {
          closeTimer = setTimeout(
            () =>
              reject(
                failure(
                  "GATE_TREE_CLEANUP_FAILED",
                  "Stage streams remained open after tree termination",
                ),
              ),
            cleanupTimeoutMs,
          );
        }),
      ]);
    } catch (cause) {
      cleanupError = cause;
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    } finally {
      clearTimeout(closeTimer);
    }
  }
  process.removeListener("SIGINT", onSigint);
  process.removeListener("SIGTERM", onSigterm);
  const output = (stream, chunks) => {
    if (!stream) return null;
    const buffer = Buffer.concat(chunks);
    return encoding ? buffer.toString(encoding) : buffer;
  };
  return {
    status: error ? null : exit.status,
    signal: interruptedSignal ?? exit?.signal ?? null,
    error,
    cleanupError,
    interruptedSignal,
    stdout: output(child.stdout, stdout),
    stderr: output(child.stderr, stderr),
  };
}
