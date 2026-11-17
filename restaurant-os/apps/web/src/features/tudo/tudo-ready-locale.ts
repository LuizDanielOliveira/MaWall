/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia, entao registrar nela e o mesmo que registrar no
 * catalogo (a tecnica de `tudo-locale.ts` e de `novo-pedido-locale.ts`).
 */
import i18n from "i18next";

/**
 * O TEXTO DO PRONTO PELO TEMPO QUE SO APARECE DEPOIS DE UM TOQUE (15/11/2026).
 *
 * `tudo-locale.ts` importa a parte da secao de forma estatica, com os DOIS
 * idiomas: cada texto ali pesa duas vezes na abertura da rota. Por isso la fica
 * so o que o cartao desenha sem toque (`tudo.ready.*`). A folha em sequencia e
 * o fato "Tempo", o "Ao confirmar:", as recusas do servidor, o resultado do
 * lote, a secao do Despachar e o cancelamento por parceiro moram na parte
 * `tudoReady`, que chega so por `import()`, nunca por import estatico.
 *
 * A tela pede a parte no ocioso ao montar e AGUARDA `ensureTudoReadyLocale()`
 * antes de abrir a folha, mostrar uma recusa ou o resultado do lote: a espera
 * de 5 s cobre a chegada, e nunca aparece chave crua. Se a parte falhar (rede,
 * deploy novo), a promessa rejeita, o proximo pedido tenta de novo, e quem
 * chamou cai no texto generico da parte da secao (`tudo.sheet.failedGeneric`).
 *
 * Sem rede o `import()` nao chega: por isso o "Sem internet" e a confirmacao
 * descartada moram na parte da secao, nunca aqui.
 */
let pending: Promise<void> | null = null;
let loaded = false;

export function ensureTudoReadyLocale(): Promise<void> {
  pending ??= Promise.all([
    import("../../i18n/locales/parts/pt-BR.tudoReady"),
    import("../../i18n/locales/parts/en-US.tudoReady"),
  ])
    .then(([ptBR, enUS]) => {
      i18n.addResourceBundle("pt-BR", "translation", ptBR.default, true, true);
      i18n.addResourceBundle("en-US", "translation", enUS.default, true, true);
      loaded = true;
    })
    .catch((error: unknown) => {
      // Um chunk que falhou nao fica memorizado: o proximo pedido tenta de novo.
      pending = null;
      throw error;
    });
  return pending;
}

/** A parte ja esta no catalogo? Quem desenha decide sem esperar um tique. */
export function tudoReadyLocaleLoaded(): boolean {
  return loaded;
}

/*
 * COMO AS CHAVES SE LEEM (as duas partes), pelos tipos de `tudo-model.ts`:
 *  - `tudo.ready.seal.<TudoDue>`: fire, near (com `<b>` para o `Trans`), due,
 *    overdue e recheck; `overdueShort`/`overdueNow` no cartao estreito;
 *  - `tudo.ready.before|wait|ret.<TudoReadyFlow>` e `tudoReady.after.<flow>`:
 *    todos os fluxos menos a mesa, que fica fora do relogio. A entrega propria
 *    (`isOwnDeliveryFlow`) nao tem `before`: a linha e o "Despachar ..." de
 *    `tudo.ready.line`. Com motoboy ja escolhido vale `assigned` (`line`,
 *    `wait`, `ret`); pelo `channelNotice` do servidor, `ret.held` (HELD) e
 *    `ret.ifoodCourierManual` (MANUAL no entregador do iFood); o iFood que nao
 *    respondeu, `ret.ifoodCourierFailed`;
 *  - texto por parceiro: `...<TudoPartner>` (`IFOOD` | `NINETYNINE_FOOD`). O
 *    da 99Food leva o artigo dela ("a 99Food", "da 99Food"), nunca o
 *    `partnerTranslator`, que trocaria "Avisar o iFood" por "Avisar o 99Food";
 *  - recusas pelo codigo do servidor: `tudoReady.refuse.<code>` (a da praca,
 *    `ORDER_READY_STATION_FORBIDDEN.kitchen|bar`); os 200 que nao gravam,
 *    `tudoReady.outcome.ALREADY_READY|ALREADY_SNOOZED`.
 */
