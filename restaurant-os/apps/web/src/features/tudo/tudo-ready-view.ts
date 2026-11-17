import { useEffect, useRef, useState } from "react";
import type { ReadyConfirmVia } from "../../lib/api";
import { isOwnDeliveryFlow, type TudoCard, type TudoPartner, type TudoReadyMode } from "./tudo-model";
import { ensureTudoReadyLocale, tudoReadyLocaleLoaded } from "./tudo-ready-locale";
import type { TudoReady } from "./use-tudo-ready";

/*
 * O PRONTO PELO TEMPO NA TELA DE TUDO: OS TIPOS, AS FRASES E OS GANCHOS DE
 * DESENHO (15/11/2026). Mora fora de `TudoReady.tsx` de proposito: o arquivo
 * de componentes so exporta componentes (`react-refresh/only-export-components`,
 * erro no portao de lint do painel). Nada aqui grava nem chama a rede.
 */

/** O que o desenho le do gancho do gesto (`useTudoReady`). */
export type ReadyView = Pick<
  TudoReady,
  "waits" | "flash" | "unsnoozeOffers" | "snoozing" | "batch" | "progress" | "positionArmed"
>;

/** O pronto pelo tempo que a tela passa ao cartao, a folha e a barra do polegar. */
export type CardReady = {
  view: ReadyView;
  mode: TudoReadyMode;
  /** Sem rede antes do toque, o Confirmar fica apagado e diz "Sem internet". */
  online: boolean;
  /** Os nomes dos motoboys livres na loja agora ("Despachar · Zeca livre"). */
  freeCouriers: readonly string[];
  /** O nome do motoboy ja escolhido ("Sai com Zeca"). */
  courierName: (courierId: string) => string | null;
};

/** Os gestos do pronto: a tela liga cada um ao `useTudoReady`. */
export type ReadyHandlers = {
  confirm: (card: TudoCard, via: ReadyConfirmVia) => void;
  undo: (card: TudoCard) => void;
  snooze: (card: TudoCard, via: ReadyConfirmVia) => void;
  unsnooze: (card: TudoCard) => void;
  /** "Marcar tudo pronto": o pedido ainda no fogo, pela folha, com a mesma espera. */
  markAll: (card: TudoCard) => void;
};

/** O estado do botao Confirmar. */
export type ConfirmState = "idle" | "wait" | "done" | "off";

/** A folha em sequencia do grupo ("Deve estar pronto · 1 de 3"). */
export type ReadySheetSeq = {
  /** 0 = o primeiro. */
  index: number;
  total: number;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
};

/** A linha do proximo passo: texto inteiro, ou o nome separado do resto (so o nome corta). */
export type ReadyLine = {
  text: string;
  name?: { pre: string; name: string; post: string };
  tone?: "warn";
};

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** Marca de posicao do nome dentro do texto ja traduzido ("Despachar · {{name}} livre"). */
const NAME_MARK = "\u2063";

/** O parceiro do cartao, pela origem: a chave dos textos por parceiro. */
export function partnerOfCard(card: Pick<TudoCard, "source">): TudoPartner | null {
  if (card.source === "ifood") return "IFOOD";
  if (card.source === "ninetynine") return "NINETYNINE_FOOD";
  return null;
}

/** O componente ja tinha sido desenhado antes deste quadro? (So o ao vivo anima.) */
export function useSeenBefore(): boolean {
  const seen = useRef(false);
  useEffect(() => {
    seen.current = true;
  }, []);
  return seen.current;
}

/**
 * A parte preguicosa `tudoReady` ja chegou? Pede no primeiro uso e nunca
 * mostra chave crua: ate chegar (ou se falhar), quem desenha usa o texto da
 * secao ou nao desenha a linha.
 */
export function useReadyTexts(enabled: boolean): boolean {
  const [loaded, setLoaded] = useState(tudoReadyLocaleLoaded);
  useEffect(() => {
    if (!enabled || loaded) return undefined;
    let alive = true;
    ensureTudoReadyLocale().then(
      () => {
        if (alive) setLoaded(true);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [enabled, loaded]);
  return loaded;
}

/**
 * O estado do cartao para o desenho (`data-phase`): o "deve estar pronto"
 * com tela na cozinha (K2) fica com a faixa azul; o passou do prazo com tela
 * (K3) fica ambar como o E6. Fora do relogio, nada.
 */
export function readyPhaseOf(card: TudoCard, mode: TudoReadyMode): string | undefined {
  if (!card.clock || card.cancelledByPartner || card.cancelRequested || card.due === "off") return undefined;
  if (mode === "kitchen" && card.due === "due" && !card.inGroup) return "k2";
  if (mode === "kitchen" && card.due === "overdue") return "k3";
  return card.due;
}

/** Separa o nome do resto do texto ja traduzido. */
function withName(t: Translate, key: string, name: string): ReadyLine {
  const marked = t(key, { name: NAME_MARK });
  const at = marked.indexOf(NAME_MARK);
  const text = t(key, { name });
  if (at < 0) return { text };
  return {
    text,
    name: { pre: marked.slice(0, at), name, post: marked.slice(at + NAME_MARK.length) },
  };
}

/** O motoboy ja escolhido para a entrega da loja, ou `null`. */
function assignedName(card: TudoCard, ready: Pick<CardReady, "courierName"> | null): string | null {
  if (!card.courierId || !isOwnDeliveryFlow(card.flow) || !ready) return null;
  return ready.courierName(card.courierId);
}

/** "Antes" do toque (espec. secao 5): o que acontece depois de confirmar. */
export function readyBeforeLine(
  card: TudoCard,
  ready: Pick<CardReady, "courierName" | "freeCouriers"> | null,
  t: Translate,
): ReadyLine {
  const courier = assignedName(card, ready);
  if (courier) return withName(t, "tudo.ready.line.assigned", courier);
  if (isOwnDeliveryFlow(card.flow)) {
    if (!card.deliveryId) return { text: t("tudo.ready.line.noRun"), tone: "warn" };
    const free = ready?.freeCouriers ?? [];
    if (free.length === 1) return withName(t, "tudo.ready.line.dispatchFree", free[0]);
    if (free.length > 1) return { text: t("tudo.ready.line.dispatchFreeMany", { count: free.length }) };
    return { text: t("tudo.ready.line.dispatchNoneFree"), tone: "warn" };
  }
  if (card.flow === "table") return { text: t("tudo.card.salon") };
  return { text: t(`tudo.ready.before.${card.flow}`) };
}

/** "Na espera": a mesma linha, com o efeito no futuro. */
export function readyWaitText(card: TudoCard, ready: Pick<CardReady, "courierName"> | null, t: Translate): string {
  const courier = assignedName(card, ready);
  if (courier) return t("tudo.ready.wait.assigned", { name: courier });
  if (card.flow === "table") return t("tudo.ready.btn.confirming");
  return t(`tudo.ready.wait.${card.flow}`);
}
