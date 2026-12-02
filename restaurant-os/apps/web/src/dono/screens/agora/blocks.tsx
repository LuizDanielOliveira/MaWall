/**
 * Os blocos da tela Agora. Cada um recebe so a fatia do dado que usa (o
 * compartilhamento estrutural do React Query mantem a mesma referencia
 * quando nada mudou) e tem `memo`: a atualizacao de 20 s so redesenha o
 * bloco que mudou.
 */
import { memo } from "react";
import {
  compareLine,
  hotLine,
  liveLines,
  needRows,
  opensLine,
  salesTitle,
  yesterdayLines,
} from "../../../lib/dono-agora-model";
import type { OwnerHome } from "../../contract";
import { useApp, type Region } from "../../shell/context";
import { Banner, ErrorLine, Icon, ListGroup, Money, Row, Sparkline, Stamp } from "../../ui";
import { say, t, type Phrase } from "../texts";

/* ---------------------------------------------------- precisa de voce */

export const NeedBlock = memo(function NeedBlock({ need }: { need: OwnerHome["need"] }) {
  const { nav } = useApp();
  const view = needRows(need);
  if (view.empty) {
    return (
      <section className="dn-agora__need" aria-label={t("need.title")}>
        <p className="dn-agora__calm">
          <Icon name="check" size="sm" />
          <span>{t("need.empty")}</span>
        </p>
      </section>
    );
  }
  return (
    <ListGroup title={t("need.title")} className="dn-agora__need">
      {view.rows.map((row) => (
        <Row
          key={row.id}
          title={row.title}
          detail={row.detail || undefined}
          tone={row.severity === "critical" ? "alert" : row.severity === "warning" ? "warn" : "default"}
          trailing={<span className="dn-link">{say(row.action)}</span>}
          onPress={() => nav.open(row.action.route.folha, row.action.route)}
        />
      ))}
      {view.more ? <Row title={say(view.more)} onPress={() => nav.open("avisos")} chevron /> : null}
    </ListGroup>
  );
});

/* -------------------------------------------------------------- vendido */

export const SalesBlock = memo(function SalesBlock({
  sales,
  day,
  oldDay,
  region,
}: {
  sales: OwnerHome["sales"];
  day: string;
  oldDay: boolean;
  region: Region;
}) {
  const title = say(salesTitle({ oldDay }, { day }, region));
  const compare = say(compareLine({ sales, day }));
  return (
    <section className="dn-agora__sales" aria-label={title}>
      <p className="dn-agora__label">{title}</p>
      <Money cents={sales.revenueCents} size="hero" />
      {compare ? <p className="dn-agora__compare">{compare}</p> : null}
      {sales.hours.length > 1 ? (
        <Sparkline values={sales.hours.map((hour) => hour.cents)} label={compare || title} className="dn-agora__spark" />
      ) : null}
    </section>
  );
});

/* ----------------------------------------------------------------- ontem */

export const YesterdayBlock = memo(function YesterdayBlock({ data }: { data: Pick<OwnerHome, "yesterday" | "day"> }) {
  const lines = yesterdayLines(data);
  if (!lines) return null;
  const detail = [say(lines.orders), say(lines.compare)].filter(Boolean).join(" · ");
  return (
    <section className="dn-agora__sales" aria-label={t("yesterday.title")}>
      <p className="dn-agora__label">{t("yesterday.title")}</p>
      <Money cents={lines.cents} size="hero" />
      <p className="dn-agora__compare">{detail}</p>
    </section>
  );
});

export const OpensLine = memo(function OpensLine({
  open,
  nowMs,
  region,
}: {
  open: OwnerHome["open"];
  nowMs: number;
  region: Region;
}) {
  return (
    <Banner tone="info" icon="clock">
      {say(opensLine(open, nowMs, region))}
    </Banner>
  );
});

/* --------------------------------------------------- pedidos e mais pedido */

export const LiveRow = memo(function LiveRow({ live }: { live: OwnerHome["live"] }) {
  const lines = liveLines(live);
  return (
    <ListGroup className="dn-agora__live">
      <Row
        as="li"
        leading={<Icon name="order" />}
        title={say(lines.main)}
        tone={lines.lateCount > 0 ? "warn" : "default"}
        trailing={lines.late ? <span className="dn-agora__late">{say(lines.late)}</span> : undefined}
      />
    </ListGroup>
  );
});

export const HotRow = memo(function HotRow({ hot }: { hot: OwnerHome["hot"] }) {
  const line = hotLine(hot);
  if (!line) return null;
  return (
    <ListGroup className="dn-agora__hot">
      <Row as="li" leading={<Icon name="bolt" />} title={t("hot.title")} detail={say(line)} />
    </ListGroup>
  );
});

/* -------------------------------------------------------------- carimbo */

export const StampLine = memo(function StampLine({
  stamp,
  retry,
  busy,
  onRetry,
}: {
  stamp: Phrase | null;
  retry: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  if (!stamp) return null;
  if (retry) return <ErrorLine inline message={say(stamp)} busy={busy} onRetry={onRetry} className="dn-agora__stamp" />;
  if (stamp.key === "stamp.updating") return <Stamp updating className="dn-agora__stamp" />;
  return (
    <p className="dn-stamp dn-stamp--muted dn-agora__stamp">
      <Icon name="clock" size="sm" className="dn-stamp__icon" />
      <span>{say(stamp)}</span>
    </p>
  );
});
