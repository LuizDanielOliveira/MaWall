import "./novo-pedido.css";
import "./novo-pedido-casca.css";
import {
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ArrowRight,
  Bike,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  ShoppingBag,
  Store,
  Trash2,
  Undo2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { AjustesBoundary } from "./ui/AjustesBoundary";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { applyPressOrigin } from "../../ui/press-origin";
import { formatCurrency } from "../../ui/formatters";
import { useNovoPedido, type NovoPedidoProps } from "./hooks/use-novo-pedido";
import { useModalKeys, type KeyBridge } from "./hooks/use-modal-keys";
import { BUILD_FOCUS, NpContext, useNp } from "./np-context";
import { CHANNELS, type Draft, type Owner } from "./model/draft";
import { mesaStarted } from "./model/mesa";
import { releaseTableKeys } from "./api/novo-pedido-client";
import { discardDraft, heldVersion, pendingDiscard, readHeld, subscribeHeld, undoDiscard, type HeldDraft } from "./model/draft-store";
import {
  deliveryClientMissing,
  itemCount,
  totalOf,
  pickupWhoDone,
} from "./model/rules";
import { addressOf, clientDone, contextLine, streetLine } from "./model/entrega";
import { inBrand } from "./model/catalog-model";
import { Catalog } from "./ui/Catalog";
import { swallowed } from "./ui/nudge";
import { BrandButtons, BrandSwitchBar, CatalogSearch } from "./ui/CatalogBar";
import { CategoryRail } from "./ui/CategoryRail";
import { Conferir } from "./ui/Conferir";
import { Falta, PayStatus, Primary, Sacola, PickupStep } from "./ui/Sacola";
import { pointToMissing } from "./ui/sacola-parts";
import { Comanda } from "./ui/Comanda";
import { Folha } from "./ui/Folha";
import { PedidoCriado } from "./ui/PedidoCriado";
import { payText } from "./ui/pay-text";
import { Money, PopFrame } from "./ui/bits";
import { roveKeys } from "./ui/rove";
import { ensureManagerApprovalLocale } from "../../components/manager-approval/manager-approval-locale";

/*
 * O MODAL "NOVO PEDIDO" (W1/W2 do plano). Chunk sob demanda, aberto pela porta
 * (`novo-pedido-door.ts`) em Pedidos e na Tela de Tudo.
 *
 * - Moldura propria com as pecas do `Modal` da casa (portal da secao,
 *   `useDialogLifecycle`, origem do toque): o interruptor de canal fica no
 *   cabecalho sem poluir o nome acessivel do dialogo.
 * - Um tamanho so que acompanha a tela; a sacola fica fixa a direita (>= 464 px
 *   a partir de 1024). Tablet em pe e celular: passos Cardapio · Sacola com a
 *   barra do total embaixo. Nada rola por dentro: tudo pagina (fora a lista
 *   branca da Comanda viva, `test-support/novo-pedido-rolagem.mjs`).
 * - De 1280 px para cima (Comanda viva, 13/11/2026): tres trilhos, categorias
 *   | cardapio | comanda; no cabecalho as marcas em botoes, a busca e a
 *   pilula da loja online.
 * - Fechar (X, Esc, veu) poe em espera; nada se perde.
 *
 * Comentario sem acento (catraca de i18n).
 */

export type { NovoPedidoOutcome, NovoPedidoProps } from "./hooks/use-novo-pedido";

/**
 * O passo 1 da entrega (cliente, endereco, mapa) chega so quando o canal
 * Entrega abre: o balcao e a retirada nunca baixam o mapa nem a busca.
 */
const ClienteEntrega = retryableLazyComponent(() => import("./entrega/ClienteEntrega"));

/**
 * A montagem chega sob demanda: a folha da Comanda viva (13/11/2026) de 1280 px
 * para cima, o Builder paginado abaixo (modo largo, retrato e celular). O modal
 * pede o da vez assim que abre (o primeiro toque num produto nao espera a rede).
 */
const loadMontagem = () => import("./ui/Montagem").then((module) => ({ default: module.Montagem }));
const Montagem = retryableLazyComponent(loadMontagem);
const loadBuilder = () => import("./ui/Builder").then((module) => ({ default: module.Builder }));
const Builder = retryableLazyComponent(loadBuilder);

/** O passo 1 da mesa (a grade e a conta da escolhida): so com o canal Mesa. */
const MesaPanel = retryableLazyComponent(() => import("./mesa/MesaPanel"));

/**
 * Os Ajustes (desconto, taxa, servico, acrescimo): so quando o operador abre,
 * com o texto da caixa do gerente (compartilhada com a Conta).
 */
const Ajustes = retryableLazyComponent(() =>
  Promise.all([import("./ui/Ajustes"), ensureManagerApprovalLocale()]).then(([module]) => module),
);

const CHANNEL_ICON = { balcao: Store, retirada: ShoppingBag, entrega: Bike, mesa: UtensilsCrossed } as const;
const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

export default function NovoPedidoModal(props: NovoPedidoProps) {
  // "Pedido criado" -> "Novo pedido" (decisao 6): a sessao nasce de novo (o
  // hook, o rascunho, as chaves e a tela zerados) no mesmo canal; o host nao
  // fecha nem reabre nada.
  const [round, setRound] = useState(0);
  return (
    <NovoPedidoSession
      key={round}
      {...props}
      resumeKey={round ? null : props.resumeKey}
      again={round > 0}
      onAgain={() => setRound((value) => value + 1)}
    />
  );
}

function NovoPedidoSession({ again, onAgain, ...props }: NovoPedidoProps & { again: boolean; onAgain: () => void }) {
  const portalTarget = useSectionPortalTarget();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const keys = useRef<KeyBridge>({});
  const np = useNovoPedido(props, dialogRef, keys);
  const titleId = useId();
  const descriptionId = useId();

  // Esc em camadas: menu -> editor -> -/+ -> montagem -> sacola (passos) ->
  // Conferir -> por ultimo poe em espera. O X e o veu poem em espera direto.
  const escapeLayer = () => {
    const { ui, setUi, act, draft, mode } = np;
    const active = document.activeElement;
    // "Pedido criado": o Esc fecha (o host ja pousou o pedido).
    if (ui.done) {
      act.close();
      return;
    }
    if (ui.pop) {
      act.closePop();
      return;
    }
    if (ui.noteOpen && active?.closest(".np-note")) {
      setUi({ noteOpen: false });
      act.focus("#np-note-btn");
      return;
    }
    if (draft.payment.editing && draft.payment.method && active?.closest(".np-pay")) {
      if (draft.payment.method === "dinheiro" && draft.payment.cashCents == null) {
        np.dispatch({ type: "payment", patch: { method: null } });
      } else {
        np.dispatch({ type: "payment", patch: { editing: false } });
      }
      act.focus("#np-pay-first");
      return;
    }
    if (ui.qtyKey) {
      setUi({ qtyKey: null });
      return;
    }
    // Celular/tablet em pe com a montagem guardada atras da aba Sacola (L2-4):
    // o Esc volta a ela, nunca cancela o que o operador nem esta vendo.
    if (ui.view === "build" && mode !== "wide" && ui.tab === "cart") {
      setUi({ tab: "menu" });
      return;
    }
    if (ui.view === "build") {
      act.cancelBuild();
      return;
    }
    if (ui.view === "ajustes") {
      act.closeAdjust();
      return;
    }
    // O Conferir fecha primeiro e o operador volta a aba de onde veio (L2-7).
    if (ui.view === "conferir") {
      setUi({ view: "menu" });
      act.focus(mode !== "wide" && ui.tab === "cart" ? "#np-cartmenu" : [".np-more", "#np-search"]);
      return;
    }
    // Comanda viva: a folha "Cliente e endereco" (ou "Qual mesa?") fecha e volta
    // aos itens, sem perder o que foi digitado. A mesa com a conta travada nao
    // anda (M3): ali o Esc segue para o fim (poe em espera), como hoje.
    if (np.desenhoNovo && ui.tab === "client" && (draft.channel === "entrega" || (draft.channel === "mesa" && !mesaStep(np).blocked))) {
      act.toItems();
      return;
    }
    if (mode !== "wide" && ui.tab === "cart") {
      setUi({ tab: "menu" });
      return;
    }
    act.close();
  };
  useDialogLifecycle(dialogRef, escapeLayer);
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);
  // A montagem da vez ja vem a caminho enquanto o operador olha o cardapio.
  useEffect(() => {
    void (np.desenhoNovo ? loadMontagem() : loadBuilder()).catch(() => undefined);
  }, [np.desenhoNovo]);

  useModalKeys({
    dialogRef,
    bridge: keys,
    building: np.ui.view === "build",
    view: np.ui.view,
    onSearch: () => {
      const { ui, setUi, act } = np;
      if (ui.view === "build" && ui.build) {
        act.focus(["#np-flv-q", ".np-build [data-first]"], true);
        return;
      }
      setUi({ view: "menu", tab: "menu", build: null });
      act.focus("#np-search", true);
    },
    onChannel: (channel) => np.act.setChannel(channel),
    // Ctrl+Enter logo depois do Ctrl+Enter que fechou a montagem (R5): a mesma
    // janela do botao principal; o envio nao vem junto.
    onSubmit: (stamp) => {
      // Engolido: o mesmo sinal da montagem no botao principal (B4).
      if (np.act.justLeftBuild(stamp)) {
        swallowed(document.querySelector(".np-modal .np-primary"));
        return;
      }
      // Comanda viva: o Ctrl+Enter com algo faltando faz o mesmo que o toque
      // no botao (balanca e acende o campo).
      const need = np.desenhoNovo ? document.querySelector(".np-modal .np-primary[data-need]") : null;
      np.act.submit();
      if (need) pointToMissing(need);
    },
    addGuard: () => np.act.addGuard(),
    // Comanda viva: F2 abre o "para quem" da Entrega e da Mesa (o passo 1); nos
    // outros canais (e abaixo de 1280 px) a tecla segue livre para o navegador.
    onClient:
      np.desenhoNovo && !np.ui.done && (np.draft.channel === "entrega" || np.draft.channel === "mesa")
        ? () => np.act.goClient()
        : undefined,
  });

  if (!portalTarget) return null;
  const { mode, ui, draft, t } = np;
  const onMesa = draft.channel === "mesa";
  // Retirada tem passo 1 so no modo largo abaixo de 1280 px ("Para quem"); na
  // Comanda viva o nome e o telefone moram no cartao da comanda.
  const onPickup = draft.channel === "retirada" && mode === "wide" && !np.desenhoNovo;
  // A comanda da direita: a Comanda viva de 1280 px para cima, a Sacola abaixo.
  const cart = np.desenhoNovo ? <Comanda /> : <Sacola />;
  const onClient = (draft.channel === "entrega" || onMesa || onPickup) && ui.tab === "client";
  const adjustPanel = (
    <Suspense
      fallback={
        <div className="np-empty" role="status">
          <Loader2 size={18} className="ndl-spin" aria-hidden="true" />
          <span>{t("novoPedido.adjust.loading")}</span>
        </div>
      }
    >
      <AjustesBoundary t={t} onBack={np.act.closeAdjust}>
        <Ajustes />
      </AjustesBoundary>
    </Suspense>
  );
  const step1 = (
    <Suspense
      fallback={
        <div className="np-empty" role="status">
          <Loader2 size={18} className="ndl-spin" aria-hidden="true" />
          <span>{onMesa ? t("novoPedido.mesa.loading") : t("novoPedido.entrega.loading")}</span>
        </div>
      }
    >
      {onMesa ? <MesaPanel /> : onPickup ? <PickupStep /> : <ClienteEntrega />}
    </Suspense>
  );
  let body;
  // Comanda viva (>= 1280 px): a montagem e uma folha que cobre o trilho e o
  // cardapio; a comanda fica a vista ao lado (sem gaveta).
  const folha = np.desenhoNovo && ui.view === "build" && Boolean(ui.build);
  const building = (
    <div className="np-empty" role="status">
      <Loader2 size={18} className="ndl-spin" aria-hidden="true" />
      <span>{t("novoPedido.quadro.opening")}</span>
    </div>
  );
  // A montagem e preguicosa (Montagem e Builder): o pedaco que nao chega (rede
  // caida, aba velha depois de uma publicacao) mostra a barreira local com
  // "Tentar de novo" e "Voltar ao cardapio"; o modal segue vivo.
  const buildBarrier = (child: ReactNode) => (
    <AjustesBoundary
      t={t}
      onBack={np.act.cancelBuild}
      onRetry={() => np.act.focus(BUILD_FOCUS)}
      idPrefix="npb-fail"
      // "Voltar" (nunca "Voltar ao cardapio": a montagem aberta pelo Conferir volta ao Conferir).
      texts={{ failed: "novoPedido.quadro.loadError", back: "novoPedido.conferir.back", retry: "novoPedido.quadro.retry" }}
    >
      <Suspense fallback={building}>{child}</Suspense>
    </AjustesBoundary>
  );
  if (ui.done) {
    // "Pedido criado" (decisao 6): cobre o corpo e espera o operador. Em
    // qualquer largura: a janela reduzida abaixo de 1280 px com a tela aberta
    // segue nela (o N e o Esc valem), nunca volta ao botao do envio.
    body = (
      <div className="np-body np-body-full">
        <PedidoCriado onAgain={onAgain} />
      </div>
    );
  } else if (folha) {
    body = (
      <div className="np-body npc" data-folha="">
        <section className="np-col npm-col" key={`b${ui.build?.productId}${ui.build?.editKey ?? ""}`}>
          {buildBarrier(<Montagem />)}
        </section>
        <aside className="np-col np-cart npk" aria-label={t("novoPedido.cart.region")}>
          {cart}
        </aside>
      </div>
    );
  } else if (np.desenhoNovo && ui.view === "ajustes") {
    // Comanda viva: os Ajustes sao uma folha sobre o trilho e o cardapio, com
    // a comanda a vista ao lado (o pedaco dos Ajustes segue sob demanda).
    body = (
      <div className="np-body npc" data-folha="">
        <section className="np-col npf-col" key="aj">
          {adjustPanel}
        </section>
        <aside className="np-col np-cart npk" aria-label={t("novoPedido.cart.region")}>
          {cart}
        </aside>
      </div>
    );
  } else if (np.desenhoNovo && onClient) {
    // Comanda viva: o passo 1 da Entrega e da Mesa e uma folha sobre o trilho e
    // o cardapio (Esc ou "Itens primeiro" fecham), com a comanda a vista.
    body = (
      <div className="np-body npc" data-folha="">
        <section className="np-col npf-col np-work" key={`client-${draft.channel}`} aria-label={t("novoPedido.title")}>
          <ClientSheet>{step1}</ClientSheet>
        </section>
        <aside className="np-col np-cart npk" aria-label={t("novoPedido.cart.region")}>
          {cart}
        </aside>
      </div>
    );
  } else if (mode === "wide" && ui.view === "conferir" && draft.lines.length) {
    body = (
      <div className="np-body np-body-full">
        <Conferir />
      </div>
    );
  } else if (mode === "wide") {
    // Comanda viva: o trilho de categorias e a 1a coluna do corpo enquanto o
    // cardapio esta a vista (no passo 1 da Entrega e da Mesa, nos Ajustes, nao).
    const rail = np.desenhoNovo && !onClient && !(ui.view === "build" && ui.build) && ui.view !== "ajustes";
    body = (
      <div className={np.desenhoNovo ? "np-body npc" : "np-body"} data-rail={rail ? "" : undefined}>
        {rail ? <CategoryRail /> : null}
        <section className="np-col np-work" aria-label={t("novoPedido.title")}>
          <Progress />
          {/* Comanda viva: a troca de marca que tira itens confirma aqui, no topo do cardapio. */}
          {np.desenhoNovo ? <BrandSwitchBar /> : null}
          <div
            className="np-workin"
            key={onClient ? `client-${draft.channel}` : ui.view === "build" ? `b${ui.build?.productId}${ui.build?.editKey ?? ""}` : ui.view === "ajustes" ? "aj" : "m"}
          >
            {onClient ? (
              step1
            ) : ui.view === "build" && ui.build ? (
              buildBarrier(<Builder />)
            ) : ui.view === "ajustes" ? (
              adjustPanel
            ) : (
              <Catalog />
            )}
          </div>
        </section>
        <aside className={np.desenhoNovo ? "np-col np-cart npk" : "np-col np-cart"} aria-label={t("novoPedido.cart.region")}>
          {cart}
        </aside>
      </div>
    );
  } else {
    body = (
      <>
        <div className="np-body">
          <section className="np-main" aria-label={t("novoPedido.title")}>
            {ui.view === "build" && ui.build && mode === "phone" ? null : <StepTabs />}
            <div
              className="np-xfade"
              key={`${ui.tab}|${ui.view}`}
              id="np-tabpanel"
              role="tabpanel"
              aria-labelledby={`np-tab-${ui.tab}`}
            >
              {onClient ? (
                step1
              ) : ui.tab === "cart" && ui.view !== "conferir" ? (
                <div className="np-cart np-cart-tab">
                  <Sacola noFoot />
                </div>
              ) : ui.view === "build" && ui.build ? (
                buildBarrier(<Builder />)
              ) : ui.view === "ajustes" ? (
                adjustPanel
              ) : ui.view === "conferir" && draft.lines.length ? (
                <Conferir />
              ) : (
                <Catalog />
              )}
            </div>
          </section>
        </div>
        {ui.view === "build" && mode === "phone" ? null : <Bar />}
      </>
    );
  }

  return createPortal(
    <div
      className="ds-modal-backdrop np-scrim"
      data-again={again ? "" : undefined}
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) np.act.close();
      }}
    >
      <NpContext.Provider value={np}>
        <div
          ref={dialogRef}
          className="ds-modal np-modal"
          data-mode={mode}
          data-channel={draft.channel}
          data-view={ui.view}
          data-novo={np.desenhoNovo ? "" : undefined}
          data-done={ui.done ? "" : undefined}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          tabIndex={-1}
          onKeyDown={
            ui.done
              ? (event) => {
                  // "Pedido criado": N (ou Enter fora de um botao) = novo pedido.
                  // Nunca com o foco num campo de texto (a letra e do campo).
                  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
                  const target = event.target as HTMLElement;
                  if (target.closest("input, textarea, select, [contenteditable='true']")) return;
                  const onButton = target.closest("button");
                  if (event.key === "n" || event.key === "N" || (event.key === "Enter" && !onButton)) {
                    event.preventDefault();
                    event.stopPropagation();
                    onAgain();
                  }
                }
              : undefined
          }
        >
          <Head titleId={titleId} descriptionId={descriptionId} />
          {body}
          {/* C7: o motivo do gesto engolido pelas travas, so para o leitor de tela (ver ui/nudge). */}
          <p className="np-sr" id="np-guard-live" aria-live="polite" data-msg={t("novoPedido.quadro.swallowed")} />
        </div>
      </NpContext.Provider>
    </div>,
    portalTarget,
  );
}

function Head({ titleId, descriptionId }: { titleId: string; descriptionId: string }) {
  const np = useNp();
  const { t, mode } = np;
  const held =
    np.heldCount > 0 ? (
      <button
        type="button"
        className="np-espera"
        id="np-espera"
        aria-haspopup="menu"
        aria-expanded={np.ui.pop?.id === "held"}
        onClick={(event) => np.act.openPop({ id: "held" }, event.currentTarget)}
      >
        <Clock size={16} aria-hidden="true" />
        {t("novoPedido.held.button", { count: np.heldCount })}
      </button>
    ) : null;
  // Mesa lancando: o X (e o Esc e o veu) espera os passos terminarem aqui.
  const launching = np.draft.channel === "mesa" && np.draft.submit.state === "sending";
  const close = (
    <button
      type="button"
      className="np-x"
      id="np-close"
      aria-label={launching ? t("novoPedido.mesa.closeWait") : t("novoPedido.close")}
      title={launching ? t("novoPedido.mesa.closeWait") : t("novoPedido.close")}
      aria-disabled={launching ? "true" : undefined}
      onClick={np.act.close}
    >
      <X size={20} aria-hidden="true" />
    </button>
  );
  const title = (
    <h2 className="np-title" id={titleId}>
      {t("novoPedido.title")}
    </h2>
  );
  const description = (
    <p id={descriptionId} className="np-sr">
      {t("novoPedido.description")}
    </p>
  );
  const brand = np.brands.length >= 2 ? <BrandChip /> : null;
  // Quadro do cardapio (11/11/2026): no cardapio da tela larga a
  // barra de cima leva a busca (`CatalogSearch`).
  const catalogBar = np.desenhoNovo && np.ui.view === "menu" && np.ui.tab !== "client";
  // Comanda viva (>= 1280 px): a loja online fechada vira a pilula do cabecalho.
  const storePill = np.desenhoNovo && mode === "wide";
  let head;
  if (np.ui.done) {
    // "Pedido criado": so o titulo e o X. Sem "Em espera" (retomar daqui
    // guardaria o pedido ja criado), sem busca, canal ou marcas (o N da
    // tela nao pode cair num campo) e em qualquer largura.
    head = (
      <header className={np.desenhoNovo ? "np-head npc-head" : "np-head"}>
        {title}
        <span className="np-sp" />
        {close}
      </header>
    );
  } else if (mode === "wide" && np.desenhoNovo) {
    // Comanda viva (13/11/2026): titulo, canal, marcas em botoes, a busca no
    // espaco que sobra, a pilula da loja, "Em espera" e o X.
    head = (
      <header className="np-head npc-head">
        {title}
        <ChannelSwitch />
        {np.brands.length >= 2 ? <BrandButtons /> : null}
        {catalogBar ? <CatalogSearch /> : <span className="np-sp" />}
        {np.storeBanner ? <StorePill text={np.storeBanner} /> : null}
        {held}
        {close}
      </header>
    );
  } else if (mode === "wide") {
    head = (
      <header className="np-head">
        {title}
        <ChannelSwitch />
        {brand}
        <span className="np-sp" />
        {held}
        {close}
      </header>
    );
  } else if (mode === "portrait") {
    head = (
      <header className="np-head">
        <div className="np-head-row">
          {title}
          <span className="np-sp" />
          {held}
          {close}
        </div>
        <div className="np-head-row">
          <ChannelSwitch />
          <span className="np-sp" />
          {brand}
        </div>
      </header>
    );
  } else {
    head = (
      <header className="np-head">
        <div className="np-head-row">
          {title}
          <span className="np-sp" />
          {brand}
          {held}
          {close}
        </div>
        <div className="np-head-row">
          <ChannelSwitch />
        </div>
      </header>
    );
  }
  return (
    <div className="np-top">
      {head}
      {description}
      {(np.storeBanner && !storePill) || np.ui.holdFailed || np.ui.notice || np.intakeState === "error" ? (
        <div className="np-banners">
          {np.intakeState === "error" ? (
            <p className="np-banner" data-tone="warn" role="status" id="np-intake-down">
              <AlertTriangle size={16} aria-hidden="true" />
              <span className="np-banner-tx">{t("novoPedido.banner.intakeDown")}</span>
              <button type="button" className="np-link" id="np-intake-retry" onClick={np.retryIntake}>
                {t("novoPedido.banner.retry")}
              </button>
            </p>
          ) : null}
          {np.ui.holdFailed ? (
            <p className="np-banner" data-tone="warn" role="alert" id="np-holdfail">
              <AlertTriangle size={16} aria-hidden="true" />
              {t("novoPedido.held.noSpace")}
            </p>
          ) : null}
          {np.ui.notice ? (
            <p className="np-banner" data-tone="warn" role="status" id="np-notice">
              <AlertTriangle size={16} aria-hidden="true" />
              {t(`novoPedido.notice.${np.ui.notice}`)}
            </p>
          ) : null}
          {np.storeBanner && !storePill ? (
            <p className="np-banner" data-tone="warn">
              <AlertTriangle size={16} aria-hidden="true" />
              {np.storeBanner}
            </p>
          ) : null}
        </div>
      ) : null}
      {np.ui.pop?.id === "held" ? <HeldMenu /> : null}
    </div>
  );
}

/**
 * A loja online fechada ou pausada (Comanda viva, >= 1280 px): uma pilula no
 * cabecalho em vez da faixa. O texto inteiro fica no titulo e no leitor de
 * tela; a etiqueta curta some em tela estreita (so o icone).
 */
function StorePill({ text }: { text: string }) {
  const { t } = useNp();
  const closed = text === t("novoPedido.banner.closed");
  return (
    <p className="npc-store" id="np-store" title={text}>
      <AlertTriangle size={16} aria-hidden="true" />
      <span className="npc-store-tx" aria-hidden="true">
        {closed ? t("novoPedido.banner.pillClosed") : t("novoPedido.banner.pillPaused")}
      </span>
      <span className="np-sr">{text}</span>
    </p>
  );
}

function ChannelSwitch() {
  const np = useNp();
  const { t, draft, channels } = np;
  const ref = useRef<HTMLDivElement | null>(null);
  const indicator = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const on = element?.querySelector<HTMLElement>("[aria-checked='true']");
    const mark = indicator.current;
    if (!on || !mark) return;
    mark.style.width = `${on.offsetWidth}px`;
    mark.style.transform = `translateX(${on.offsetLeft}px)`;
    if (!mark.hasAttribute("data-ready")) requestAnimationFrame(() => mark.setAttribute("data-ready", ""));
  });
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = channels.indexOf(draft.channel);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = channels[(index + step + channels.length) % channels.length];
    np.act.setChannel(next);
    np.act.focus(".np-seg [aria-checked='true']");
  };
  // A mesa ja aberta (ou a conta reaberta) por este rascunho prende o canal.
  const locked =
    draft.created !== null || draft.submit.state === "sending" || draft.submit.state === "unknown" || draft.submit.state === "elsewhere" || np.mesa.started;
  return (
    <div className="np-seg" role="radiogroup" aria-label={t("novoPedido.channel.group")} ref={ref} onKeyDown={onKey}>
      <span className="np-seg-ind" ref={indicator} aria-hidden="true" />
      {channels.map((channel) => {
        const Icon = CHANNEL_ICON[channel];
        const n = CHANNELS.indexOf(channel) + 1;
        const on = draft.channel === channel;
        return (
          <button
            type="button"
            key={channel}
            role="radio"
            aria-checked={on}
            aria-disabled={locked && !on ? "true" : undefined}
            tabIndex={on ? 0 : -1}
            aria-keyshortcuts={`Alt+${n}`}
            onClick={() => np.act.setChannel(channel)}
          >
            <Icon size={18} aria-hidden="true" />
            {t(`novoPedido.channel.${channel}`)}
            <span className="np-kbd np-ov" aria-hidden="true">
              {IS_MAC ? t("novoPedido.channel.keyOpt", { n }) : t("novoPedido.channel.keyAlt", { n })}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function BrandChip() {
  const np = useNp();
  const { t, draft } = np;
  if (draft.channel === "mesa") {
    return <span className="np-brand np-static">{t("novoPedido.brand.mesa")}</span>;
  }
  const name = draft.brandId ? np.brandName(draft.brandId) : "";
  const color = Math.max(0, np.brands.findIndex((brand) => brand.id === draft.brandId)) % 6 + 1;
  return (
    <>
      <button
        type="button"
        className="np-brand"
        id="np-brand"
        aria-haspopup="menu"
        aria-expanded={np.ui.pop?.id === "brand"}
        title={draft.brandAuto ? t("novoPedido.brand.auto") : t("novoPedido.brand.menu")}
        onClick={(event) => np.act.openPop({ id: "brand" }, event.currentTarget)}
        key={`b${draft.brandId ?? ""}`}
      >
        <span className="np-mk" style={draft.brandId ? { ["--mk" as string]: `var(--ros-cat-${color})` } : undefined} aria-hidden="true" />
        <span className="np-nm">{name || t("novoPedido.brand.pick")}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {np.ui.pop?.id === "brand" ? <BrandMenu /> : null}
    </>
  );
}

function BrandMenu() {
  const np = useNp();
  const { t, draft, ui } = np;
  const pop = ui.pop?.id === "brand" ? ui.pop : null;
  const confirm = pop && "confirm" in pop ? pop.confirm : undefined;
  const outOf = (brandId: string) =>
    draft.lines.filter((line) => {
      const product = np.productById.get(line.productId);
      return product ? !inBrand(product, brandId) : false;
    }).length;
  if (confirm) {
    const leave = outOf(confirm);
    const keep = draft.lines.length - leave;
    return (
      <PopFrame label={t("novoPedido.brand.menu")} focusKey={`c${confirm}`}>
        <div className="np-pop-confirm">
          <p>{t("novoPedido.brand.confirm", { name: np.brandName(confirm) })}</p>
          <p className="np-pop-hint">
            {[keep ? t("novoPedido.brand.keep", { count: keep }) : "", leave ? t("novoPedido.brand.leave", { count: leave }) : ""]
              .filter(Boolean)
              .join(" ")}
          </p>
          <div className="np-acts">
            <button type="button" className="np-btn" data-v="primary" onClick={() => np.act.setBrand(confirm, true)}>
              {keep ? t("novoPedido.brand.switchKeep", { count: keep }) : t("novoPedido.brand.switch")}
            </button>
            <button type="button" className="np-btn" data-v="ghost" data-autofocus="" onClick={np.act.closePop}>
              {t("novoPedido.brand.cancel")}
            </button>
          </div>
        </div>
      </PopFrame>
    );
  }
  return (
    <PopFrame label={t("novoPedido.brand.menu")} focusKey="list">
      <p className="np-pop-hint">{t("novoPedido.brand.hint")}</p>
      {np.brands.map((brand, index) => (
        <button
          type="button"
          key={brand.id}
          className="np-pop-item"
          role="menuitemradio"
          aria-checked={draft.brandId === brand.id}
          data-autofocus={draft.brandId === brand.id || (!draft.brandId && index === 0) ? "" : undefined}
          onClick={() => {
            if (draft.brandId && draft.brandId !== brand.id && outOf(brand.id)) {
              np.setUi({ pop: { id: "brand", confirm: brand.id } });
            } else {
              np.act.setBrand(brand.id);
            }
          }}
        >
          <span className="np-mk" style={{ ["--mk" as string]: `var(--ros-cat-${(index % 6) + 1})` }} aria-hidden="true" />
          <span className="np-tx">
            <b>{brand.name}</b>
            <small>{t("novoPedido.brand.products", { count: brand.count })}</small>
          </span>
          {draft.brandId === brand.id ? <Check size={18} aria-hidden="true" /> : null}
        </button>
      ))}
      {!draft.lines.length ? (
        <button
          type="button"
          className="np-pop-item"
          role="menuitemradio"
          aria-checked={!draft.brandId}
          onClick={() => np.act.setBrand(null)}
        >
          <span className="np-mk" aria-hidden="true" />
          <span className="np-tx">
            <b>{t("novoPedido.brand.byFirst")}</b>
            <small>{t("novoPedido.brand.byFirstHint")}</small>
          </span>
        </button>
      ) : null}
    </PopFrame>
  );
}

/** "Em espera (N)" dentro do modal: troca o pedido aberto por um guardado. */
function HeldMenu() {
  const np = useNp();
  const owner = np.draft.owner;
  const version = useSyncExternalStore(subscribeHeld, heldVersion, heldVersion);
  const list = useMemo(() => {
    void version;
    return readHeld(owner);
  }, [owner, version]);
  return (
    <PopFrame label={np.t("novoPedido.held.button", { count: list.length })} focusKey="held" className="np-pop-held">
      <HeldList owner={owner} drafts={list} onResume={np.act.resumeHeld} />
    </PopFrame>
  );
}

/**
 * O nome do rascunho na lista "Em espera": o rascunho de mesa nunca tem nome
 * de cliente; o que o distingue e a mesa ("Mesa 03", como no prototipo).
 */
function heldTitle(draft: Draft, t: (key: string, values?: Record<string, unknown>) => string) {
  if (draft.channel === "mesa" && draft.table) return t("novoPedido.mesa.code", { code: draft.table.code });
  return draft.customer.name.trim() || t("novoPedido.held.noName");
}

function HeldList({
  owner,
  drafts,
  onResume,
}: {
  owner: Owner;
  drafts: HeldDraft[];
  onResume: (key: string) => void;
}) {
  const { t } = useTranslation();
  const discarded = pendingDiscard(owner);
  // Espera cheia (10, e o descarte com Desfazer): linhas compactas e sem a
  // dica, para a lista inteira caber abaixo do botao a 768 px de altura (24).
  const full = drafts.length >= 9;
  return (
    <div className="np-held" data-full={full ? "" : undefined}>
      {full ? null : <p className="np-pop-hint">{t("novoPedido.held.hint")}</p>}
      {discarded ? (
        <div className="np-pop-line np-removed">
          <span>
            {t(discarded.full ? "novoPedido.held.full" : "novoPedido.held.discarded", {
              name: heldTitle(discarded, t),
            })}
          </span>
          <button type="button" className="np-link" onClick={() => undoDiscard(owner)}>
            <Undo2 size={16} aria-hidden="true" />
            {t("novoPedido.held.undo")}
          </button>
          <i className="np-fuse" aria-hidden="true" />
        </div>
      ) : null}
      {drafts.length ? null : <p className="np-pop-hint">{t("novoPedido.held.none")}</p>}
      {drafts.map((draft, index) => {
        const name = heldTitle(draft, t);
        const minutes = Math.max(1, Math.round((Date.now() - draft.born) / 60_000));
        const count = itemCount(draft.lines);
        const channel = t(`novoPedido.channel.${draft.channel}`);
        // Aberto em outra aba: nao se retoma nem se apaga daqui. Pedido criado
        // que falta receber: retomar vai direto ao recebimento; nao se apaga.
        // Mesa com passo no servidor (mesa aberta, conta reaberta, itens no
        // rascunho da sessao): apagar daqui deixaria o servidor pela metade; o
        // descarte (com o aviso do que fica la) e de dentro do pedido.
        const there = Boolean(draft.elsewhere);
        const half = draft.channel === "mesa" && mesaStarted(draft.table);
        const keep = there || draft.submit.state === "unknown" || Boolean(draft.created) || half;
        const tag = there
          ? t("novoPedido.held.elsewhere")
          : draft.created
            ? draft.submit.state === "payunknown"
              ? t("novoPedido.held.payCheck")
              : t("novoPedido.held.due", { total: formatCurrency(draft.created.totalCents) })
            : draft.submit.state === "unknown"
              ? t("novoPedido.held.frozen")
              : half
                ? t("novoPedido.mesa.heldHalf")
                : "";
        return (
          <div className="np-pop-line" key={draft.key} data-elsewhere={there ? "" : undefined}>
            <span className="np-tx">
              <b className="np-nm1">{name}</b>
              <small>
                {count
                  ? t("novoPedido.held.line", { channel, count, total: formatCurrency(totalOf(draft)), minutes })
                  : t("novoPedido.held.empty", { channel, minutes })}
                {tag ? ` · ${tag}` : ""}
              </small>
            </span>
            <button
              type="button"
              className="np-btn"
              data-v="tonal"
              data-autofocus={index === 0 && !there ? "" : undefined}
              disabled={there}
              onClick={() => onResume(draft.key)}
            >
              {t("novoPedido.held.resume")}
            </button>
            <button
              type="button"
              className="np-icon-btn"
              aria-label={t("novoPedido.held.discard", { name })}
              disabled={keep}
              onClick={() => {
                discardDraft(owner, draft);
                // As chaves de um passo de mesa recusado (nada no servidor)
                // saem do aparelho; o "Desfazer" as traz no progresso.
                void releaseTableKeys(draft.table?.progress.keys);
              }}
            >
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * O passo 1 da mesa: pronto, o que falta e se a conta trava a ida aos itens.
 * O que falta e o mesmo "Falta" do pedido (a regra poe os bloqueios da mesa
 * antes de "um produto"), entao largo e retrato dizem a mesma frase.
 */
function mesaStep(np: ReturnType<typeof useNp>) {
  const mesa = np.draft.table;
  const blocked = Boolean(mesa && np.mesa.locked && !mesa.reopen && !mesa.progress.resumed);
  const missing = np.missing;
  const lack = !mesa
    ? { code: "table" as const, name: "", count: 0 }
    : missing?.client
      ? { code: missing.code, name: missing.name ?? "", count: missing.count ?? 0 }
      : np.mesa.foreignCount
        ? { code: "foreignDraft" as const, name: "", count: np.mesa.foreignUnits ?? np.mesa.foreignCount }
        : null;
  return { done: Boolean(mesa) && !lack, lack, blocked };
}

/**
 * A linha de etapas da entrega (largo, abaixo de 1280 px): "1 Cliente e
 * endereco - 2 Itens". No passo 2 vira o atalho de volta, com o que falta; o
 * resumo do cliente mora so na sacola (M2). Cada forma tem chave propria (A2:
 * a ordem dos filhos nunca se mistura). Na Comanda viva ela nao existe: o
 * passo 1 e a folha (`ClientSheet`) e, fechada, o resumo da comanda (F2).
 */
function Progress() {
  const np = useNp();
  const { t, ui, draft, mode } = np;
  if (mode !== "wide" || draft.channel === "balcao" || np.desenhoNovo) return null;
  if (ui.tab !== "client" && ui.view === "build") return null;
  const onClient = ui.tab === "client";
  const mesa = draft.channel === "mesa";
  const pickup = draft.channel === "retirada";
  const step = mesa ? mesaStep(np) : null;
  const done = step ? step.done : pickup ? pickupWhoDone(draft) : clientDone(draft);
  const lack = step ? step.lack : pickup ? (done ? null : { code: "nameOrPhone" as const, name: "", count: 0 }) : deliveryClientMissing(draft);
  const label = mesa ? t("novoPedido.mesa.step1") : pickup ? t("novoPedido.who.forWhomPickup") : t("novoPedido.entrega.step1");
  const first = onClient ? (
    <span className="np-prog-step" aria-current="step" key="s1">
      <i>1</i>
      {label}
    </span>
  ) : (
    <button
      type="button"
      className="np-prog-step np-prog-back"
      id="np-step1"
      key="s1b"
      data-tone={done ? "ok" : "warn"}
      onClick={np.act.goClient}
    >
      <i>{done ? <Check size={14} aria-hidden="true" /> : "1"}</i>
      {label}
      {done || !lack ? null : (
        <span className="np-miss">
          {t("novoPedido.entrega.stepMiss", { what: t(`novoPedido.missing.${lack.code}`, { name: lack.name ?? "", count: lack.count ?? 0 }) })}
        </span>
      )}
      <span className="np-lnk">
        {/* A mesa que ja recebeu parte do pedido nao troca mais: so se ve (47). */}
        {done ? (mesa && np.mesa.started ? t("novoPedido.mesa.seeTable") : t("novoPedido.entrega.change")) : t("novoPedido.entrega.complete")}
      </span>
    </button>
  );
  // Mesa com a conta travada: "Ir para os itens" fica, mas nao anda (M3).
  const blocked = Boolean(step?.blocked);
  const act = onClient ? (
    done || (mesa && draft.table) ? (
      <button
        type="button"
        className="np-btn"
        data-v="primary"
        id="np-go-menu"
        key="go"
        aria-disabled={blocked ? "true" : undefined}
        aria-describedby={blocked ? (np.mesa.charge ? "np-charge" : "np-bill-lock") : undefined}
        title={
          blocked
            ? np.mesa.charge
              ? t("novoPedido.mesa.chargeLive")
              : np.mesa.canReopen
                ? t("novoPedido.mesa.reopenFirst")
                : t("novoPedido.mesa.reopenAsk")
            : undefined
        }
        onClick={() => !blocked && np.act.toItems()}
      >
        {t("novoPedido.entrega.toItems")}
        <ArrowRight size={18} aria-hidden="true" />
      </button>
    ) : (
      <button type="button" className="np-link" id="np-skip" key="skip" onClick={np.act.toItems}>
        {t("novoPedido.entrega.itemsFirst")}
      </button>
    )
  ) : null;
  return (
    <nav className={`np-prog${onClient ? "" : " np-is-sum"}`} key={`prog-${onClient ? "client" : "items"}`} aria-label={t("novoPedido.steps.tabs")}>
      {first}
      <span className="np-prog-sep" aria-hidden="true" />
      <span className="np-prog-step" aria-current={onClient ? undefined : "step"} key="s2">
        <i>2</i>
        {t("novoPedido.entrega.step2")}
      </span>
      <span className="np-sp" />
      {act}
    </nav>
  );
}

/**
 * A FOLHA do passo 1 na Comanda viva (>= 1280 px, prototipo aprovado): "Cliente
 * e endereco" (Entrega) ou "Qual mesa?" (Mesa) sobre o trilho e o cardapio, com
 * a comanda a vista. No cabecalho, "Itens primeiro" e o Esc (fecham a folha;
 * nada se perde); no rodape, o que falta (o mesmo "Falta" do pedido) ou o que
 * ficou escolhido, e a acao que leva aos itens. A barra de passos nao existe.
 */
function ClientSheet({ children }: { children: ReactNode }) {
  const np = useNp();
  const { t, draft } = np;
  const skip = (
    <button type="button" className="np-btn" data-v="ghost" id="np-skip" onClick={np.act.toItems}>
      {t("novoPedido.sheet.itemsFirst")}
    </button>
  );
  const lackText = (lack: { code: string; name?: string; count?: number }) =>
    t("novoPedido.missing.label", { what: t(`novoPedido.missing.${lack.code}`, { name: lack.name ?? "", count: lack.count ?? 0 }) });
  if (draft.channel === "mesa") {
    const step = mesaStep(np);
    const blocked = step.blocked;
    const tables = np.mesa.tables;
    const count =
      np.mesa.tablesState === "ready" && tables.length ? (
        <span className="npf-tag">
          {t("novoPedido.sheet.tablesCount", { count: tables.length, free: tables.filter((table) => table.tone === "free").length })}
        </span>
      ) : null;
    // A conta pedida com a intencao de reabrir: o mesmo botao diz que reabre.
    const intent = Boolean(draft.table?.reopen && !draft.table.progress.resumed);
    const go = draft.table ? (
      <button
        type="button"
        className="np-btn npf-go"
        data-v="primary"
        id="np-go-menu"
        aria-disabled={blocked ? "true" : undefined}
        aria-describedby={blocked ? (np.mesa.charge ? "np-charge" : "np-bill-lock") : "np-usehere-hint"}
        title={
          blocked
            ? np.mesa.charge
              ? t("novoPedido.mesa.chargeLive")
              : np.mesa.canReopen
                ? t("novoPedido.mesa.reopenFirst")
                : t("novoPedido.mesa.reopenAsk")
            : undefined
        }
        onClick={() => !blocked && np.act.toItems()}
      >
        {intent ? t("novoPedido.mesa.reopenHere") : t("novoPedido.mesa.useHere")}
        <ArrowRight size={18} aria-hidden="true" />
      </button>
    ) : null;
    return (
      <Folha
        className="npf-wide"
        title={t("novoPedido.sheet.table")}
        aside={count}
        actions={skip}
        summary={
          <>
            {step.lack ? <em>{lackText(step.lack)}</em> : null}
            {/* "Lancar nesta mesa" so escolhe: os itens entram ao lancar. */}
            <span className="np-sr" id="np-usehere-hint">
              {t("novoPedido.mesa.useHereHint")}
            </span>
          </>
        }
        foot={go}
      >
        {children}
      </Folha>
    );
  }
  const lack = deliveryClientMissing(draft);
  const address = addressOf(draft);
  const name = draft.customer.name.trim();
  const where = address.place ? [streetLine(address), contextLine(address.place)].filter(Boolean).join(" \u2014 ") : "";
  return (
    <Folha
      className="npf-wide"
      title={t("novoPedido.sheet.client")}
      actions={skip}
      summary={
        lack ? (
          <em id="np-sheet-miss">{lackText(lack)}</em>
        ) : (
          <span>
            <b>{name}</b>
            {where ? ` · ${where}` : ""}
          </span>
        )
      }
      foot={
        // Faltando algo, o botao leva ao campo (o Enter do passo); pronto, aos itens.
        <button
          type="button"
          className="np-btn npf-go"
          data-v="primary"
          id={lack ? "np-sheet-next" : "np-go-menu"}
          data-need={lack ? "" : undefined}
          aria-describedby={lack ? "np-sheet-miss" : undefined}
          onClick={lack ? np.act.advanceClient : np.act.toItems}
        >
          {t("novoPedido.sheet.ready")}
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      }
    >
      {children}
    </Folha>
  );
}

/** Celular e tablet em pe: Cardapio · Sacola. */
function StepTabs() {
  const np = useNp();
  const { t, ui, setUi, draft } = np;
  const count = itemCount(draft.lines);
  const stepDone = draft.channel === "mesa" ? mesaStep(np).done : clientDone(draft);
  const tabs: Array<["client" | "menu" | "cart", string]> = [
    ...(draft.channel === "entrega" ? [["client", t("novoPedido.steps.client")] as ["client", string]] : []),
    ...(draft.channel === "mesa" ? [["client", t("novoPedido.mesa.step1")] as ["client", string]] : []),
    ["menu", t("novoPedido.steps.menu")],
    ["cart", count ? t("novoPedido.steps.cartCount", { count }) : t("novoPedido.steps.cart")],
  ];
  return (
    // As setas andam entre as abas (66); Enter ou Espaco abre o passo.
    <div className="np-tabs" role="tablist" aria-label={t("novoPedido.steps.tabs")} onKeyDown={(event) => roveKeys(event, 1)}>
      {tabs.map(([id, label], index) => (
        <button
          type="button"
          key={id}
          role="tab"
          id={`np-tab-${id}`}
          aria-controls="np-tabpanel"
          data-rv=""
          tabIndex={ui.tab === id ? 0 : -1}
          aria-selected={ui.tab === id && ui.view !== "conferir"}
          data-done={id === "client" && stepDone ? "" : undefined}
          onClick={() => {
            // So o Conferir volta ao cardapio; a montagem fica guardada atras da aba (L2-4).
            setUi((u) => ({ tab: id, ...(u.view === "conferir" ? { view: "menu" as const } : {}) }));
            if (id === "menu") np.act.focus(ui.view === "build" ? [".np-build [data-first]", "#np-build-back"] : "#np-search");
            if (id === "client") np.act.focus(draft.channel === "mesa" ? [".np-table[aria-checked='true']", "#np-table-first"] : "#np-phone");
          }}
        >
          <span className="np-no">{id === "client" && stepDone ? <Check size={14} aria-hidden="true" /> : index + 1}</span>
          {label}
        </button>
      ))}
    </div>
  );
}

/** A barra de baixo (celular e tablet em pe): proximo passo, total e o botao. */
function Bar() {
  const np = useNp();
  const { t, ui, setUi, draft } = np;
  const onCart = ui.tab === "cart";
  const count = itemCount(draft.lines);
  const next = onCart
    ? { tab: "menu" as const, text: t("novoPedido.steps.backMenu"), back: true }
    : ui.tab === "client"
      ? { tab: "menu" as const, text: t("novoPedido.steps.nextMenu"), back: false }
      : { tab: "cart" as const, text: t("novoPedido.steps.nextCart"), back: false };
  // Como no prototipo: o total e o numero da barra; a forma escolhida (com o
  // "recebe R$ 100") e a linha de baixo. O troco grande mora na sacola.
  const sub = draft.payment.method && (draft.channel !== "balcao" || draft.payment.mode === "agora")
    ? payText(np).main
    : count
      ? t("novoPedido.cart.count", { count })
      : t("novoPedido.steps.emptyCart");
  // Mesa no passo 1: "Proximo: cardapio" segue a regra do "Ir para os itens"
  // do largo: sem mesa ou com a conta travada, nao anda. Sem mesa, o porque
  // fica no lugar do "Falta"; com a conta travada, o "Falta" do pedido ja diz
  // a mesma frase do largo (reabrir, ou trocar de mesa sem a permissao).
  const step = draft.channel === "mesa" && ui.tab === "client" ? mesaStep(np) : null;
  const block = step && !draft.table ? t("novoPedido.mesa.pickFirst") : null;
  const navOff = Boolean(block || step?.blocked);
  const nav = (
    <button
      type="button"
      className="np-btn np-next"
      id="np-next"
      data-v="ghost"
      aria-disabled={navOff ? "true" : undefined}
      aria-describedby={navOff ? "np-falta" : undefined}
      title={block ?? undefined}
      onClick={() => {
        if (navOff) return;
        // So o Conferir volta ao cardapio; a montagem fica guardada atras da
        // aba Sacola e volta inteira (L2-4: as escolhas nunca se perdem).
        setUi((u) => ({ tab: next.tab, ...(u.view === "conferir" ? { view: "menu" as const } : {}) }));
        if (next.tab === "menu") np.act.focus(ui.view === "build" ? [".np-build [data-first]", "#np-build-back"] : "#np-search");
      }}
    >
      {next.back ? <ChevronLeft size={18} aria-hidden="true" /> : null}
      {next.text}
      {next.back ? null : <ChevronRight size={18} aria-hidden="true" />}
      {next.back || next.tab !== "cart" ? null : <span className="np-n">{count}</span>}
    </button>
  );
  return (
    <footer className="np-bar" data-oncart={onCart ? "" : undefined}>
      <PayStatus />
      {draft.submit.state === "payfail" || draft.submit.state === "payunknown" ? null : (
        <>
          {block ? (
            <p className="np-falta" id="np-falta" data-block="" role="status">
              <AlertTriangle size={16} aria-hidden="true" />
              <span className="np-one">{block}</span>
            </p>
          ) : (
            <Falta />
          )}
          {nav}
          {/* No passo Sacola o total ja esta nos totais e no botao: aqui so a volta. */}
          {onCart ? (
            <span className="np-bt" aria-hidden="true" />
          ) : (
            <div className="np-bt">
              <b>
                <Money text={np.money(np.total)} />
              </b>
              <small>{sub}</small>
            </div>
          )}
          <Primary />
        </>
      )}
    </footer>
  );
}

/* --------------------------- popover do host ----------------------------- */

/**
 * "Retomar (N)" nos hosts (Pedidos, Tela de Tudo): a lista dos rascunhos em
 * espera, ancorada no botao. Chega no mesmo chunk do modal.
 */
export function HeldPopover({
  owner,
  anchor,
  onResume,
  onClose,
}: {
  owner: Owner;
  anchor: HTMLElement | null;
  onResume: (key: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const version = useSyncExternalStore(subscribeHeld, heldVersion, heldVersion);
  const drafts = useMemo(() => {
    void version;
    return readHeld(owner);
  }, [owner, version]);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const { t } = useTranslation();
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const width = element.offsetWidth;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    const next = { left, top: r.bottom + 6 };
    if (!place || place.left !== next.left || place.top !== next.top) setPlace(next);
  }, [anchor, place, drafts]);
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-autofocus], button")?.focus({ preventScroll: true });
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || anchor?.contains(target)) return;
      onClose();
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchor?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor, onClose]);
  const portalTarget = typeof document !== "undefined" ? document.body : null;
  if (!portalTarget) return null;
  return createPortal(
    <div
      ref={ref}
      className="np-pop np-pop-held np-host-pop"
      role="menu"
      aria-label={t("novoPedido.held.button", { count: drafts.length })}
      data-ui-version="2"
      data-ui-scope="portal"
      style={place ? { left: place.left, top: place.top } : { left: -9999, top: -9999 }}
    >
      <HeldList owner={owner} drafts={drafts} onResume={onResume} />
    </div>,
    portalTarget,
  );
}

