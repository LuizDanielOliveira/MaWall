/**
 * Hooks de resolucao para os testes runtime da fila offline (node --test).
 *
 * Dois papeis:
 * 1. Redireciona o import `../lib/api` feito de dentro de `src/waiter/` para
 *    o stub `offline-api-stub.mjs` — o modulo real quebra em Node puro
 *    (import.meta.env no topo de lib/config.ts).
 * 2. Colere com imports relativos sem extensao dentro do fonte TypeScript
 *    (ex.: `./offline-queue-schema`): o type stripping do Node exige a
 *    extensao explicita, entao re-tentamos com `.ts`.
 */

const stubUrl = new URL("./offline-api-stub.mjs", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  const parentUrl = context.parentURL ?? "";
  // KDS entrou junto com o garcom em 09/08/2026: a fila offline deixou de ser
  // exclusiva do modo garcom, e sem esta linha um adapter em `src/kds` receberia
  // o modulo REAL de api — que le `import.meta.env` no topo e explode em Node
  // puro, com um erro que parece bug do teste e e ausencia de dublê.
  const deModoOffline =
    parentUrl.includes("/src/waiter/") ||
    parentUrl.includes("\\src\\waiter\\") ||
    parentUrl.includes("/src/kds/") ||
    parentUrl.includes("\\src\\kds\\");
  if (specifier === "../lib/api" && deModoOffline) {
    return { shortCircuit: true, url: stubUrl };
  }

  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    const isRelative =
      specifier.startsWith("./") || specifier.startsWith("../");
    if (isRelative && !/\.[a-z]+$/i.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    throw error;
  }
}
