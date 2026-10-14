import { spawn } from "node:child_process";

/** Run an owned tool with bounded time/output and terminate its process tree.
 * No shell interpolation; arguments are always passed as argv. A timeout is
 * an unavailable measurement, never a successful tool exit.
 */
export function runBounded(command, args = [], options = {}) {
  const {
    timeoutMs = 30_000,
    maxOutputBytes = 4 * 1024 * 1024,
    ...spawnOptions
  } = options;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0 ||
    !Number.isSafeInteger(maxOutputBytes) ||
    maxOutputBytes <= 0
  ) {
    throw new Error("BOUNDED_PROCESS_INVALID_LIMIT");
  }
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, {
      ...spawnOptions,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "",
      bytes = 0,
      failure = null,
      finished = false;
    let stopping = null;
    const timer = setTimeout(
      () => stop("ETIMEDOUT", `Tool exceeded ${timeoutMs} ms`),
      timeoutMs,
    );
    function finish(status, signal = null) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        status: failure ? null : status,
        signal,
        stdout,
        stderr,
        error: failure,
        timedOut: failure?.code === "ETIMEDOUT",
        durationMs: Date.now() - started,
      });
    }
    async function stop(code, message) {
      if (finished || stopping) return;
      failure = Object.assign(new Error(message), { code });
      stopping = terminateOwnedTree(child);
      await stopping;
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      finish(null, "SIGKILL");
    }
    function capture(stream, chunk) {
      if (finished || stopping) return;
      const remaining = Math.max(0, maxOutputBytes - bytes);
      bytes += chunk.length;
      const text = chunk.subarray(0, remaining).toString("utf8");
      if (stream === "stdout") stdout += text;
      else stderr += text;
      if (bytes > maxOutputBytes)
        void stop("MAX_OUTPUT", `Tool exceeded ${maxOutputBytes} output bytes`);
    }
    child.stdout.on("data", (chunk) => capture("stdout", chunk));
    child.stderr.on("data", (chunk) => capture("stderr", chunk));
    child.once("error", (error) => {
      failure = error;
      finish(null);
    });
    child.once("close", async (status, signal) => {
      if (stopping) await stopping;
      finish(status, signal);
    });
  });
}

async function terminateOwnedTree(child) {
  if (!child.pid) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        /* already exited */
      }
    }
    return;
  }
  // Only the PID spawned above and its descendants; never image-name kills.
  await new Promise((resolve) => {
    const killer = spawn(
      "taskkill.exe",
      ["/PID", String(child.pid), "/T", "/F"],
      {
        windowsHide: true,
        stdio: "ignore",
        shell: false,
      },
    );
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        child.kill("SIGKILL");
      } catch {
        /* already exited */
      }
      resolve();
    };
    const timer = setTimeout(() => {
      killer.kill();
      finish();
    }, 5_000);
    killer.once("error", finish);
    killer.once("close", finish);
  });
}
