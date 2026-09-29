/**
 * O RELOGIO DAS CAPTURAS DE EVIDENCIA (V2-M16, Entregas V3 incremento 7).
 *
 * "Screenshots deterministicos separados da prova real de movimento
 * habilitado." As capturas da Central (`capture-delivery-evidence.mjs`) sao
 * FOTOS DE ESTADO: o instantaneo sintetico nascia com o relogio real
 * (`new Date()`) e a pagina lia o relogio real — "saiu ha N min", a hora
 * prometida, a moto simulada no meio da perna mudavam a cada execucao, e duas
 * capturas do mesmo caso nunca saiam iguais (medido: 2 de 2 casos com bytes
 * diferentes em duas execucoes seguidas).
 *
 * Aqui mora o que torna a foto repetivel, e so isso:
 *  - UM instante fixo (`EVIDENCE_NOW`) para o instantaneo E para a pagina;
 *  - o relogio da pagina PARADO nele (`Date.now()` e `new Date()` sem
 *    argumento); timers, quadros e `performance.now()` seguem andando;
 *  - o fuso da loja e o movimento reduzido emulados no navegador.
 *
 * A prova do movimento LIGADO nao e daqui: e dos testes de tempo com relogio
 * falso que anda (`o-mapa-mostra-agora`, `o-mapa-leaflet-mostra-agora`,
 * `movimento-reduzido-mesmas-acoes`), que desligam o movimento reduzido e
 * medem a moto andando. Nada disto entra no bundle do painel.
 */

/** Sexta-feira, 20:00 em Sao Paulo: um pico de entregas. */
export const EVIDENCE_NOW = "2026-09-26T23:00:00.000Z";
export const EVIDENCE_TIMEZONE = "America/Sao_Paulo";

/**
 * O script que a pagina roda antes de tudo: `Date` com o relogio parado em
 * `nowIso`. Com argumentos, `new Date(x)` e o de sempre; `Date()` como funcao
 * devolve o texto do instante fixo; `instanceof Date` continua valendo.
 */
export function frozenClockScript(nowIso = EVIDENCE_NOW) {
  const fixed = Date.parse(nowIso);
  if (!Number.isFinite(fixed)) throw new Error(`EVIDENCE_NOW_INVALID: ${nowIso}`);
  return `(() => {
    const FIXED = ${fixed};
    const RealDate = Date;
    function FixedDate(...args) {
      if (!new.target) return new RealDate(FIXED).toString();
      return args.length === 0 ? new RealDate(FIXED) : new RealDate(...args);
    }
    FixedDate.prototype = RealDate.prototype;
    Object.setPrototypeOf(FixedDate, RealDate);
    FixedDate.now = () => FIXED;
    FixedDate.parse = RealDate.parse;
    FixedDate.UTC = RealDate.UTC;
    globalThis.Date = FixedDate;
  })();`;
}

/**
 * Prepara uma pagina (CDP) para a foto de estado: movimento reduzido, o fuso
 * da loja e o relogio parado — ANTES de navegar.
 */
export async function prepareVisualCapture(page, { now = EVIDENCE_NOW } = {}) {
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await page.send("Emulation.setTimezoneOverride", {
    timezoneId: EVIDENCE_TIMEZONE,
  });
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: frozenClockScript(now),
  });
}
