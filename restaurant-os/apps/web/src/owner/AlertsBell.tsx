/**
 * O SINO do topo: quantos avisos estao abertos, e a porta para a lista.
 *
 *   <AlertsBell onOpen={openAlertList} />
 *
 * O NUMERO E O DO FILTRO "ABERTOS" DA FOLHA, pela mesma conta e da MESMA
 * leitura (onda F2): `GET /operational-alerts` sem `status` (abertos +
 * assumidos), recortado pela lente de marca (`countOpenAlerts`). Antes vinha
 * de `summary.totalOpen`, que nao conhece a lente: com uma marca escolhida o
 * sino dizia 3 e a folha mostrava 2. A chave mora no prefixo que o tempo real
 * renova (`operational-alerts`).
 *
 * So existe para quem tem `alert.view` (a rota exige a mesma).
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { countOpenAlerts } from "../lib/owner-alerts-model";
import { alertsApi, alertsKeys } from "./sheets/alerts/alerts-api";
import { OwnerIcon } from "./ui/Icon";
import { useOwner } from "./use-owner";

export function AlertsBell({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const { access, lens, count: formatCount } = useOwner();
  const query = useQuery({
    queryKey: alertsKeys.active(),
    queryFn: ({ signal }) => alertsApi.active({ signal }),
    enabled: access.can.alerts,
    staleTime: 15_000,
  });
  const open = query.data ? countOpenAlerts(query.data, lens.brandId) : 0;

  // O sino balanca quando o numero SOBE (aviso novo), nunca ao abrir o app.
  const last = useRef<number | null>(null);
  const [ring, setRing] = useState(0);
  useEffect(() => {
    if (query.data === undefined) return;
    if (last.current !== null && open > last.current) setRing((value) => value + 1);
    last.current = open;
  }, [open, query.data]);

  if (!access.can.alerts) return null;

  const label =
    open === 0
      ? t("owner.bell.none")
      : open === 1
        ? t("owner.bell.one")
        : t("owner.bell.many", { count: open });

  return (
    <button
      type="button"
      className="ow-round ow-bell"
      aria-label={label}
      onClick={onOpen}
    >
      {/* Trocar a chave reinicia o balanco sem remontar o botao (o foco fica). */}
      <span key={ring} className={ring > 0 ? "ow-bell__icon ow-bell__icon--ringing" : "ow-bell__icon"}>
        <OwnerIcon name="bell" />
      </span>
      <span className="ow-badge" data-n={open} aria-hidden="true">
        {open > 99 ? "99+" : formatCount(open)}
      </span>
    </button>
  );
}
