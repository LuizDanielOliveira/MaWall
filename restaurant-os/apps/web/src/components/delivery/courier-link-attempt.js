/**
 * A CHAVE DE IDEMPOTENCIA DAS DUAS ACOES DO LINK DO ENTREGADOR — sem React.
 *
 * `POST /delivery/couriers/:id/link` e `.../link/revoke` sao REQUIRED no
 * inventario de idempotencia, e o inventario promete uma coisa concreta: "o
 * duplo clique do operador nao pode contar dois envios nem revogar duas vezes —
 * e a resposta do envio carrega o link, que uma retentativa perdida de rede
 * precisa receber IGUAL, nao um segundo".
 *
 * O cliente nao entregava isso: `apiFetch` carimba uma chave ALEATORIA a cada
 * chamada quando quem chama nao traz a sua. Duas chamadas da MESMA intencao
 * viravam dois comandos — dois recibos, dois `sentCount++`, dois `expiresAt`.
 *
 * POR QUE A CHAVE NAO E FIXA POR ENTREGADOR. `courier.link.issue.<id>` cru
 * cumpriria a promessa e quebraria duas coisas piores:
 *
 *  1. MANDAR DE NOVO E UMA ACAO DE VERDADE. O servidor renova o link por 30
 *     dias e incrementa `sentCount` a cada envio; o recibo vive 24 h. Com chave
 *     fixa, todo envio do dia seguinte ao primeiro voltaria como replay: o link
 *     NAO seria renovado, a ficha continuaria mostrando o vencimento velho, e o
 *     operador que apertou justamente porque o link ia expirar nao saberia que
 *     nada aconteceu.
 *  2. REVOGAR PRECISA REVOGAR. Com chave fixa, a sequencia revogar -> emitir de
 *     novo -> revogar devolveria o recibo da PRIMEIRA revogacao e deixaria o
 *     SEGUNDO link vivo no celular do motoboy enquanto a ficha diz "revogado".
 *     Um cliente nao pode causar isso.
 *
 * Entao a chave e determinada pela TENTATIVA, nao pela chamada: ela nasce no
 * primeiro toque, sobrevive a toda retentativa daquele toque — duplo clique,
 * retentativa do navegador, o operador tocando de novo depois do timeout — e so
 * e trocada quando a tentativa FECHA BEM (`settle`). Enquanto a tentativa nao
 * fechou, o servidor ve um comando so e devolve o mesmo recibo, com o mesmo
 * link. Depois que fechou, o toque seguinte e outra intencao — e conta.
 *
 * Erro nao fecha a tentativa de proposito: no kernel, `FAILED` e re-executavel,
 * entao repetir a chave depois de uma falha roda o comando de novo em vez de
 * devolver o erro engarrafado.
 */

/** As duas acoes do link. Qualquer outra e erro de programacao, nao 400. */
const ACTIONS = new Set(["issue", "revoke"]);

/**
 * Um registro de tentativas ABERTAS, por acao e entregador.
 *
 * `mint` existe para o teste: em producao e um nonce aleatorio, e o que o teste
 * precisa provar nao e o sorteio, e sim QUANDO ele acontece.
 */
export function createCourierLinkAttempts(mint) {
  const nonce = typeof mint === "function" ? mint : randomNonce;
  const open = new Map();
  return {
    /** A chave da tentativa ABERTA daquela acao, criando-a se nao houver. */
    key(action, courierId) {
      const slot = slotOf(action, courierId);
      const current = open.get(slot);
      if (current !== undefined) return current;
      const minted = `courier.link.${slot}.${nonce()}`;
      open.set(slot, minted);
      return minted;
    },
    /** A tentativa fechou BEM: o proximo toque e outra intencao. */
    settle(action, courierId) {
      open.delete(slotOf(action, courierId));
    },
    /** Quantas tentativas estao abertas — so o teste precisa disso. */
    get openCount() {
      return open.size;
    },
  };
}

/**
 * `<acao>.<entregador>` dentro do alfabeto que o kernel aceita
 * (`^[A-Za-z0-9._:-]{8,200}$`). O id vem do banco (uuid), mas quem monta a
 * chave e esta tela: trocar um caractere fora do alfabeto em vez de recusar
 * mantem a chave estavel, que e a propriedade que importa. O teto deixa espaco
 * para o prefixo e para o nonce dentro dos 200.
 */
function slotOf(action, courierId) {
  if (!ACTIONS.has(action)) {
    throw new TypeError("courier_link_attempt_unknown_action");
  }
  const target = String(courierId ?? "")
    .replace(/[^A-Za-z0-9._:-]/g, "-")
    .slice(0, 120);
  if (target === "") {
    throw new TypeError("courier_link_attempt_without_courier");
  }
  return `${action}.${target}`;
}

function randomNonce() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
