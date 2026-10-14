import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

/**
 * MONTAGEM DE COMPONENTE SEM DOM — o ambiente dos primeiros testes de
 * componente montado do repositorio (02/09/2026).
 *
 * Verificado antes de escrever isto: jsdom, happy-dom e @testing-library/react
 * NAO existem no store offline do pnpm (`pnpm add --offline` recusa os tres),
 * e a regra e nao instalar o que nao esta no store. O runner e `node --test`
 * puro. Entao a montagem e por `react-dom/server` (dependencia do app): a
 * arvore e materializada em HTML estatico e as assercoes leem o markup —
 * classes, roles, textos, ausencia de botao. E o mesmo caminho que
 * `safe-error-boundary.behavior.test.mjs` abriu; aqui ele vira helper para os
 * proximos testes nao copiarem o hook.
 *
 * O hook de modulo transpila `.tsx` com o esbuild que o Vite ja traz, stub-a
 * CSS e permite SUBSTITUIR modulos inteiros (`stubs`): contextos que exigem
 * providers pesados (auth, settings da filial, cliente HTTP) sao trocados por
 * valores fixos, sem tocar no componente sob teste.
 */
export function registerTsxHooks({ stubs = {}, recordJsx = false } = {}) {
  const requireFromApp = createRequire(import.meta.url);
  const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
    "esbuild",
  );
  const stubEntries = Object.entries(stubs);
  /*
   * `recordJsx` troca a fabrica automatica pela CLASSICA, apontada para
   * `jsx-recorder.mjs`: cada elemento criado na renderizacao fica gravado com
   * os props reais, e o teste pode CHAMAR o `onClick` em vez de procurar o
   * nome de uma variavel no texto-fonte. O import e injetado aqui (com a
   * extensao e a URL completas) porque o Node nao resolveria um especificador
   * sintetico.
   */
  const recorderUrl = new URL("./jsx-recorder.mjs", import.meta.url).href;
  const jsxOptions = recordJsx
    ? { jsx: "transform", jsxFactory: "__recordJsx", jsxFragment: "__recordFragment" }
    : { jsx: "automatic" };
  const preamble = recordJsx
    ? `import { createElement as __recordJsx, Fragment as __recordFragment } from ${JSON.stringify(recorderUrl)};\n`
    : "";

  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if (specifier.startsWith("./") || specifier.startsWith("../")) {
          // Extensao omitida (moduleResolution "Bundler") e import de pasta
          // (`../i18n` -> `../i18n/index.ts`): o Node puro nao resolve nenhum
          // dos dois sem ajuda. `.js` entra porque ha modulos do app escritos
          // em JS com `.d.ts` ao lado (`lib/business-day.js`), e sem ele o
          // primeiro teste a montar a Central de Pedidos nao carregava.
          for (const suffix of [
            ".ts",
            ".tsx",
            ".js",
            ".mjs",
            "/index.ts",
            "/index.tsx",
          ]) {
            try {
              return nextResolve(`${specifier}${suffix}`, context);
            } catch {
              // tenta o proximo sufixo
            }
          }
        }
        throw error;
      }
    },
    load(url, context, nextLoad) {
      const stub = stubEntries.find(([suffix]) => url.endsWith(suffix));
      if (stub) {
        return { format: "module", source: stub[1], shortCircuit: true };
      }
      if (url.endsWith(".css")) {
        return {
          format: "module",
          source: "export default {};",
          shortCircuit: true,
        };
      }
      if (url.includes('/studio-materials/') && url.endsWith('.json')) {
        return { format: 'module', source: `export default ${readFileSync(fileURLToPath(url), 'utf8')};`, shortCircuit: true };
      }
      if (url.endsWith(".tsx")) {
        const file = fileURLToPath(url);
        const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
          loader: "tsx",
          format: "esm",
          ...jsxOptions,
          sourcefile: file,
        });
        return { format: "module", source: preamble + code, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

/**
 * i18next com o catalogo pt-BR REAL do app: o teste afirma a frase que o
 * operador le, nao a chave. `initReactI18next` e o que o `useTranslation` dos
 * componentes espera encontrar.
 *
 * Nucleo MAIS a parte `delivery`: desde 27/09/2026 os ramos que so a Central
 * de Rotas le (doca, corrida, mapa, Sinapse...) moram em
 * `parts/pt-BR.delivery.ts`, e no app eles chegam junto com o chunk da rota
 * (`withLocalePart("delivery")`). Os testes de comportamento da doca afirmam
 * essas frases; sem a parte eles veriam a chave crua. A fusao e a mesma do
 * app (deep + overwrite). A parte `ifoodDriver` (o painel do Entregador iFood)
 * vem junto porque no app o modal so monta DEPOIS que ela chegou, e a parte
 * `sinapse` (o cartao "A Sinapse sugere", 8.2) pelo mesmo motivo. A parte
 * `runReceipt` (o recibo e o historico de corridas, Entregas V3 6.3) tambem:
 * no app ela chega com o inspetor e com o painel do caixa.
 * A parte `kds` tambem chega antes da Cozinha, Bar e kiosk; as montagens
 * isoladas desses componentes precisam do mesmo catalogo real.
 */
export async function initPtBrI18n() {
  const { default: i18next } = await import("i18next");
  const { initReactI18next } = await import("react-i18next");
  const { default: ptBR } = await import("../../i18n/locales/pt-BR.ts");
  const { default: ptBRDelivery } = await import(
    "../../i18n/locales/parts/pt-BR.delivery.ts"
  );
  const { default: ptBRIfoodDriver } = await import(
    "../../i18n/locales/parts/pt-BR.ifoodDriver.ts"
  );
  const { default: ptBRSinapse } = await import(
    "../../i18n/locales/parts/pt-BR.sinapse.ts"
  );
  const { default: ptBRRunReceipt } = await import(
    "../../i18n/locales/parts/pt-BR.runReceipt.ts"
  );
  const { default: ptBRKds } = await import(
    "../../i18n/locales/parts/pt-BR.kds.ts"
  );
  // `src/i18n/index.ts` ja inicializa o i18next global (vazio, partialBundled)
  // quando algum modulo do app o importa — ai o catalogo entra por bundle,
  // exatamente como o registro de locale faz no bootstrap.
  if (i18next.isInitialized) {
    i18next.addResourceBundle("pt-BR", "translation", ptBR, true, true);
    i18next.addResourceBundle("pt-BR", "translation", ptBRDelivery, true, true);
    i18next.addResourceBundle(
      "pt-BR",
      "translation",
      ptBRIfoodDriver,
      true,
      true,
    );
    i18next.addResourceBundle("pt-BR", "translation", ptBRSinapse, true, true);
    i18next.addResourceBundle("pt-BR", "translation", ptBRRunReceipt, true, true);
    i18next.addResourceBundle("pt-BR", "translation", ptBRKds, true, true);
    await i18next.changeLanguage("pt-BR");
    return i18next;
  }
  await i18next.use(initReactI18next).init({
    lng: "pt-BR",
    fallbackLng: "pt-BR",
    // COPIA do nucleo: o i18next guarda `resources` por referencia e o
    // `addResourceBundle` deep abaixo escreveria a parte DENTRO do objeto
    // importado de `pt-BR.ts` — e um teste que lesse o nucleo depois veria
    // chaves que o nucleo nao tem.
    resources: { "pt-BR": { translation: structuredClone(ptBR) } },
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  i18next.addResourceBundle("pt-BR", "translation", ptBRDelivery, true, true);
  i18next.addResourceBundle("pt-BR", "translation", ptBRIfoodDriver, true, true);
  i18next.addResourceBundle("pt-BR", "translation", ptBRSinapse, true, true);
  i18next.addResourceBundle("pt-BR", "translation", ptBRRunReceipt, true, true);
  i18next.addResourceBundle("pt-BR", "translation", ptBRKds, true, true);
  return i18next;
}

/** `renderToStaticMarkup` do app, carregado DEPOIS de registrar os hooks. */
export async function staticMarkup(element) {
  const { renderToStaticMarkup } = await import("react-dom/server");
  return renderToStaticMarkup(element);
}
