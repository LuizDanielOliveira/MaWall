import { Check, Clock3, Flame } from "lucide-react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useKdsNow } from "./kds-clock";
import {
  ticketFuseLeft,
  ticketRingPercent,
  ticketTimerTone,
  type KdsTicketVM,
} from "./kds-model";

/**
 * As duas pecas do Foco que dizem estado sem mover o cartao de lugar.
 *
 * O ANEL substitui a coluna: novo e um fio, comecar o preparo enche um terco,
 * cada item feito enche o resto, pronto e o anel inteiro. O PAVIO queima ate o
 * prazo do cardapio e fica vermelho quando passa. Os dois assinam o relogio de
 * 1 s do KDS por conta propria, entao o cartao nao re-renderiza a cada tick.
 */

export type KdsRingSize = "sm" | "md" | "lg";

export function KdsStatusRing({
  vm,
  size = "md",
}: {
  vm: KdsTicketVM;
  size?: KdsRingSize;
}) {
  const { t } = useTranslation();
  const now = useKdsNow();
  const percent = ticketRingPercent(vm);
  const tone = ticketTimerTone(vm, now);
  const Icon =
    vm.status === "READY"
      ? Check
      : vm.status === "IN_PREPARATION"
        ? Flame
        : Clock3;
  return (
    <span
      className={`kds-ring size-${size} tone-${tone}`}
      role="img"
      aria-label={t("kds.focus.ringAria", { percent })}
      style={{ "--kds-ring-p": percent } as CSSProperties}
    >
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false">
        <circle className="kds-ring-track" cx="18" cy="18" r="15.5" />
        <circle
          className="kds-ring-fill"
          cx="18"
          cy="18"
          r="15.5"
          pathLength={100}
        />
      </svg>
      <Icon aria-hidden="true" />
    </span>
  );
}

export function KdsFuse({ vm }: { vm: KdsTicketVM }) {
  const { t } = useTranslation();
  const now = useKdsNow();
  const left = ticketFuseLeft(vm, now);
  const late =
    (vm.status === "OPEN" || vm.status === "IN_PREPARATION") &&
    now >= vm.deadlineMs;
  return (
    <div
      className={`kds-fuse${late ? " is-late" : ""}`}
      role="progressbar"
      aria-label={t("kds.focus.fuseAria")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(left * 100)}
    >
      <i
        style={{ "--kds-fuse-left": left.toFixed(3) } as CSSProperties}
        aria-hidden="true"
      />
    </div>
  );
}
