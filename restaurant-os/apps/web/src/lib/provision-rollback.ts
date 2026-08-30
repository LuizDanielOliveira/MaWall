import type { PlatformProvisionRollback } from "./api";

/**
 * O DESFAZER DO PROVISIONAMENTO ASSISTIDO — a decisao, longe do JSX.
 *
 * `POST /platform/provision-runs/:id/rollback` existe na API desde sempre,
 * auditado, fail-closed e idempotente — e nunca teve botao. O console ja
 * revelava a conta orfa ("Verificar o que foi criado" chama
 * `GET /platform/provision-runs/:id`) e parava exatamente ali: o operador
 * descobria a conta e nao tinha o que fazer com a descoberta.
 *
 * TRES DESFECHOS, TRES FRASES. O servidor devolve um recibo DECLARADO em vez
 * de um 204 mudo, e cada campo separa um caso que a tela nao pode confundir:
 *
 *  - `alreadyRolledBack` — outra pessoa (ou outra aba) ja desfez. Nada foi
 *    apagado AGORA. Dizer "removido" aqui atribuiria a quem clicou um estrago
 *    que ele nao fez.
 *  - `deleted === null` sem `alreadyRolledBack` — reconciliacao: o tenant ja
 *    nao existia por outro caminho e so o registro do run foi fechado.
 *  - `deleted` com numeros — a remocao real. Os numeros sao o que o operador
 *    confere contra o que ele achava que ia sair.
 *
 * O motivo minimo de 8 caracteres e regra DESTA TELA, nao do servidor (que
 * aceita ate nulo). E o mesmo piso do painel de DLQ, e pela mesma razao: o
 * journal guarda a frase junto de `rollback.requested`, e "teste" nao explica
 * nada a quem ler o registro daqui a seis meses.
 */
export const ROLLBACK_REASON_MIN = 8;
export const ROLLBACK_REASON_MAX = 500;

export function canRequestProvisionRollback(reason: string): boolean {
  const trimmed = reason.trim();
  return (
    trimmed.length >= ROLLBACK_REASON_MIN &&
    trimmed.length <= ROLLBACK_REASON_MAX
  );
}

export type ProvisionRollbackOutcome = {
  messageKey: string;
  /** Numeros do que saiu, para interpolar. `null` quando nada foi removido. */
  deleted: PlatformProvisionRollback["deleted"];
};

export function provisionRollbackOutcome(
  result: PlatformProvisionRollback,
): ProvisionRollbackOutcome {
  if (result.alreadyRolledBack) {
    return {
      messageKey: "platformPage.accounts.provision.rollbackAlready",
      deleted: null,
    };
  }
  if (result.deleted === null) {
    return {
      messageKey: "platformPage.accounts.provision.rollbackReconciled",
      deleted: null,
    };
  }
  return {
    messageKey: "platformPage.accounts.provision.rollbackDone",
    deleted: result.deleted,
  };
}
