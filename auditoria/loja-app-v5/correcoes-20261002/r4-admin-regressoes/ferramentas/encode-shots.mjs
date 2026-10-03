// Reencoda as capturas PNG do pacote de revisao em WebP (Chrome headless,
// canvas.toDataURL), para o HTML autocontido nao passar de dezenas de MB.
// Uso: node encode-shots.mjs <saida.json> <arquivo.png>...
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const { availablePort, captureOutput, CdpClient, launchBrowser, requestJson, waitForBrowserJson } = await import(
  pathToFileURL(`${ROOT}/scripts/check-web-browser-quality.mjs`).href
);
const [out, ...files] = process.argv.slice(2);
const port = await availablePort();
const profile = await mkdtemp(join(tmpdir(), "r4-encode-"));
const browser = launchBrowser({ debuggingPort: port, userDataDirectory: profile });
const output = captureOutput(browser);
const result = {};
try {
  await waitForBrowserJson({ url: `http://127.0.0.1:${port}/json/version`, timeoutMs: 60_000, code: "ENCODE", browser, browserOutput: output });
  const target = await requestJson(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  await cdp.send("Runtime.enable");
  for (const file of files) {
    const png = (await readFile(file)).toString("base64");
    const response = await cdp.send("Runtime.evaluate", {
      expression: `(async (data) => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const scale = Math.min(1, 1280 / image.naturalWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        return { src: canvas.toDataURL("image/webp", 0.8), width: image.naturalWidth, height: image.naturalHeight };
      })(${JSON.stringify(png)})`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (response.exceptionDetails) throw new Error(`${file}: ${response.exceptionDetails.text}`);
    result[`${basename(dirname(file))}/${basename(file)}`] = response.result.value;
  }
  cdp.close();
} finally {
  browser.kill();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
await writeFile(out, JSON.stringify(result));
const bytes = Object.values(result).reduce((sum, entry) => sum + entry.src.length, 0);
console.log(`${Object.keys(result).length} imagens, ${(bytes / 1024 / 1024).toFixed(1)} MB em data URL`);
