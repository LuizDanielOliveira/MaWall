import {
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
} from "react";

type PublicChunk =
  "OrderPanel" | "StoreInfoDrawer" | "TableCheckoutScreen" | "CaptchaDialog" |
  "AddressStep" | "CheckoutScreen" | "DoneScreen" | "CardPaymentForm" | "OrdersScreen" | "CouponsScreen" | "AccountScreen" | "LoginScreen" | "ProductScreen" | "BuilderScreen" | "FlavorScreen" | "PartySuggest" | "RankRail" | "MakeYours" | "KitchenBrands" | "SearchScreen" | "GiftStrip" | "ReorderCard" | "BrandSheet" | "CartScreen" | "PixScreen" | "TrackingScreen" | "RateScreen" | "BranchSwitcher" | "WelcomeCouponPopup";

type RecoveryEnvironment = {
  origin: () => string | null;
  importModule: (url: string) => Promise<unknown>;
  /**
   * A versao PUBLICADA agora (o `builtAt` de `/version.json`), ou `null` se
   * nao deu para ler. Ausente = nao sabe perguntar (testes antigos, dev).
   */
  published?: () => Promise<string | null>;
  /** A versao DESTA pagina (a meta `app-built-at` do HTML que a abriu). */
  current?: () => string | null;
  reload?: () => void;
  storage?: () => Pick<Storage, "getItem" | "setItem"> | null;
};

/*
 * O DEPLOY QUE QUEBRAVA A ABA ABERTA (achado X13, 01/10/2026).
 *
 * Cada tela e um pedaco com hash no nome (`CartScreen-C0tHVBju.js`). O deploy
 * novo publica outros nomes e o servidor deixa de ter os antigos: quem estava
 * com a loja aberta tocava em "Ver sacola", o navegador pedia o pedaco velho,
 * levava 404 — e a tela de falha aparecia no meio do pedido. Um cliente viu,
 * e o dono viu a reclamacao. Repetir a MESMA URL (o que esta tela fazia) nunca
 * ia funcionar: o arquivo nao existe mais.
 *
 * O QUE ACONTECE AGORA, quando um `import()` de tela falha:
 *   1. pergunta `/version.json` (sem cache) se a loja publicada e outra;
 *   2. se e: a sacola ja esta no `localStorage` (gravada a cada mudanca) e o
 *      passo esta no endereco (`/sacola`, `/fechar`...), entao RECARREGA UMA
 *      VEZ — a pagina nova vem com os pedacos novos e abre no mesmo passo. A
 *      guarda contra laco e o `sessionStorage`: a mesma versao alvo nunca
 *      recarrega duas vezes, e sem armazenamento nao ha recarga nenhuma;
 *   3. se nao e (ou nao deu para saber): UMA nova tentativa com a URL do
 *      proprio pedaco e `?mawall_retry=1` (rede que oscilou, cache ruim);
 *   4. falhou de novo: a tela de falha, agora com "Recarregar".
 * NUNCA recarrega com um envio de pedido em andamento (`guardDeployReload`):
 * ali quem decide e o trilho de pagamento, e a tela de falha preserva tudo.
 */
const RELEASE_RELOAD_KEY = "shop:release-reload:v1";
let reloadAllowed: () => boolean = () => true;
/*
 * A recuperacao ja SOUBE que a loja publicada e outra (revisao de UX da R1,
 * M7). A tela de falha usa isto para nao oferecer "Tentar novamente" — que so
 * repetiria o pedaco que o deploy apagou — e oferecer recarregar ou voltar ao
 * cardapio. Sem a resposta (rede), a nova tentativa continua valendo.
 */
let staleRelease = false;
export const releaseIsStale = () => staleRelease;

/** O App diz quando recarregar e seguro (nenhum envio de pedido no ar). */
export function guardDeployReload(allowed: () => boolean): void {
  reloadAllowed = allowed;
}

/** Falha de BUSCA de pedaco (JS ou a folha dele), e nao erro de render. */
export function isChunkLoadFailure(error: unknown): boolean {
  return error instanceof Error &&
    /dynamically imported module|Importing a module script failed|Unable to preload CSS/.test(error.message);
}

const environment: RecoveryEnvironment = {
  origin: () => globalThis.location?.origin ?? null,
  importModule: (url) => import(/* @vite-ignore */ url),
  published: async () => {
    const response = await fetch("/version.json", { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(4_000) });
    const builtAt = response.ok ? ((await response.json()) as { builtAt?: unknown }).builtAt : null;
    return typeof builtAt === "string" ? builtAt : null;
  },
  current: () => document.querySelector('meta[name="app-built-at"]')?.getAttribute("content") || null,
  reload: () => location.reload(),
  storage: () => sessionStorage,
};

const failedLoads = new Set<() => void>();

/** Only the failed screen's own hashed JS asset can be imported again. */
export function failedChunkRetryUrl(
  error: unknown,
  chunk: PublicChunk,
  origin: string | null,
  attempt: number,
): string | null {
  if (!(error instanceof Error) || !origin) return null;
  const match = error.message.match(
    /^Failed to fetch dynamically imported module:\s*(https?:\/\/\S+)\s*$/,
  );
  if (!match) return null;
  try {
    const url = new URL(match[1]!);
    if (
      url.origin !== origin ||
      url.username ||
      url.password ||
      url.hash ||
      !new RegExp(`^/assets/${chunk}-[A-Za-z0-9_-]+\\.js$`).test(
        url.pathname,
      ) ||
      [...url.searchParams.keys()].some((key) => key !== "mawall_retry")
    )
      return null;
    url.searchParams.set("mawall_retry", String(attempt));
    return url.href;
  } catch {
    return null;
  }
}

/**
 * A recarga UNICA quando a loja publicada mudou. `true` = a pagina vai
 * embora (quem chamou segura a tela no carregando ate la).
 */
export async function reloadForNewRelease(runtime: RecoveryEnvironment): Promise<boolean> {
  if (!runtime.published || !runtime.current || !runtime.reload || !runtime.storage) return false;
  const mine = runtime.current();
  const published = await runtime.published().catch(() => null);
  if (mine && published && mine !== published) staleRelease = true;
  if (!mine || !published || mine === published || !reloadAllowed()) return false;
  try {
    const storage = runtime.storage();
    if (!storage || storage.getItem(RELEASE_RELOAD_KEY) === published) return false;
    storage.setItem(RELEASE_RELOAD_KEY, published);
  } catch {
    // Sem onde guardar a marca, recarregar poderia virar laco: nao recarrega.
    return false;
  }
  runtime.reload();
  return true;
}

/** Called only by the error screen's explicit retry, never by a timer. */
export function retryFailedLazyImports(): void {
  for (const retry of [...failedLoads]) retry();
}

/**
 * React.lazy caches rejections. Replacing only the failed lazy instance lets
 * the boundary retry without reloading the App and losing its checkout draft.
 * A same-origin hashed asset gets a fresh module URL for a failed fetch; no
 * script source, CSP exception, arbitrary URL, or payment action is involved.
 */
export function recoverableLazy<
  Module,
  // Same component constraint used by React.lazy.
  T extends ComponentType<any>,
>(
  load: () => Promise<Module>,
  select: (module: Module) => T,
  chunk: PublicChunk,
  runtime: RecoveryEnvironment = environment,
): ComponentType<ComponentProps<T>> {
  let failure: unknown;
  let retryUrl: string | null = null;
  let attempts = 0;
  const retry = () => {
    failedLoads.delete(retry);
    retryUrl = failedChunkRetryUrl(
      failure,
      chunk,
      runtime.origin(),
      ++attempts,
    );
    failure = undefined;
    Current = makeLazy();
  };
  const makeLazy = () =>
    lazy(async () => {
      try {
        const module = retryUrl
          ? ((await runtime.importModule(retryUrl)) as Module)
          : await load();
        return { default: select(module) };
      } catch (error) {
        failure = error;
        // A primeira falha de BUSCA ganha a recuperacao automatica (ver o
        // cabecalho): versao nova = recarga unica; mesma versao = uma nova
        // tentativa. As seguintes so com o toque da pessoa.
        if (!attempts && isChunkLoadFailure(error)) {
          if (await reloadForNewRelease(runtime)) return new Promise<never>(() => {});
          const fresh = failedChunkRetryUrl(error, chunk, runtime.origin(), ++attempts);
          if (fresh) {
            try {
              return { default: select((await runtime.importModule(fresh)) as Module) };
            } catch (second) {
              failure = second;
            }
          }
        }
        failedLoads.add(retry);
        throw failure;
      }
    });
  let Current = makeLazy();
  return function RecoverableScreen(props: ComponentProps<T>) {
    return createElement(Current, props);
  };
}
