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
    const value = env.localStorage?.getItem(POWER_PREFERENCE_KEY) ?? null;
    return value === "full" || value === "lite" ? value : null;
  } catch {
    // Armazenamento bloqueado: segue o automatico.
    return null;
  }
}

/**
 * A raiz so ganha o atributo no modo leve: no modo cheio ela fica identica ao
 * que sempre foi (e o atributo sai, para a troca ao vivo em Configuracoes).
 */
function apply(env, mode) {
  const root = env.document?.documentElement;
  if (mode === "lite") root?.setAttribute(POWER_ATTRIBUTE, "lite");
  else root?.removeAttribute?.(POWER_ATTRIBUTE);
  return mode;
}

/**
 * Liga o modo do aparelho. A preferencia gravada aplica na hora; no Mac sem
 * preferencia, o automatico pergunta a arquitetura (dica de alta entropia),
 * que chega em milissegundos e nunca segura o boot.
 *
 * @param {object} [env]
 * @returns {Promise<"full" | "lite">}
 */
export function startPowerMode(env = globalThis) {
  const stored = readStored(env);
  const nav = env.navigator;
  if (stored || !looksLikeMac(nav)) {
    return Promise.resolve(apply(env, resolvePowerMode(stored, null)));
  }
  if (looksLikeIpad(nav)) {
    return Promise.resolve(apply(env, resolvePowerMode(null, { platform: "macOS", architecture: "arm" })));
  }
  const data = nav?.userAgentData;
  if (typeof data?.getHighEntropyValues !== "function") {
    // Safari e Firefox: nenhum jeito de saber o chip. Leve, ja no boot.
    return Promise.resolve(apply(env, resolvePowerMode(null, { platform: "macOS" })));
  }
  return Promise.resolve()
    .then(() => data.getHighEntropyValues(["architecture"]))
    .then(
      (hints) => apply(env, resolvePowerMode(readStored(env), { platform: "macOS", architecture: hints?.architecture })),
      // Dica recusada: a mesma resposta de quem nao tem a dica.
      () => apply(env, resolvePowerMode(readStored(env), { platform: "macOS" })),
    );
}

/**
 * A escolha da tela de Configuracoes: "auto" | "lite" | "full".
 *
 * @param {object} [env]
 * @returns {"auto" | "lite" | "full"}
 */
export function readPowerPreference(env = globalThis) {
  return readStored(env) ?? "auto";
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
  try {
    if (preference === "lite" || preference === "full") {
      env.localStorage?.setItem(POWER_PREFERENCE_KEY, preference);
    } else {
      env.localStorage?.removeItem(POWER_PREFERENCE_KEY);
    }
  } catch {
    // Armazenamento bloqueado: vale so ate fechar a aba.
    if (preference === "lite" || preference === "full") {
      return Promise.resolve(apply(env, preference));
    }
  }
  return startPowerMode(env);
}
