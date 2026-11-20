/**
 * O SINO do topo: quantos avisos estao abertos, e a porta para a lista.
 *
 *   <AlertsBell onOpen={openAlertList} />
 *
 * PONTO DE ENCAIXE DA ONDA F2 (Avisos): hoje o toque so leva a rota para
 * `?aviso=todos` (`openAlertList` do contexto) e nada abre. A F2 monta a folha
 * de avisos lendo `route.alertId` do contexto (`"todos"` = a lista; um id = o
 * aviso) e fecha com `closeDetail()`. Este botao nao precisa mudar.
 *
 * So existe para quem tem `alert.view` (a rota do numero exige a mesma). O
 * numero vem de `GET /operational-alerts/summary` (abertos + "estou cuidando")
 * e se renova pelo tempo real (`operational-alerts-summary`).
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ownerApi, ownerKeys } from "./owner-api";
import { OwnerIcon } from "./ui/Icon";
import { useOwner } from "./use-owner";

export function AlertsBell({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const { access, count: formatCount } = useOwner();
  const query = useQuery({
    queryKey: ownerKeys.alertsSummary(),
    queryFn: ({ signal }) => ownerApi.alertsSummary({ signal }),
    enabled: access.can.alerts,
    staleTime: 30_000,
  });
  const open = query.data?.totalOpen ?? 0;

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
