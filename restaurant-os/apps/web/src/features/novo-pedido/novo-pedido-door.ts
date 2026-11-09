import { useEffect, useMemo, useSyncExternalStore } from "react";
import { onLogoutIntent } from "../../auth/logout-intent";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import type { Owner } from "./model/draft";
import {
  heldCount,
  heldVersion,
  pendingDiscard,
  purgeAllHeld,
  purgeForeignHeld,
  subscribeHeld,
} from "./model/held-signal";

/*
 * A PORTA DO NOVO PEDIDO: o unico import estatico de Pedidos e da Tela de
 * Tudo. Sem React pesado: o modal (e o texto dele) chega sob demanda, num
 * chunk proprio, no toque em "Novo pedido" (ou no ocioso da Tela de Tudo).
 *
 * Daqui saem tambem o "Retomar (N)" dos hosts (quantos rascunhos em espera) e
 * a limpeza dos rascunhos quando alguem sai da conta (LGPD): os rascunhos
 * guardam nome, telefone e endereco de cliente neste aparelho.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

let modulePromise: Promise<typeof import("./novo-pedido-lazy")> | null = null;

/**
 * O modal e o texto dele, juntos: o `lazy` nunca resolve com chave crua. Em
 * dois saltos (`novo-pedido-hop.ts`): a lista de dependencias do modal mora
 * no salto, fora do fecho das rotas.
 */
export function loadNovoPedido() {
  modulePromise ??= import("./novo-pedido-hop")
    .then((hop) => hop.loadModalModule())
    .catch((error: unknown) => {
      modulePromise = null;
      throw error;
    });
  return modulePromise;
}

/** Aquecer no ocioso (Tudo) ou no ponteiro/foco do botao (Pedidos). */
export function prefetchNovoPedido() {
  void loadNovoPedido().catch(() => undefined);
}

export const NovoPedidoModal = retryableLazyComponent(() =>
  loadNovoPedido().then((module) => ({ default: module.default })),
);

export const HeldDraftsPopover = retryableLazyComponent(() =>
  loadNovoPedido().then((module) => ({ default: module.HeldPopover })),
);

/** De quem sao os rascunhos: tenant + filial + usuario (estavel entre renders). */
export function useDraftOwner(
  user: { id: string; tenantId: string; branchId: string | null } | null | undefined,
): Owner | null {
  const key = user?.branchId ? [user.tenantId, user.branchId, user.id].join("|") : "";
  return useMemo(() => {
    if (!key) return null;
    const [tenantId, branchId, userId] = key.split("|");
    return { tenantId, branchId, userId };
  }, [key]);
}

let purgeInstalled = false;

/**
 * Quantos rascunhos em espera esta pessoa tem (e o que pode desfazer). Ao
 * montar, apaga rascunho de outra pessoa deste aparelho e passa a apagar
 * todos quando alguem sai da conta.
 */
export function useHeldDrafts(owner: Owner | null) {
  const ownerKey = owner ? `${owner.tenantId}\n${owner.branchId}\n${owner.userId}` : "";
  useEffect(() => {
    if (ownerKey) {
      const [tenantId, branchId, userId] = ownerKey.split("\n");
      purgeForeignHeld({ tenantId, branchId, userId });
    }
    if (purgeInstalled) return;
    purgeInstalled = true;
    onLogoutIntent((intent) => {
      if (intent) purgeAllHeld();
    });
  }, [ownerKey]);
  useSyncExternalStore(subscribeHeld, heldVersion, heldVersion);
  const discarded = pendingDiscard(owner);
  return {
    count: heldCount(owner),
    discarded,
    undo: () => {
      if (owner) void loadNovoPedido().then((module) => module.undoDiscard(owner));
    },
  };
}
