/**
 * Regras da administracao de promocoes — modulo PURO.
 *
 * Cinco rotas de CRUD de cupom existiam, testadas, e nenhuma tela do admin as
 * chamava. Este modulo e a metade do conserto que nao pode viver dentro do
 * React: o que o formulario mostra por tipo, o que a parede de release
 * significa, e o que o servidor vai recusar antes de a rede ser gasta.
 *
 * O QUE ESTE MODULO NAO FAZ, E POR QUE: nao reimplementa `refuseCouponDraft`.
 * Aquela funcao e pura, mora no servidor, ja atravessa a fronteira HTTP com o
 * `reason` em `code` (ao contrario da recusa do cliente anonimo, que e generica
 * de proposito) e ja e a MESMA resposta para criar e editar. Uma copia aqui
 * seria um segundo lugar onde a regra pode divergir — e divergiria no dia em
 * que alguem mudasse o teto num lado so. O que este arquivo faz e traduzir o
 * `reason` recebido e impedir o unico erro que da para impedir sem duplicar
 * regra: mandar um corpo que o TIPO escolhido nao comporta.
 */

/** Os tres tipos que o enum do banco declara. */
export const COUPON_TYPES = ["PERCENT", "FIXED", "FREE_SHIPPING"];

/**
 * Motivos de recusa do cadastro, como o servidor os devolve em `code`.
 *
 * Espelho de `COUPON_DRAFT_REFUSAL`. A lista existe para a tela saber quais
 * tem frase propria — o resto cai numa mensagem generica em vez de imprimir o
 * texto do servidor, que e escrito para quem le log.
 */
export const COUPON_REFUSAL_CODES = [
  "CODE_TOO_SHORT",
  "CODE_CHARSET",
  "PERCENT_REQUIRED",
  "PERCENT_OUT_OF_RANGE",
  "AMOUNT_REQUIRED",
  "AMOUNT_OUT_OF_RANGE",
  "VALUE_NOT_FOR_TYPE",
  "MIN_SUBTOTAL_OUT_OF_RANGE",
  "WINDOW_INVERTED",
  "NO_FULFILLMENT",
];

export function couponRefusalKey(error) {
  const code =
    typeof error === "string" ? error : (error?.payload?.code ?? error?.code);
  if (COUPON_REFUSAL_CODES.includes(code)) return code;
  // 409 do codigo repetido nao tem `code` proprio no servidor — so o status.
  if (error?.status === 409) return "CODE_TAKEN";
  return "unknown";
}

/**
 * Normalizacao do codigo, IGUAL a do servidor e a do cliente da loja.
 *
 * Espelhada e nao inventada: a chave unica e `(tenant, filial, code)` e o
 * cliente digita o codigo no celular. Duas normalizacoes diferentes fariam a
 * mesma promocao virar duas — e e por isso que a previa aparece no formulario:
 * o dono digita "Bem Vindo 10" e precisa VER que o cliente vai usar
 * "BEMVINDO10".
 */
export function normalizeCouponCode(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, "")
    .toUpperCase()
    .slice(0, 32);
}

/**
 * Qual campo de VALOR este tipo comporta.
 *
 * `Coupon_value_matches_type` no banco proibe um FREE_SHIPPING carregando
 * `percentOff`, e o servidor recusa com `VALUE_NOT_FOR_TYPE`. A tela nao
 * precisa repetir a regra — precisa nao OFERECER o campo errado, que e outra
 * coisa: um formulario que mostra "percentual" para frete gratis e um convite
 * a preencher algo que sera recusado.
 */
export function couponValueField(type) {
  if (type === "PERCENT") return "percentOff";
  if (type === "FIXED") return "amountOffCents";
  return null;
}

/**
 * O corpo a enviar, com o valor do tipo ERRADO removido.
 *
 * Trocar o tipo no formulario tem que LIMPAR o valor antigo — se o rascunho
 * mantivesse `percentOff` depois de virar FIXED, o servidor recusaria com
 * `VALUE_NOT_FOR_TYPE` e o dono veria um erro sobre um campo que a tela nem
 * mostra mais. O servidor faz a mesma limpeza no `update`; aqui ela evita a
 * viagem.
 */
export function couponBodyForType(draft) {
  const field = couponValueField(draft?.type);
  const body = { ...draft };
  if (field !== "percentOff") delete body.percentOff;
  if (field !== "amountOffCents") delete body.amountOffCents;
  return body;
}

/**
 * A promocao alcanca alguma modalidade?
 *
 * Espelho de `Coupon_applies_somewhere`. E a unica pre-checagem de coerencia
 * que vale a pena na tela, porque os dois interruptores estao lado a lado e o
 * estado invalido e alcancavel com um clique — deixar o servidor recusar seria
 * uma ida a rede para dizer o que a tela ja tinha na mao.
 */
export function couponReachesSomeone(draft) {
  return Boolean(draft?.appliesToPickup || draft?.appliesToDelivery);
}

/**
 * A PAREDE. O estado mais importante desta tela.
 *
 * `PUBLIC_COUPON` e capacidade de release com `safeDefault: false`. Ate
 * 14/09/2026 ela tambem estava em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` sob
 * o codigo `PUBLIC_LINK_NOT_REVALIDATED` e nem com a env ligada o cupom valia
 * em producao; essa trava de codigo caiu, e hoje quem decide e a env,
 * desligada ate o dono vira-la (decisao de 24/09/2026, tarefa 22). Com ela
 * off, a loja publica recusa `couponCode` e nem encaminha o subtotal para a
 * promocao automatica. O estado vem sempre do servidor: esta funcao nao sabe
 * nada da env, so le o que a lista trouxe.
 *
 * Tres estados e nao dois. "Nao sei ainda" existe porque a tela renderiza antes
 * da resposta chegar, e um `false` otimista faria o aviso piscar em toda
 * abertura; um `true` otimista faria a tela mentir por um instante — e essa e a
 * mentira cara, porque e a que o dono acredita.
 */
export function couponWallState(page) {
  if (!page || typeof page.capabilities?.coupon !== "boolean") return "UNKNOWN";
  return page.capabilities.coupon ? "LIVE" : "BLOCKED";
}

/**
 * O cadastro esta liberado mesmo com a parede de pe?
 *
 * SIM, sempre, e a escolha e deliberada: preparar promocao antes de a parede
 * cair e trabalho legitimo, e esconder a tela so faria o dono cadastrar por
 * outro caminho. O que nao pode e ele ANUNCIAR sem saber — por isso a parede e
 * dita, nao obedecida.
 */
export function couponEditingAllowed() {
  return true;
}

/** Tom do selo de estado. `EXPIRED` e neutro: acabou, nao quebrou. */
export function couponStatusTone(status) {
  if (status === "ACTIVE") return "success";
  if (status === "PAUSED") return "warning";
  if (status === "SCHEDULED") return "info";
  return "muted";
}

/**
 * O cupom acabou por TETO, e nao por data?
 *
 * Nao existe estado `EXHAUSTED` no servidor de proposito (teto atingido e uma
 * comparacao entre duas colunas, e um filtro que a lista mostra mas a consulta
 * nao encontra e uma tela que mente). Mas a tela AINDA precisa dizer que aquele
 * cupom nao pega mais: sem isto ele aparece "Ativo" com zero restantes, e o
 * dono passa a tarde perguntando por que o cliente reclama.
 */
export function couponExhausted(coupon) {
  const usage = coupon?.usage;
  if (!usage) return false;
  return usage.cap > 0 && usage.redeemed >= usage.cap;
}

/**
 * O contador e o LIVRO batem?
 *
 * `redeemedCount` e a coluna que o CAS de `redeemOnAccept` incrementa; `ledger`
 * conta as linhas de resgate. Divergir e sintoma de algo errado, e a tela do
 * dono e onde isso aparece primeiro — em silencio, os dois numeros nunca sao
 * comparados por ninguem.
 */
export function couponLedgerMismatch(detail) {
  if (!detail?.usage || typeof detail.usage.ledger !== "number") return false;
  return detail.usage.ledger !== detail.usage.redeemed;
}

/**
 * O default que surpreende: `maxRedemptionsPerPhone` nasce `1`.
 *
 * Uma promocao PERMANENTE cadastrada sem tocar neste campo vale uma vez por
 * telefone — que e "primeira compra com desconto". Legitimo, e diferente do que
 * a maioria espera. O dono descobre pela reclamacao do cliente que tentou usar
 * de novo, e nao ha nada na tela que explique. Esta funcao e o gancho do aviso.
 */
export function couponLimitsToFirstPurchase(draft) {
  return (draft?.maxRedemptionsPerPhone ?? 1) === 1;
}
