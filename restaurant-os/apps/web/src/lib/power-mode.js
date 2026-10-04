/**
 * MODO LEVE DO PAINEL NO MAC INTEL (04/10/2026).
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
 * QUEM LIGA. A preferencia gravada no aparelho (`ros-power`: full | lite)
 * vence; sem ela, o modo leve liga SO no Mac com processador Intel —
 * `navigator.userAgentData` diz plataforma "macOS" e arquitetura "x86".
 * Windows, Linux, Mac com chip Apple e Safari (sem `userAgentData`) ficam
 * exatamente como estavam: sem o atributo, a folha nao casa nada.
 *
 * POR QUE ESTE MODULO E BAIXADO SOB DEMANDA (main.tsx). O script de Entregas
 * estava a 0,25 KiB do teto de 400 KiB por rota; qualquer byte no caminho de
 * TODA rota estourava. O main so pede este arquivo no Mac
 * (`navigator.platform` "MacIntel", Intel e chip Apple) — Windows e Linux nao
 * baixam um byte dele, e por isso a preferencia gravada so vale no Mac.
 *
 * Mesma filosofia do modo leve do mapa de Entregas (lib/map-quality.ts): a
 * preferencia local vence, o automatico decide o resto, e o modo leve so
 * desliga decoracao.
 */

export const POWER_PREFERENCE_KEY = "ros-power";
export const POWER_ATTRIBUTE = "data-ros-power";

/**
 * @param {string | null | undefined} stored preferencia gravada
 * @param {{ platform?: string, architecture?: string } | null | undefined} hints
 * @returns {"full" | "lite"}
 */
export function resolvePowerMode(stored, hints) {
  if (stored === "full" || stored === "lite") return stored;
  // Sem dica (Safari, navegador antigo, dica recusada) a resposta e "nao":
  // na duvida o painel fica como sempre foi.
  return String(hints?.platform).toLowerCase() === "macos" &&
    String(hints?.architecture).toLowerCase() === "x86"
    ? "lite"
    : "full";
}

/**
 * Liga o modo do aparelho. A preferencia gravada aplica na hora; o automatico
 * espera a dica de arquitetura, que chega em milissegundos e nunca segura o
 * boot. So o modo leve escreve o atributo: no modo cheio a raiz fica identica
 * ao que sempre foi.
 *
 * @param {{ localStorage?: Pick<Storage, "getItem"> | null, navigator?: { userAgentData?: { platform?: string, getHighEntropyValues?: (hints: string[]) => Promise<{ platform?: string, architecture?: string }> } }, document?: { documentElement: { setAttribute(name: string, value: string): void } } }} [env]
 * @returns {Promise<"full" | "lite">}
 */
export function startPowerMode(env = globalThis) {
  let stored = null;
  try {
    stored = env.localStorage?.getItem(POWER_PREFERENCE_KEY) ?? null;
  } catch {
    // Armazenamento bloqueado: segue o automatico.
  }
  const apply = (mode) => {
    if (mode === "lite") {
      env.document?.documentElement.setAttribute(POWER_ATTRIBUTE, mode);
    }
    return mode;
  };
  const data = env.navigator?.userAgentData;
  if (
    stored === "full" ||
    stored === "lite" ||
    String(data?.platform).toLowerCase() !== "macos" ||
    typeof data?.getHighEntropyValues !== "function"
  ) {
    return Promise.resolve(apply(resolvePowerMode(stored, data)));
  }
  // So o Mac paga a pergunta da arquitetura (dica de alta entropia).
  return data.getHighEntropyValues(["architecture"]).then(
    (hints) => apply(resolvePowerMode(stored, { platform: data.platform, ...hints })),
    () => "full",
  );
}
