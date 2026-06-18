import {
  BellRing,
  BellOff,
  CheckCircle2,
  FilterX,
  ShieldAlert,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { ProductionKind } from "./production.types";

export function ProductionEmptyState({
  kind,
  filtered = false,
  forbidden = false,
  realtimeActive = false,
  soundOn = false,
}: {
  kind: ProductionKind;
  filtered?: boolean;
  forbidden?: boolean;
  realtimeActive?: boolean;
  soundOn?: boolean;
}) {
  if (forbidden) {
    return (
      <div className="production-empty-state">
        <ShieldAlert size={30} />
        <strong>Acesso restrito</strong>
        <span>Seu perfil não pode visualizar esta fila de produção.</span>
      </div>
    );
  }

  if (filtered) {
    return (
      <div className="production-empty-state">
        <FilterX size={30} />
        <strong>Nenhum ticket neste filtro</strong>
        <span>Ajuste o status ou a estação para ver outros preparos.</span>
      </div>
    );
  }

  return (
    <div className="production-empty-state is-premium">
      <div className="production-empty-mark">
        <CheckCircle2 size={34} />
      </div>
      <strong>{kind === "kitchen" ? "Cozinha em dia" : "Bar em dia"}</strong>
      <span>
        Fila limpa. Novos pedidos entram aqui automaticamente e já começam o
        preparo.
      </span>
      <div className="production-empty-status">
        <span className={realtimeActive ? "is-on" : "is-off"}>
          {realtimeActive ? <Wifi size={13} /> : <WifiOff size={13} />}
          {realtimeActive ? "Tempo real ativo" : "Sem tempo real"}
        </span>
        <span className={soundOn ? "is-on" : "is-off"}>
          {soundOn ? <BellRing size={13} /> : <BellOff size={13} />}
          {soundOn ? "Som ligado" : "Som desligado"}
        </span>
      </div>
    </div>
  );
}
