import { CheckCircle2, FilterX, ShieldAlert } from "lucide-react";
import type { ProductionKind } from "./production.types";

export function ProductionEmptyState({
  kind,
  filtered = false,
  forbidden = false,
}: {
  kind: ProductionKind;
  filtered?: boolean;
  forbidden?: boolean;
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
    <div className="production-empty-state">
      <CheckCircle2 size={30} />
      <strong>{kind === "kitchen" ? "Cozinha em dia" : "Bar em dia"}</strong>
      <span>
        Nenhum ticket ativo. Novos pedidos aparecerão aqui automaticamente.
      </span>
    </div>
  );
}
