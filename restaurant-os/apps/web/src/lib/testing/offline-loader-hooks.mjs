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
  if (
    specifier === "../lib/api" &&
    (parentUrl.includes("/src/waiter/") ||
      parentUrl.includes("\\src\\waiter\\"))
  ) {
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
