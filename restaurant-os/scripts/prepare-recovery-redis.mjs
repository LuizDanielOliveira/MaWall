#!/usr/bin/env node
/** Extract official distro packages privately; no apt install or service start. */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { childEnvironment } from "./drill-restore-fixture.mjs";

const directory = `/var/tmp/mawall-recovery-redis-${randomUUID().replaceAll("-", "")}`;
const script = `set -eu
umask 077
directory="$1"
case "$directory" in /var/tmp/mawall-recovery-redis-????????????????????????????????) ;; *) exit 9;; esac
test ! -e "$directory"
mkdir "$directory"
cd "$directory"
apt download redis-server=5:8.0.5-1 redis-tools=5:8.0.5-1 liblzf1 >packages.log 2>&1
mkdir extracted
for package in ./*.deb; do dpkg-deb -x "$package" extracted; done
LD_LIBRARY_PATH="$directory/extracted/usr/lib/x86_64-linux-gnu" "$directory/extracted/usr/bin/redis-server" --version
sha256sum ./*.deb
`;
const result = await new Promise((ok, no) => {
  const child = spawn(
    "wsl.exe",
    ["-d", "Ubuntu", "--exec", "bash", "-s", "--", directory],
    {
      env: childEnvironment(),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let stdout = "";
  const timer = setTimeout(() => {
    child.kill();
    no(Error("PRIVATE_REDIS_PREPARE_TIMEOUT"));
  }, 60000);
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", () => {});
  child.once("error", () => {
    clearTimeout(timer);
    no(Error("WSL_UNAVAILABLE"));
  });
  child.once("close", (code) => {
    clearTimeout(timer);
    code === 0 ? ok(stdout) : no(Error("PRIVATE_REDIS_PACKAGE_PREPARE_FAILED"));
  });
  child.stdin.end(script);
});
const lines = result.trim().split(/\r?\n/);
if (!/^Redis server v=8\.0\.5 /.test(lines[0]))
  throw Error("UNEXPECTED_REDIS_VERSION");
console.log(
  JSON.stringify(
    {
      directory,
      systemPackagesInstalled: false,
      serviceStarted: false,
      version: lines[0],
      packages: lines
        .slice(1)
        .filter((line) =>
          /^[a-f0-9]{64}  \.\/[a-zA-Z0-9_.+%:~-]+\.deb$/.test(line),
        ),
    },
    null,
    2,
  ),
);
