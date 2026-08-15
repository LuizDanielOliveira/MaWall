/**
 * RECUPERACAO DE ABA VELHA DEPOIS DE UM DEPLOY.
 *
 * O service worker usa `skipWaiting()` + `clientsClaim()`: o worker novo assume
 * a aba JA ABERTA e, na ativacao, remove do Cache API as entradas com o hash
 * antigo. A aba continua rodando o JS velho — no primeiro `import()` de uma
 * rota ainda nao carregada (checkout do garcom, ajuda, uma parte de locale) a
 * URL antiga nao esta mais nem no precache nem no servidor. A importacao
 * rejeita, o boundary abre em "Esta tela encontrou uma falha" e o botao
 * "Tentar novamente" refaz o MESMO loader, para a MESMA URL morta: o module
 * map do HTML devolve o registro que ja falhou, sem sequer emitir uma
 * requisicao nova. Loop permanente ate alguem saber que precisa fechar o app.
 *
 * A recuperacao real e recarregar a pagina, que baixa o HTML novo e com ele o
 * grafo de chunks novo. O contador em `sessionStorage` existe para que uma
 * falha que NAO seja de bundle velho (um 500 do proprio asset, por exemplo)
 * nao vire loop de reload: recarrega no maximo uma vez por chave e, na
 * segunda, devolve false para a tela poder dizer a verdade — "o app foi
 * atualizado, feche e reabra".
 */

const RELOAD_MARKER_PREFIX = "ros-stale-bundle-reload:";

/**
 * Assinaturas de falha ao carregar um modulo, por navegador. Nao existe tipo
 * de erro dedicado: o casamento e por mensagem mesmo, e por isso ele e
 * deliberadamente amplo — errar para o lado de recarregar e barato; errar para
 * o lado de nao recarregar deixa o operador preso na tela de falha.
 */
const MODULE_LOAD_FAILURE = [
  "dynamically imported module",
  "importing a module script failed",
  "failed to load module script",
  "expected a javascript module script",
  "error loading dynamically imported module",
  "failed to fetch dynamically imported module",
];

export function isStaleBundleError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  if (!message) return false;
  const normalized = message.toLowerCase();
  return MODULE_LOAD_FAILURE.some((needle) => normalized.includes(needle));
}

/**
 * Recarrega uma unica vez por chave. Devolve `true` quando a recarga foi
 * disparada e `false` quando o orcamento ja foi gasto — nesse caso quem chama
 * PRECISA mostrar um estado honesto, nunca repetir o mesmo retry inutil.
 */
export function recoverFromStaleBundle(key: string): boolean {
  if (typeof window === "undefined") return false;
  const marker = `${RELOAD_MARKER_PREFIX}${key}`;
  try {
    if (window.sessionStorage.getItem(marker)) return false;
    window.sessionStorage.setItem(marker, String(Date.now()));
  } catch {
    // Sem sessionStorage (navegacao privada antiga) nao ha como contar as
    // tentativas — e sem contador, recarregar seria arriscar um loop.
    return false;
  }
  window.location.reload();
  return true;
}

/**
 * O Vite emite `vite:preloadError` exatamente para este caso, e ele cobre os
 * imports que nao passam pelo boundary de rota (os `retryableLazyComponent` de
 * AppShell, dashboard, salao...), que hoje caem no mesmo beco.
 */
export function installStaleBundleRecovery(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("vite:preloadError", (event) => {
    // `preventDefault` impede que o Vite relance o erro e derrube a arvore
    // antes de a recarga acontecer.
    if (recoverFromStaleBundle("preload")) event.preventDefault();
  });
}
