import {
  AlertTriangle,
  Archive,
  CircleCheck,
  CircleDollarSign,
  Clock3,
} from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "../../ui/components";
import { BillCard } from "./BillCard";
import { BILL_BANDS, type BillBand, type BillQueueEntry } from "./bill-queue";

const BAND_ICON: Record<BillBand, typeof Clock3> = {
  now: AlertTriangle,
  closing: CircleCheck,
  open: Clock3,
  done: Archive,
};

/**
 * A FILA, POR FAIXA.
 *
 * A lista antiga vinha na ordem que o servidor mandasse e tratava toda conta
 * igual: a que o cliente esta esperando pagar ficava entre duas que acabaram
 * de abrir. As faixas colocam primeiro o que espera dinheiro, depois o que ja
 * recebeu e so falta fechar, e por ultimo o que ainda esta consumindo.
 *
 * NENHUMA FAIXA EXIBE TOTAL PROPRIO, de proposito: o agrupamento e da PAGINA
 * que o servidor mandou, e um numero ao lado do titulo da faixa seria lido
 * como "e isso que existe". O numero que vale esta no topo da tela, vindo de
 * `/bills/outstanding`, e no cabecalho da lista, vindo do `total` do servidor.
 * O cabecalho de Mesas tem contagem porque la o grupo E o conjunto inteiro;
 * aqui a faixa quente e tingida (`[data-band="now"]`) em vez de contada.
 */
export function BillsList({
  queue,
  selectedBillId,
  loading,
  streamRef,
  onSelect,
}: {
  /*
   * A fila ja classificada. Ela e montada UMA vez, no centro, e desce pronta:
   * montar aqui tambem faria a mesma conta duas vezes por quadro e, pior,
   * permitiria que a ordem exibida divergisse da ordem que o centro usa para
   * escolher a conta inicial.
   */
  queue: Record<BillBand, BillQueueEntry[]>;
  selectedBillId: string | null;
  loading: boolean;
  /**
   * O no que `BillingCenter` marca com `data-vt` durante a transicao de vista
   * (ver `withQueueTransition` la). So a lista real recebe a referencia: o
   * esqueleto e o vazio nao tem linha para animar.
   */
  streamRef: RefObject<HTMLDivElement | null>;
  onSelect: (billId: string) => void;
}) {
  const { t } = useTranslation();
  const bands = BILL_BANDS.filter((band) => queue[band].length > 0);

  if (loading) {
    /*
     * O ESQUELETO TEM A FORMA DO QUE VEM: um cabecalho de faixa mudo e linhas
     * da altura da linha real (3,5 rem, `.bil-row-btn`), chegando na mesma
     * cascata. Quatro barras de 64 px sem faixa faziam a lista "pular" de
     * forma quando os dados chegavam.
     */
    return (
      <div className="bil-stream" role="status">
        <span className="ros-sr-only">{t("billing.list.loading")}</span>
        <section className="bil-band" aria-hidden="true">
          <div className="bil-band-head">
            <Skeleton width="6.5rem" height={10} radius={999} />
            <i />
          </div>
          <ul className="bil-rows ros-cascade">
            {[0, 1, 2, 3].map((index) => (
              <li key={index}>
                <Skeleton height="3.5rem" radius={12} />
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  if (bands.length === 0) {
    return (
      <div className="bil-empty">
        <CircleDollarSign size={24} aria-hidden="true" />
        <strong>{t("billing.list.emptyTitle")}</strong>
        <span>{t("billing.list.emptyBody")}</span>
      </div>
    );
  }

  return (
    <div className="bil-stream" ref={streamRef}>
      {bands.map((band) => {
        const BandIcon = BAND_ICON[band];
        return (
          <section key={band} className="bil-band" data-band={band}>
            <h3 className="bil-band-head">
              <BandIcon size={15} aria-hidden="true" />
              <span>{t(`billing.queue.bands.${band}`)}</span>
              <i aria-hidden="true" />
            </h3>
            <ul className="bil-rows ros-cascade">
              {queue[band].map((entry) => (
                <BillCard
                  key={entry.bill.id}
                  entry={entry}
                  selected={entry.bill.id === selectedBillId}
                  onSelect={() => onSelect(entry.bill.id)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
