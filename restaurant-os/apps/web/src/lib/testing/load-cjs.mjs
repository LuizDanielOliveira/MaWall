import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const srcRoot = fileURLToPath(new URL("../../", import.meta.url));

/**
 * O MESMO CARREGADOR DE `test-support/component-harness.mjs#loadComponent`,
 * com duas costuras que as provas do incremento 7 precisam:
 *
 *  - `define`: troca texto do fonte ANTES de transpilar, como o Vite faz no
 *    build (`import.meta.env.DEV` vira `false` em producao). Sem isso um
 *    modulo com `import.meta` nem compila fora de um modulo ES;
 *  - `scope`: nomes que o modulo le como globais e que o teste quer dublar
 *    SO para aquele arquivo (o `setTimeout` da janela de coalescencia, por
 *    exemplo), passados como parametros do invólucro. O resto do processo
 *    (React, TanStack, jsdom) continua com os timers reais.
 *
 * `stubs` troca imports inteiros pelo especificador, como no original.
 */
export function loadCjs(file, { stubs = {}, define = {}, scope = {} } = {}) {
  const cache = new Map();
  const scopeNames = Object.keys(scope);
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    let text = readFileSync(filename, "utf8");
    for (const [from, to] of Object.entries(define)) text = text.split(from).join(to);
    const source = ts.transpileModule(text, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: filename,
    }).outputText;
    function localRequire(id) {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      if (id.endsWith(".css")) return {};
      if (!id.startsWith(".")) return require(id);
      const base = resolve(dirname(filename), id);
      const target = [
        base,
        `${base}.tsx`,
        `${base}.ts`,
        `${base}.js`,
        `${base}/index.tsx`,
        `${base}/index.ts`,
      ].find(
        (candidate) =>
          existsSync(candidate) && /\.[cm]?[jt]sx?$/.test(candidate),
      );
      if (!target) throw new Error(`Cannot resolve ${id} from ${filename}`);
      return load(target);
    }
    const run = vm.runInThisContext(
      `(function(require,module,exports${scopeNames.map((name) => `,${name}`).join("")}){\n${source}\n})`,
      { filename },
    );
    run(localRequire, module, module.exports, ...scopeNames.map((name) => scope[name]));
    return module.exports;
  }
  return load(isAbsolute(file) ? file : resolve(srcRoot, file));
}

/**
 * UM RELOGIO VIRTUAL PARA TIMERS: `setTimeout`/`clearTimeout` que so andam
 * quando o teste manda (`advance`). Os callbacks rodam na ordem do vencimento,
 * inclusive os agendados por outro callback dentro da mesma janela.
 */
export function createVirtualTimers() {
  let now = 0;
  let seq = 0;
  const pending = new Map();
  const timers = {
    get now() {
      return now;
    },
    get pending() {
      return [...pending.values()];
    },
    setTimeout(callback, delay = 0, ...args) {
      seq += 1;
      const id = seq;
      pending.set(id, {
        id,
        due: now + Math.max(0, Number(delay) || 0),
        delay,
        callback: () => callback(...args),
      });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    /** Anda `ms` no relogio virtual, rodando o que vencer no caminho. */
    advance(ms) {
      const until = now + ms;
      for (;;) {
        let next = null;
        for (const entry of pending.values()) {
          if (entry.due > until) continue;
          if (!next || entry.due < next.due || (entry.due === next.due && entry.id < next.id))
            next = entry;
        }
        if (!next) break;
        pending.delete(next.id);
        now = next.due;
        next.callback();
      }
      now = until;
    },
  };
  return timers;
}
