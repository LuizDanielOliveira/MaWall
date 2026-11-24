/**
 * A TELA AGORA, de cima para baixo, cabendo em 390 x 844 sem rolar no caso
 * comum: (1) faixa das lojas, (2) "Precisa de voce" (ate 3 linhas, cada uma
 * com a acao), (3) vendido hoje + comparacao + curva, (4) pedidos em
 * andamento e atrasados, (5) mais pedido hoje. Fora do expediente: "Ontem"
 * e "Abre as". O carimbo de frescor fecha a tela.
 *
 * Estados (regra pura em `lib/dono-agora-model.js`): com copia (carimbo, sem
 * esqueleto), sem copia (esqueleto so depois de 300 ms), erro, sem permissao
 * (o bloco some), sem conexao.
 *
 * Sem props e com `memo`: abrir folha nao renderiza esta tela de novo.
 */
import { memo } from "react";
import { agoraView } from "../../../lib/dono-agora-model";
import { serverNow } from "../../data/clock";
import { isOfflineError } from "../../data/http";
import { useHome } from "../../data/queries";
import { useApp } from "../../shell/context";
import { useNavigatorOnline, useTick } from "../../shell/hooks";
import { Button, EmptyState, ErrorLine, Skeleton } from "../../ui";
import { t } from "../texts";
import { HotRow, LiveRow, NeedBlock, OpensLine, SalesBlock, StampLine, YesterdayBlock } from "./blocks";
import { StoresStrip } from "./StoresStrip";
import "./agora.css";

function Loading() {
  return (
    <div className="dn-agora" aria-busy="true">
      <Skeleton height="3.5rem" />
      <Skeleton lines={2} height="3.5rem" />
      <Skeleton width="13rem" height="3rem" />
      <Skeleton height="3rem" />
    </div>
  );
}

export const Agora = memo(function Agora() {
  const app = useApp();
  const home = useHome();
  const deviceNow = useTick(30_000);
  const navigatorOnline = useNavigatorOnline();
  const online = navigatorOnline && !(home.isError && isOfflineError(home.error) && !home.data);
  const region = app.region;

  // Sem bootstrap (nem do aparelho): nao da para saber o que a conta ve.
  if (!app.can) {
    if (app.bootStatus === "pending") return <Loading />;
    if (app.bootDenied) {
      return (
        <div className="dn-agora dn-agora--state">
          <EmptyState icon="account" title={t("state.denied")} />
        </div>
      );
    }
    if (!navigatorOnline || app.bootOffline) {
      return (
        <div className="dn-agora dn-agora--state">
          <EmptyState
            icon="offline"
            title={t("state.offline")}
            action={
              <Button variant="soft" icon="retry" onPress={app.retryAll}>
                {t("act.retry")}
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <div className="dn-agora dn-agora--state">
        <ErrorLine message={t("state.error")} onRetry={app.retryAll} />
      </div>
    );
  }

  const nowMs = serverNow();
  const view = agoraView({
    home: {
      data: home.data ?? null,
      status: home.status,
      isFetching: home.isFetching,
      isError: home.isError,
      dataUpdatedAt: home.dataUpdatedAt,
    },
    can: app.can,
    online,
    deviceNowMs: deviceNow,
    serverNowMs: nowMs,
    region,
  });

  if (view.mode === "denied") {
    return (
      <div className="dn-agora dn-agora--state">
        <EmptyState icon="account" title={t("state.denied")} />
      </div>
    );
  }
  if (view.mode === "loading") return <Loading />;
  if (view.mode === "offline") {
    return (
      <div className="dn-agora dn-agora--state">
        <EmptyState
          icon="offline"
          title={t("state.offline")}
          action={
            <Button variant="soft" icon="retry" busy={home.isFetching} onPress={() => void home.refetch()}>
              {t("act.retry")}
            </Button>
          }
        />
      </div>
    );
  }
  if (view.mode === "error" || !home.data) {
    return (
      <div className="dn-agora dn-agora--state">
        <ErrorLine message={t("state.error")} busy={home.isFetching} onRetry={() => void home.refetch()} />
      </div>
    );
  }

  const data = home.data;
  const { blocks } = view;
  return (
    <div className="dn-agora">
      {blocks.stores ? (
        <StoresStrip
          stores={data.stores}
          open={data.open}
          nowMs={nowMs}
          region={region}
          canPause={app.can.storesPause}
          online={online}
        />
      ) : null}
      {blocks.need ? <NeedBlock need={data.need} /> : null}
      {blocks.sales ? <SalesBlock sales={data.sales} day={data.day} oldDay={view.oldDay} region={region} /> : null}
      {blocks.yesterday ? <YesterdayBlock data={data} /> : null}
      {blocks.opens ? <OpensLine open={data.open} nowMs={nowMs} region={region} /> : null}
      {blocks.live ? <LiveRow live={data.live} /> : null}
      {blocks.hot ? <HotRow hot={data.hot} /> : null}
      <StampLine stamp={view.stamp} retry={view.retry} busy={home.isFetching} onRetry={() => void home.refetch()} />
    </div>
  );
});
