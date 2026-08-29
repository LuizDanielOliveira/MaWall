/**
 * Regras da tela de PRECO POR CANAL — modulo PURO.
 *
 * Mesma divisao dos dois vizinhos de catalogo (`catalog-import-ui`,
 * `catalog-publication-ui`): a aritmetica que decide o que a tela mostra e o
 * que um botao pode fazer nao vive dentro do React, porque a regressao aqui nao
 * tem sintoma visual — ela grava o numero errado e ninguem ve ate o extrato.
 *
 * A REGRA QUE ESTE ARQUIVO INTEIRO EXISTE PARA DEFENDER:
 *
 *   apagar NAO e gravar zero.
 *
 * Ausencia de linha significa "publique o preco da casa"; zero e um preco que
 * alguem DECIDIU (brinde, item de campanha). Sao duas operacoes diferentes no
 * servidor — `DELETE` e `PUT { priceCents: 0 }` — e uma tela que oferecesse um
 * campo so, com "vazio = volta ao normal", transformaria o brinde em preco da
 * casa no primeiro operador que limpasse o campo sem querer. Por isso
 * `parsePriceInput("")` devolve `null` como AUSENCIA DE ENTRADA e nunca zero, e
 * por isso existem `canDecideChannelPrice` e `canClearChannelPrice` separados.
 */

/**
 * Erros que o servidor devolve nestas tres rotas, e que a tela precisa saber
 * dizer em portugues.
 *
 * Lista explicita e nao "mostre `error.message`": as mensagens do servidor sao
 * escritas para quem le log, e duas delas descrevem CORRIDA — outro operador
 * mexeu na mesma linha entre a leitura desta tela e o clique. Quem esta olhando
 * precisa saber que deve reler, nao que "algo deu errado".
 */
export const CHANNEL_PRICE_ERROR_CODES = [
  "CHANNEL_PRICE_NOT_SET",
  "CHANNEL_PRICE_ALREADY_CLEARED",
  "INTEGRATION_CONNECTION_TERMINAL",
];

/**
 * Codigo do erro -> sufixo da chave de traducao.
 *
 * Devolve `"unknown"` para o que nao esta na lista em vez de `null`: a tela
 * sempre tem uma frase para mostrar, e um `null` que virasse string vazia
 * deixaria o operador com um formulario que recusou em silencio.
 */
export function channelPriceErrorKey(error) {
  const code =
    typeof error === "string" ? error : (error?.payload?.code ?? error?.code);
  return CHANNEL_PRICE_ERROR_CODES.includes(code) ? code : "unknown";
}

/**
 * A conexao aceita uma DECISAO nova de preco?
 *
 * `!== "DISCONNECTED"` e nao `canRunIntegrationOperations(status)`, e a
 * diferenca e deliberada: aquele helper libera so `ACTIVE` e `DEGRADED` porque
 * governa operacao que FALA com o parceiro. Decidir preco de canal nao manda um
 * byte para fora — grava uma linha nossa que so vai ao ar na proxima
 * publicacao. Usar o helper generico aqui travaria a conexao em `PENDING` ou
 * `ERROR` justamente enquanto ela e configurada, que e quando o operador esta
 * preparando os precos. O servidor recusa exatamente um estado
 * (`INTEGRATION_CONNECTION_TERMINAL` em `DISCONNECTED`) e a tela espelha esse
 * estado, nem mais nem menos.
 */
export function canDecideChannelPrice(status) {
  return status !== "DISCONNECTED";
}

/**
 * Apagar e SEMPRE permitido, inclusive em conexao desconectada.
 *
 * Nao e simetria por elegancia: voltar ao preco da casa e a operacao segura por
 * definicao, e uma conexao desconectada e exatamente onde sobra preco de canal
 * orfao que alguem vai querer limpar. O servidor concorda — `clear` nao chama
 * `assertConnectionAcceptsDecisions`.
 *
 * Recebe a linha para poder recusar o que nao existe: sem linha decidida nao ha
 * o que apagar, e o `DELETE` responderia 404 `CHANNEL_PRICE_NOT_SET`.
 */
export function canClearChannelPrice(row) {
  return Boolean(row) && row.channelPriceCents !== null;
}

/**
 * NAO EXISTE `parsePriceInput` NESTE MODULO, E A AUSENCIA E A DECISAO.
 *
 * O produto ja tem UM parser de dinheiro para formulario — `parseMoneyInput`
 * (`ui/formatters`), sobre `parseMoney` de `@restaurant-os/money-core` — e ele
 * ja resolve, com regionalizacao ativa, tudo que um parser proprio aqui
 * refaria pior: virgula e ponto, separador de milhar, teto de
 * `MAX_MONEY_INPUT_CENTS` (o MESMO que o DTO do servidor impoe) e, sobretudo,
 * `{ ok: false, code: "EMPTY" }` para campo vazio.
 *
 * Esse ultimo ponto e exatamente a regra do cabecalho deste arquivo: campo
 * vazio e "nao digitei nada", nunca "de graca". Um segundo parser aqui seria um
 * segundo lugar onde essa regra pode divergir — e o dia em que divergisse,
 * limpar o campo viraria brinde na vitrine do parceiro.
 *
 * O painel importa o canonico. O que sobra para este modulo e o que e proprio
 * do CANAL: distinguir ausencia de decisao, decisao de zero, e quem pode o que.
 */

/**
 * TAMBEM NAO EXISTE `formatPriceInput` AQUI, pela mesma razao.
 *
 * A primeira versao deste modulo tinha um, feito de duas casas fixas mais um
 * `replace` de ponto por virgula — isto e, uma virgula CRAVADA no codigo. Sob
 * `en-US` o campo mostraria "32,00" para um valor que aquele locale escreve
 * "32.00", e o operador corrigiria a mao um numero que estava certo.
 *
 * O formatador canonico (`formatCurrency`, sobre `formatMoney` de money-core)
 * ida-e-volta com `parseMoneyInput` nos dois locales suportados — "R$ 32,00" e
 * "$32.00" voltam ambos como 3200 —, entao o campo pode ser preenchido com ele
 * e reparseado sem perda. Um formatador proprio aqui nao ganharia nada e
 * carregaria a suposicao de que o mundo usa virgula.
 */

/**
 * O rascunho mudou alguma coisa em relacao ao que esta gravado?
 *
 * Compara contra `channelPriceCents` (a DECISAO) e nao contra
 * `publishedPriceCents` (o que sai na vitrine). Comparar com o publicado faria
 * o botao ficar apagado quando o operador digita, num produto sem decisao,
 * exatamente o preco da casa — que e uma decisao legitima e diferente de nao
 * ter decisao: ela CONGELA aquele numero para o canal, e o preco do salao pode
 * subir amanha sem levar o do canal junto.
 */
export function isChannelPriceDirty(row, draftCents) {
  if (!row) return false;
  if (typeof draftCents !== "number") return false;
  return row.channelPriceCents !== draftCents;
}

/**
 * O que o operador precisa ver sobre a origem do numero.
 *
 * `HOUSE_PRICE` e o estado PERIGOSO e por isso e o unico marcado: e o preco do
 * salao vazando para um canal que cobra comissao. Nao e defeito — e o default
 * de quem nunca decidiu — mas quem olha a tela tem que conseguir separar, num
 * relance, as duas linhas que mostram "R$ 32,00" por motivos opostos.
 */
export function channelPriceNeedsAttention(row) {
  return Boolean(row) && row.priceSource === "HOUSE_PRICE";
}

/** A linha esta a venda hoje? Inativo e indisponivel sao decisoes diferentes. */
export function isChannelPriceRowSellable(row) {
  return Boolean(row) && row.isActive && row.isAvailable;
}

/**
 * Filtra e ordena o cardapio para a revisao.
 *
 * A ordem e por CATEGORIA e depois nome, e nao a do servidor: o operador que
 * ajusta preco de canal ajusta uma categoria inteira de uma vez ("todas as
 * bebidas sobem 15%"), e uma lista em ordem de criacao o obrigaria a caçar.
 *
 * `filter: "house"` e o atalho que resolve o trabalho real desta tela — mostrar
 * so o que ainda publica o preco do salao no canal com comissao.
 */
export function channelPriceRows(products, options = {}) {
  const search = String(options.search ?? "")
    .trim()
    .toLowerCase();
  const filter = options.filter ?? "all";

  const rows = (products ?? []).filter((row) => {
    if (filter === "house" && row.priceSource !== "HOUSE_PRICE") return false;
    if (filter === "channel" && row.priceSource !== "CHANNEL_PRICE") {
      return false;
    }
    if (!search) return true;
    const haystack = `${row.name ?? ""} ${row.categoryName ?? ""}`.toLowerCase();
    return haystack.includes(search);
  });

  return rows.sort((a, b) => {
    // Produto sem categoria vai para o FIM e nao para o comeco: ele e a excecao
    // administrativa, e abrir a lista por ele empurraria o cardapio de verdade
    // para baixo da dobra.
    const ca = a.categoryName ?? "￿";
    const cb = b.categoryName ?? "￿";
    if (ca !== cb) return ca.localeCompare(cb, "pt-BR");
    return String(a.name ?? "").localeCompare(String(b.name ?? ""), "pt-BR");
  });
}

/**
 * Quantas linhas ainda publicam o preco da casa neste canal.
 *
 * Recalculado da LISTA e nao lido de `summary.usingHousePrice`: o resumo vem do
 * servidor e a lista e o que esta na tela: depois de um `PUT` otimista os dois
 * divergem por um instante, e o numero do topo nao pode discordar do que o
 * operador conta com o dedo logo abaixo.
 */
export function countUsingHousePrice(products) {
  return (products ?? []).filter((row) => row.priceSource === "HOUSE_PRICE")
    .length;
}
