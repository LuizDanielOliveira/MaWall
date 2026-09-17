import { Check, CircleCheck, Clock3 } from "lucide-react";
import type { CSSProperties, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "../../ui/components";
import { BillCard } from "./BillCard";
import type { BillBand, BillQueueEntry } from "./bill-queue";
import type { BillingScope } from "./billing.types";

/*
 * A FILA EM TRES FIOS: AGORA, DEPOIS, FEITAS (17/09/2026).
 *
 * As quatro faixas de `bill-queue.ts` continuam sendo a regra (e o contrato
 * as trava); o que muda e a leitura. "Agora" e o que precisa de mao — dinheiro
 * esperando (`now`) e conta paga que so falta fechar (`closing`); "Depois" e
 * a mesa em consumo (`open`); "Feitas" e o que ja acabou (`done`). Cada fio e
 * um eyebrow e uma linha de 1 px, SEM contagem: a fila agrupa a PAGINA que o
 * servidor mandou, e um numero ao lado do fio seria lido como "e isso que
 * existe". O numero honesto esta no topo (`/bills/outstanding`) e no rodape
 * (`total` do servidor).
 *
 * O fio vazio nao some: vira um tracejado com uma frase curta, para o olho
 * saber que o lugar existe e esta limpo — MAS SO O FIO DO RECORTE. O
 * servidor recorta por estado (`statusesForScope`, bills.service.ts): "a
 * receber" nunca traz conta fechada, e o historico nunca traz conta viva.
 * Desenhar "Feitas" vazio na fila diria "a primeira conta recebida aparece
 * aqui" sobre um lugar que aquele recorte nunca preenche; por isso cada fio
 * declara o recorte em que existe, e um fio de outro recorte so aparece se
 * a pagina trouxer algo nele (nada e escondido, nada e prometido).
 */
const GROUPS = [
  { id: "now", scope: "live", bands: ["now", "closing"] },
  { id: "later", scope: "live", bands: ["open"] },
  { id: "done", scope: "closed", bands: ["done"] },
] as const satisfies ReadonlyArray<{
  id: string;
  scope: BillingScope;
  bands: readonly BillBand[];
}>;

type GroupId = (typeof GROUPS)[number]["id"];

const EMPTY_ICON: Record<GroupId, typeof Check> = {
  now: CircleCheck,
  later: Clock3,
  done: Check,
};

/*
 * Os tiquetes chegam em cascata, 60 ms entre vizinhos (o mockup pede mais
 * respiro que os 36 ms padrao da Fila), e a cascata e UMA pela fila inteira:
 * cada tiquete recebe o indice GLOBAL da pagina (`cascadeIndex`, com teto no
 * oitavo como `ros-cascade`), nao o indice dentro do seu fio — senao o
 * primeiro de "Depois" pousaria junto com o primeiro de "Agora". O primeiro
 * so pousa, nunca esmaece — e o maior elemento pintado da coluna e o LCP
 * nao pode esperar. A regra e `.bil-queue .bil-row` em billing-v2.css.
 */
const CASCADE = { "--ros-stagger": "60ms" } as CSSProperties;

/** Do oitavo em diante todos chegam juntos: lista longa nao vira desfile. */
const CASCADE_CAP = 7;

export function BillsList({
  queue,
  scope,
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
  /** O recorte da lista: decide quais fios existem, mesmo vazios. */
  scope: BillingScope;
  selectedBillId: string | null;
  loading: boolean;
  /**
   * O no que `BillingCenter` marca com `data-vt` durante a transicao de vista
   * (ver `withQueueTransition` la). So a lista real recebe a referencia: o
   * esqueleto nao tem tiquete para animar.
   */
  streamRef: RefObject<HTMLDivElement | null>;
  onSelect: (billId: string) => void;
}) {
  const { t } = useTranslation();

  if (loading) {
    /*
     * O ESQUELETO TEM A FORMA DO QUE VEM: um fio mudo e tiquetes da altura do
     * tiquete real (4,5 rem), chegando na mesma cascata.
     */
    return (
      <div className="bil-queue" role="status">
        <span className="ros-sr-only">{t("billing.list.loading")}</span>
        <section className="bil-band" aria-hidden="true">
          <div className="bil-band-head">
            <Skeleton width="4rem" height={10} radius={999} />
            <i />
          </div>
          <ul className="bil-rows ros-cascade" style={CASCADE}>
            {[0, 1, 2, 3].map((index) => (
              <li key={index}>
                <Skeleton height="4.5rem" radius={10} />
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  let cascadeIndex = 0;

  return (
    <div className="bil-queue" ref={streamRef} style={CASCADE}>
      {GROUPS.map((group) => {
        const entries = group.bands.flatMap((band) => queue[band]);
        if (group.scope !== scope && entries.length === 0) return null;
        const EmptyIcon = EMPTY_ICON[group.id];
        return (
          <section key={group.id} className="bil-band" data-band={group.id}>
            <h3 className="bil-band-head">
              <span>{t(`billing.book.groups.${group.id}`)}</span>
              <i aria-hidden="true" />
            </h3>
            {entries.length === 0 ? (
              <p className="bil-empty">
                <EmptyIcon size={16} aria-hidden="true" />
                {t(`billing.book.empty.${group.id}`)}
              </p>
            ) : (
              <ul className="bil-rows">
                {entries.map((entry) => (
                  <BillCard
                    key={entry.bill.id}
                    entry={entry}
                    selected={entry.bill.id === selectedBillId}
                    cascadeIndex={Math.min(cascadeIndex++, CASCADE_CAP)}
                    onSelect={() => onSelect(entry.bill.id)}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
