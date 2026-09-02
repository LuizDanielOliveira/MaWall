import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { KitchenTicket } from "../lib/api";
import { trapTabKey } from "../lib/focus-trap";
import type { KdsKind } from "./kds-model";
import { KdsBoard, type KdsBoardPermissions } from "./KdsBoard";
import type { RemoteDataState } from "../lib/remote-data-state";

/**
 * Seção KDS do dashboard (modo integrado) + takeover do modo cozinha.
 * Cozinha e Bar são GÊMEAS: este componente serve as duas filas via `kind`.
 *
 * "Abrir modo cozinha" NÃO é só requestFullscreen na mesma interface: o board
 * troca para o layout kiosk (barra própria, tipografia maior, sem chrome do
 * sistema) num overlay que cobre o app — e aí sim pede tela cheia, dentro do
 * mesmo gesto do usuário. Monitores dedicados usam a rota /kds
 * (/kds?queue=bar para a fila do bar).
 */
export function KdsSection({
  kind,
  token,
  tickets,
  dataUpdatedAt,
  remoteState,
  permissions,
  onRefresh,
  focusedTicketId,
}: {
  kind: KdsKind;
  token: string | null;
  tickets: KitchenTicket[];
  dataUpdatedAt: number;
  remoteState: RemoteDataState;
  permissions: KdsBoardPermissions;
  onRefresh: () => Promise<void> | void;
  focusedTicketId?: string | null;
}) {
  const { t } = useTranslation();
  const [kioskOpen, setKioskOpen] = useState(false);
  const [demo, setDemo] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("demo") === "1",
  );
  const pendingCount = useRef(0);
  const enteredFullscreen = useRef(false);

  const demoToggleVisible = useMemo(
    () =>
      import.meta.env.DEV ||
      new URLSearchParams(window.location.search).has("demo"),
    [],
  );

  const enterKiosk = useCallback(() => {
    setKioskOpen(true);
    // Mesmo gesto do clique: o navegador aceita o pedido de tela cheia.
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) {
      root
        .requestFullscreen()
        .then(() => {
          enteredFullscreen.current = true;
        })
        .catch(() => {
          enteredFullscreen.current = false;
        });
    }
  }, []);

  const exitKiosk = useCallback(() => {
    if (
      pendingCount.current > 0 &&
      !window.confirm(t("kds.kiosk.exitConfirm"))
    ) {
      return;
    }
    setKioskOpen(false);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    enteredFullscreen.current = false;
  }, [t]);

  // Saida protegida no modo INTEGRADO tambem: espelha KdsKioskPage. Um F5 ou
  // fechar de aba dentro da janela de desfazer perdia a conclusao em silencio
  // (o pendente agora e persistido pelo board, mas o aviso ainda evita o
  // recarregamento por acidente com um toque aceito na tela).
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (pendingCount.current > 0) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Esc do navegador sai da tela cheia → fecha o takeover junto.
  useEffect(() => {
    if (!kioskOpen) return;
    function onFullscreenChange() {
      if (!document.fullscreenElement && enteredFullscreen.current) {
        enteredFullscreen.current = false;
        setKioskOpen(false);
      }
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [kioskOpen]);

  const openKioskWindow = useCallback(() => {
    const params = new URLSearchParams();
    if (kind === "bar") params.set("queue", "bar");
    if (demo) params.set("demo", "1");
    const query = params.toString();
    window.open(query ? `/kds?${query}` : "/kds", "_blank", "noopener");
  }, [kind, demo]);

  const handlePendingCount = useCallback((count: number) => {
    pendingCount.current = count;
  }, []);

  const board = (mode: "integrated" | "kiosk") => (
    <KdsBoard
      token={token}
      kind={kind}
      tickets={tickets}
      dataUpdatedAt={dataUpdatedAt}
      remoteState={remoteState}
      permissions={permissions}
      mode={mode}
      demo={demo}
      onDemoChange={setDemo}
      demoToggleVisible={mode === "integrated" && demoToggleVisible}
      onRefresh={onRefresh}
      onEnterKiosk={enterKiosk}
      onOpenKioskWindow={openKioskWindow}
      onExitKiosk={exitKiosk}
      focusedTicketId={focusedTicketId}
      onPendingCountChange={handlePendingCount}
    />
  );

  // Um board por vez: dois montados duplicariam sons, atalhos e queries.
  return (
    <div className="page-stack kds-page-stack">
      {!kioskOpen && board("integrated")}
      {/*
        O takeover vai para o BODY por portal, e isto nao e preferencia de
        organizacao — e a correcao de um bug real.

        `.kds-kiosk-takeover` e `position: fixed; inset: 0`, o que deveria cobrir
        a tela inteira. So que o container de troca de secao (`.app-section-swap`)
        anima `transform: translateY()` com `fill-mode: both`, e o transform
        final PERMANECE aplicado. Elemento com transform diferente de `none` vira
        bloco de contencao para descendentes `fixed` — entao o "tela cheia" do
        modo cozinha passava a ser relativo a coluna de conteudo, e a barra
        lateral continuava aparecendo ao lado, como se o kiosk fosse um painel.

        Sair para o body devolve a viewport como referencia sem custar a animacao
        de troca de secao, que continua valendo para o resto do app.
      */}
      {kioskOpen &&
        createPortal(
          <div
            className="kds-kiosk-takeover"
            role="dialog"
            aria-modal="true"
            aria-label={t("kds.kiosk.brand")}
            tabIndex={-1}
            onKeyDown={trapTabKey}
          >
            {board("kiosk")}
          </div>,
          document.body,
        )}
    </div>
  );
}
