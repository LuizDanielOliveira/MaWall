/**
 * MODO LEVE DO PAINEL NO MAC (04/10/2026).
 *
 * POR QUE EXISTE. O dono abriu o MaWall num Mac Intel e achou "meio travado":
 * o Mac inteiro esquenta com o painel parado. A bancada que emula um MacBook
 * Intel Retina (CPU 4x mais lenta, tela 2x; auditoria/desktop-mac-20261004-
 * desempenho) achou a causa com numero: animacoes que NUNCA terminam. O halo
 * de atencao das mesas do Salao muda `stroke-width` a cada quadro, e cada
 * quadro refaz estilo, layout e pintura do SVG inteiro — 15% da thread
 * principal com a tela parada, sem ninguem tocar em nada; o tracejado e o
 * radar de Entregas, 8%; o ponto "ao vivo" do Inicio mantem o compositor
 * desenhando sem parar por causa de um circulo de 8 px. Numa GPU integrada
 * Intel com tela Retina, e isso que vira ventoinha e bateria.
 *
 * O QUE DECIDE, e so isto: o atributo `data-ros-power="lite"` na raiz, que a
 * folha `design-system/power-lite.css` le (o que ela muda esta explicado la).
 * Nenhum dado, controle, texto ou atualizacao muda.
 *
 * QUEM LIGA (rodada 3, 04/10/2026). A preferencia gravada no aparelho
 * (`ros-power`: full | lite, escolhida em Configuracoes > Personalizacao)
 * vence. Sem ela, o modo leve liga em TODO Mac, a menos que o navegador
 * AFIRME que o processador e Apple (arquitetura "arm").
 *
 * Por que "todo Mac menos o que prova ser Apple", e nao "so o que prova ser
 * Intel", como era na passada 1: o Mac do dono e um MacBook Pro 16" 2019
 * (i9, GPU Intel UHD 630 ativa) com o BRAVE, e o Brave recusa ou embaralha as
 * dicas de alta entropia do `userAgentData` por privacidade — a pergunta
 * "x86?" voltava vazia e o modo leve nunca ligava justamente para quem o
 * pediu. O print do brave://gpu dele mostrou a GPU a 93-95% com qualquer aba
 * do MaWall aberta. Safari e Firefox nem tem `userAgentData`. Errar para o
 * lado leve custa pouco (so decoracao sai); errar para o lado cheio e o Mac
 * do dono fervendo. Quem tem chip Apple e navegador que diz isso (Chrome,
 * Edge, o app de mesa) fica com o painel de sempre.
 *
 * iPad: o Safari do iPadOS se apresenta como "MacIntel" (modo desktop), mas
 * tem tela de toque, e todo iPad tem chip Apple. Conta como "arm".
 *
 * POR QUE ESTE MODULO E BAIXADO SOB DEMANDA (main.tsx). O script de Entregas
 * mora perto do teto de 400 KiB por rota; qualquer byte no caminho de TODA
 * rota pesa. O main so pede este arquivo no Mac ou quando o aparelho ja tem
 * uma preferencia gravada — Windows e Linux sem preferencia nao baixam um
 * byte dele. A tela de Configuracoes importa o modulo direto (rota propria).
 *
 * Mesma filosofia do modo leve do mapa de Entregas (lib/map-quality.ts): a
 * preferencia local vence, o automatico decide o resto, e o modo leve so
 * desliga decoracao.
 */

export const POWER_PREFERENCE_KEY = "ros-power";
export const POWER_ATTRIBUTE = "data-ros-power";

/**
 * A escolha vale nesta aba mesmo quando o navegador bloqueia armazenamento.
 * `auto` tambem e uma escolha: precisa vencer um `full`/`lite` antigo que um
 * removeItem recusado deixou no disco. A chave fraca separa ambientes/janelas
 * sem prender nenhum deles; o epoch impede uma dica antiga de reaplicar modo.
 *
 * @type {WeakMap<object, { preference?: "auto" | "full" | "lite", epoch: number, mode: "full" | "lite" }>}
 */
const runtimeStates = new WeakMap();

function runtimeOf(env) {
  let state = runtimeStates.get(env);
  if (!state) {
    state = { epoch: 0, mode: "full" };
    runtimeStates.set(env, state);
  }
  return state;
}

/**
 * A tabela de decisao, pura (testada caso a caso em power-mode.test.mjs).
 *
 * @param {string | null | undefined} stored preferencia gravada
 * @param {{ platform?: string, architecture?: string } | null | undefined} hints
 *   `platform` "macOS" quando o aparelho e um Mac (por qualquer sinal);
 *   `architecture` so quando o navegador respondeu ("arm", "x86" ou "").
 * @returns {"full" | "lite"}
 */
export function resolvePowerMode(stored, hints) {
  if (stored === "full" || stored === "lite") return stored;
  if (String(hints?.platform).toLowerCase() !== "macos") return "full";
  // No Mac, so a resposta POSITIVA de chip Apple mantem o painel cheio. Dica
  // vazia, recusada, embaralhada ou ausente (Brave, Safari, Firefox) = leve.
  return String(hints?.architecture).toLowerCase() === "arm" ? "full" : "lite";
}

/**
 * E um Mac? Qualquer um dos tres sinais basta: o `navigator.platform`
 * ("MacIntel" ate no chip Apple), o user agent ("Macintosh") ou o
 * `userAgentData` ("macOS"). O Brave nao embaralha nenhum dos tres.
 *
 * So "Macintosh", e nao "Mac OS X": o iPhone escreve "like Mac OS X" no user
 * agent e nao e Mac.
 *
 * @param {{ platform?: string, userAgent?: string, userAgentData?: { platform?: string } } | null | undefined} nav
 */
export function looksLikeMac(nav) {
  return (
    /^Mac/.test(String(nav?.platform ?? "")) ||
    /Macintosh/.test(String(nav?.userAgent ?? "")) ||
    String(nav?.userAgentData?.platform ?? "").toLowerCase() === "macos"
  );
}

/** iPadOS no modo desktop: "MacIntel" com tela de toque (Mac nao tem toque). */
function looksLikeIpad(nav) {
  return Number(nav?.maxTouchPoints ?? 0) > 1;
}

function readStored(env) {
  try {
    const value = env.localStorage?.getItem?.(POWER_PREFERENCE_KEY) ?? null;
    return value === "full" || value === "lite" ? value : null;
  } catch {
    // Armazenamento bloqueado: segue o automatico.
    return null;
  }
}

function preferenceOf(env, state) {
  return state.preference ?? readStored(env) ?? "auto";
}

/**
 * A raiz so ganha o atributo no modo leve: no modo cheio ela fica identica ao
 * que sempre foi (e o atributo sai, para a troca ao vivo em Configuracoes).
 */
function apply(env, mode, state) {
  const root = env.document?.documentElement;
  if (mode === "lite") root?.setAttribute(POWER_ATTRIBUTE, "lite");
  else root?.removeAttribute?.(POWER_ATTRIBUTE);
  state.mode = mode;
  return mode;
}

/**
 * Liga o modo do aparelho. A preferencia gravada aplica na hora; no Mac sem
 * preferencia, o automatico comeca leve e pergunta a arquitetura (dica de
 * alta entropia). Uma dica pendente nunca segura o boot, e so a resposta da
 * chamada mais nova pode trocar esse modo pelo cheio de um chip Apple.
 *
 * @param {object} [env]
 * @returns {Promise<"full" | "lite">}
 */
export function startPowerMode(env = globalThis) {
  const state = runtimeOf(env);
  const epoch = ++state.epoch;
  const stored = preferenceOf(env, state);
  const nav = env.navigator;
  if (stored !== "auto" || !looksLikeMac(nav)) {
    return Promise.resolve(apply(env, resolvePowerMode(stored, null), state));
  }
  if (looksLikeIpad(nav)) {
    return Promise.resolve(apply(env, "full", state));
  }
  // A dica pode nunca chegar (Brave, politica do navegador). O Mac sem prova
  // positiva de chip Apple ja recebe o leve, antes de qualquer promessa.
  apply(env, "lite", state);
  const data = nav?.userAgentData;
  if (typeof data?.getHighEntropyValues !== "function") {
    return Promise.resolve(state.mode);
  }
  const settle = (architecture) => {
    // Uma escolha ou um boot novo tomou o lugar desta pergunta. Nem o
    // atributo nem o resultado devolvido ao chamador recuperam o modo velho.
    if (state.epoch !== epoch) return state.mode;
    return apply(
      env,
      resolvePowerMode(preferenceOf(env, state), { platform: "macOS", architecture }),
      state,
    );
  };
  return Promise.resolve()
    .then(() => data.getHighEntropyValues(["architecture"]))
    .then(
      (hints) => settle(hints?.architecture),
      // Dica recusada: a mesma resposta de quem nao tem a dica.
      () => settle(undefined),
    );
}

/**
 * A escolha da tela de Configuracoes: "auto" | "lite" | "full".
 *
 * @param {object} [env]
 * @returns {"auto" | "lite" | "full"}
 */
export function readPowerPreference(env = globalThis) {
  return preferenceOf(env, runtimeOf(env));
}

/**
 * Grava a escolha NESTE aparelho e aplica na hora, sem recarregar. "auto"
 * apaga a preferencia e devolve a decisao ao automatico.
 *
 * @param {"auto" | "lite" | "full"} preference
 * @param {object} [env]
 * @returns {Promise<"full" | "lite">} o modo que ficou valendo
 */
export function setPowerPreference(preference, env = globalThis) {
  const state = runtimeOf(env);
  state.preference = preference === "lite" || preference === "full" ? preference : "auto";
  // Aplicar vem antes de persistir: getter/set/remove podem falhar ou estar
  // ausentes, sem desfazer a escolha nem deixar uma dica anterior vence-la.
  const applied = startPowerMode(env);
  try {
    if (state.preference === "lite" || state.preference === "full") {
      env.localStorage?.setItem?.(POWER_PREFERENCE_KEY, state.preference);
    } else {
      env.localStorage?.removeItem?.(POWER_PREFERENCE_KEY);
    }
  } catch {
    // A escolha ja vale na memoria desta aba; so a persistencia foi recusada.
  }
  return applied;
}
