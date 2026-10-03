// Cria, NO SCRATCH, uma copia do portao do painel que guarda as capturas dos
// dois temas e despeja o contrato estrutural de cada caso com as diferencas
// contra a baseline — o material do pacote de revisao das 25 regressoes (R4).
// O portao do repositorio nao muda; esta copia nunca grava baseline.
const fs = require("fs");
const ROOT = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const OUT = __dirname + "/r4-gate-copy.mjs";
let s = fs.readFileSync(`${ROOT}/scripts/check-web-browser-quality.mjs`, "utf8");
const rep = (a, b) => { const n = s.split(a).length - 1; if (n < 1) throw new Error("missing: " + a.slice(0, 80)); s = s.split(a).join(b); };
rep('from "./lib/', `from "file:///${ROOT}/scripts/lib/`);
rep('const root = resolve(fileURLToPath(new URL("..", import.meta.url)));', `const root = "${ROOT}";`);
rep("import {\n  mkdir,\n  mkdtemp,", "import {\n  cp,\n  mkdir,\n  mkdtemp,");
rep('    assert(results.length > 0, "WEB_BROWSER_EMPTY_ROUTE_VIEWPORT_MATRIX");\n', `    assert(results.length > 0, "WEB_BROWSER_EMPTY_ROUTE_VIEWPORT_MATRIX");
    // R4 (copia de scratch): contrato de cada caso, diferencas contra a
    // baseline do tema e as capturas, para o pacote de revisao do dono.
    {
      const expected = JSON.parse(await readFile(visualBaselinePath, "utf8"));
      const dump = results.map((result) => {
        const key = \`\${result.viewport}:\${result.path}\`;
        const contract = structuralContract(result);
        const baseline = expected.entries[key];
        return {
          key,
          theme: requestedTheme,
          differences: baseline ? structuralContractDifferences(baseline.contract ?? {}, contract) : ["sem baseline"],
          contract,
          expected: baseline?.contract ?? null,
          screenshot: \`\${result.viewport}-\${routeArtifactName(result.path)}.png\`,
          qualityFailures: result.failures,
        };
      });
      await writeFile(process.env.R4_DUMP, JSON.stringify(dump, null, 2));
      if (process.env.R4_SHOTS) await cp(visualArtifactsDirectory, process.env.R4_SHOTS, { recursive: true });
    }
`);
rep(`          for (const issue of bench.issues) failures.push(\`\${label}: \${issue}\`);
          // Devolve o texto que o estado digitou (sem foco, sem gravar).`, `          for (const issue of bench.issues) failures.push(\`\${label}: \${issue}\`);
          if (process.env.R4_STATE_SHOTS?.split(",").includes(state.name) && process.env.R4_SHOTS) {
            const shot = await captureScreenshotWithDeadline(cdp, { format: "png", fromSurface: true, captureBeyondViewport: false }, label);
            await mkdir(process.env.R4_SHOTS, { recursive: true });
            await writeFile(join(process.env.R4_SHOTS, \`storefront-\${size.name}-\${state.name}.png\`), Buffer.from(shot.data, "base64"));
          }
          // Devolve o texto que o estado digitou (sem foco, sem gravar).`);
fs.writeFileSync(OUT, s);
console.log("copia:", OUT);
