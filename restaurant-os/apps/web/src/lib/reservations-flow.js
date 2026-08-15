/**
 * Reservas e fila: o que sobrevive a uma troca de aba, e quando o botao
 * "Sentar e abrir mesa" pode acender.
 *
 * POR QUE ESTE MODULO EXISTE. Duas regras da tela de Pessoas estavam escritas
 * dentro de efeitos e de JSX, e as duas mentiam para o operador:
 *
 * 1) UM EFEITO APAGAVA A SELECAO QUE A PROPRIA ACAO ACABARA DE FAZER.
 *    O efeito de permissao rodava a cada mudanca de `tab` e terminava em
 *    setSelection(null) / setDialog(null). So que o card de "Prioridades reais"
 *    e o deep-link de alerta escrevem selecao E aba no MESMO commit: a aba
 *    mudava, o efeito rodava logo em seguida e a selecao ia para o lixo. O
 *    operador clicava na prioridade e o painel de detalhe voltava para
 *    "Selecione uma pessoa" — clique sem resposta, sem erro nenhum na tela.
 *    A regra honesta nao e "trocou de aba, limpa tudo" e sim "o que nao
 *    pertence a aba ativa nao pode continuar selecionado".
 *
 * 2) O CTA DE SENTAR ACENDIA SEM MESA NENHUMA.
 *    O servidor resolve a mesa como `dto.tableId ?? reservation.tableId` e
 *    responde 400 "Informe a mesa para sentar o cliente." quando nao existe
 *    nenhuma das duas (services/api/src/reservations/reservations.service.ts).
 *    Numa filial recem-provisionada, sem mesa cadastrada, o botao ficava aceso
 *    convidando para um erro garantido. Mesa escolhida e pre-condicao do
 *    comando, e nao um detalhe que o servidor descobre depois.
 *
 * Logica pura, sem React: as duas regras podem ser provadas sem montar a tela.
 */

/** A aba dona de cada tipo de selecao do painel de detalhe. */
const SELECTION_TAB = Object.freeze({
  reservation: 'reservations',
  waitlist: 'waitlist',
});

/**
 * A aba dona de cada dialogo. O mapa e explicito de proposito: um `kind` novo
 * que ninguem mapear cai no ramo de "nao pertence" e fecha na troca de aba, em
 * vez de sobreviver invisivel sobre a aba errada.
 */
const DIALOG_TAB = Object.freeze({
  'new-reservation': 'reservations',
  'edit-reservation': 'reservations',
  'seat-reservation': 'reservations',
  'new-waitlist': 'waitlist',
  'edit-waitlist': 'waitlist',
  'seat-waitlist': 'waitlist',
});

export function selectionBelongsToTab(kind, tab) {
  return SELECTION_TAB[kind] === tab;
}

export function dialogBelongsToTab(kind, tab) {
  return DIALOG_TAB[kind] === tab;
}

/**
 * O comando de sentar so pode ser oferecido com uma mesa em maos. `saving`
 * entra aqui para o botao ter UMA fonte de verdade, e nao duas condicoes
 * parecidas espalhadas pelo JSX.
 */
export function canSubmitSeat({ selectedTableId, saving }) {
  if (saving) return false;
  return typeof selectedTableId === 'string' && selectedTableId.length > 0;
}

/**
 * Por que o comando esta bloqueado agora — `null` quando nao esta.
 *
 * 'authority' vem primeiro porque e o bloqueio mais grave: a lista de mesas nao
 * e confiavel, entao mesmo uma mesa selecionada pode ja estar ocupada. 'table'
 * e a ausencia de mesa, que o servidor recusaria com 400.
 */
export function seatBlockReason({ authorityKnown, selectedTableId }) {
  if (!authorityKnown) return 'authority';
  if (!canSubmitSeat({ selectedTableId, saving: false })) return 'table';
  return null;
}
