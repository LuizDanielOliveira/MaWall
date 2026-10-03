import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CalendarClock,
  Check,
  Link2,
  MessageSquareText,
  RotateCcw,
  ShieldAlert,
  ShieldUser,
  X,
} from "lucide-react";
import { formatCurrency } from "../../../../ui/formatters";
import { useDefenseGesture } from "../../storefront-defense-gesture";
import { useStorefrontEngine } from "../engine-context";
import { STOREFRONT_ORIGIN } from "../slug";
import { diagnosticIssues, diagnosticRows } from "./diagnostics";
import { SummaryCard } from "./SummaryCard";

/*
 * O QUADRO DE AVANCADO (SPEC §3; captura 17): o endereco do link com o QR que
 * a loja ja divulga, os freios (valores reais — so o mapa tem consumo medido,
 * e so ele ganha barra), o modo defensivo a UM toque, o diagnostico com o que
 * pede atencao primeiro, e as duas coisas desligadas de proposito (agenda e
 * SMS) ditas como escolha, sem contar como pendencia.
 */
export function AvancadoCards() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { view, data } = engine;
  const defense = useDefenseGesture({
    data: view,
    branchId: engine.branchId,
    onCommit: (patch) => void engine.onCommit(patch),
  });
  const rows = diagnosticRows(engine, t);
  const issues = diagnosticIssues(rows);
  const sorted = [...rows].sort(
    (a, b) =>
      Number(a.tone === "ok" || a.tone === "info") -
      Number(b.tone === "ok" || b.tone === "info"),
  );
  const qr = useStoreQr(data.slug ? engine.linkFor(data.slug) : null);
  const host = STOREFRONT_ORIGIN.replace(/^https?:\/\//, "");
  const quota = data.quoteQuota;
  const caps = [
    {
      key: "hourlyCap",
      value:
        view.hourlyCap > 0
          ? t("storefrontV5.cards.protecao.perHour", { count: view.hourlyCap })
          : t("storefrontV5.cards.protecao.noBrake"),
    },
    {
      key: "hourlyValueCapCents",
      value:
        view.hourlyValueCapCents > 0
          ? formatCurrency(view.hourlyValueCapCents)
          : t("storefrontV5.cards.protecao.noBrake"),
    },
    {
      key: "changeHourlyCapCents",
      value:
        view.changeHourlyCapCents > 0
          ? formatCurrency(view.changeHourlyCapCents)
          : t("storefrontV5.cards.protecao.noBrake"),
    },
  ];
  return (
    <div className="sfx-board sfx-board--avancado">
      <SummaryCard
        panel="endereco"
        status={
          data.slug ? null : (
            <span className="sfx-pill sfx-pill--warn">
              {t("storefrontV5.cards.endereco.missing")}
            </span>
          )
        }
        sub={
          data.retiredSlugs.length
            ? t("storefrontV5.cards.endereco.retired", {
                count: data.retiredSlugs.length,
              })
            : false
        }
        brief={data.slug ?? t("storefrontV5.cards.endereco.missing")}
      >
        {data.slug ? (
          <>
            <span className="sfx-slugvis">
              <small>
                {host}
                {t("storefrontV5.ops.endereco.pathPrefix")}
              </small>
              <b className="sfx-mono">{data.slug}</b>
            </span>
            <span className="sfx-slugqr">
              {qr ? (
                <img className="sfx-qrimg" src={qr} alt="" aria-hidden="true" />
              ) : null}
              <small>{t("storefrontV5.cards.endereco.forever")}</small>
            </span>
          </>
        ) : (
          <div className="sfx-empty sfx-empty--card">
            <span className="sfx-empty__art" aria-hidden="true">
              <Link2 size={22} />
            </span>
            <b>{t("storefrontV5.cards.endereco.none")}</b>
            <span>{t("storefrontV5.cards.endereco.first")}</span>
          </div>
        )}
      </SummaryCard>

      <SummaryCard
        panel="protecao"
        span={2}
        statusInHead
        status={
          defense.applied ? (
            <span className="sfx-pill sfx-pill--warn">
              <ShieldAlert size={13} aria-hidden="true" />
              {t("storefrontV5.cards.protecao.defensive")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.protecao.normal")}
            </span>
          )
        }
        sub={t("storefrontV5.cards.protecao.sub", {
          max: formatCurrency(view.maxOrderCents),
          items: view.maxItems,
          change: formatCurrency(view.maxChangeCents),
        })}
        brief={t(
          defense.applied
            ? "storefrontV5.cards.protecao.defensive"
            : "storefrontV5.cards.protecao.normal",
        )}
      >
        <dl className="sfx-capgrid">
          {caps.map((cap) => (
            <div key={cap.key}>
              <dt>{t(`settings.storefront.defense.caps.${cap.key}.label`)}</dt>
              <dd className="sfx-mono">{cap.value}</dd>
            </div>
          ))}
          <div>
            <dt>
              {t("settings.storefront.defense.caps.quoteHourlyCap.label")}
            </dt>
            <dd className="sfx-mono">
              {quota && quota.limit > 0
                ? t("settings.storefront.defense.quotaLine", {
                    used: quota.used,
                    limit: quota.limit,
                  })
                : t("storefrontV5.cards.protecao.noBrake")}
            </dd>
            {quota && quota.limit > 0 ? (
              <span className="sfx-meter" aria-hidden="true">
                <i
                  style={{
                    width: `${Math.min(100, (quota.used / quota.limit) * 100).toFixed(1)}%`,
                  }}
                />
              </span>
            ) : null}
          </div>
        </dl>
        <div
          className={`sfx-defrow sfx-card__inner${defense.applied ? " is-on" : ""}`}
        >
          <span className="sfx-defrow__ic" aria-hidden="true">
            <ShieldUser size={20} />
          </span>
          <span className="sfx-defrow__t">
            <b>
              {t(
                defense.applied
                  ? "storefrontV5.cards.protecao.applied"
                  : "storefrontV5.cards.protecao.fake",
              )}
            </b>
            <small>
              {t(
                defense.applied
                  ? "storefrontV5.cards.protecao.appliedHint"
                  : "storefrontV5.cards.protecao.fakeHint",
              )}
            </small>
          </span>
          {defense.applied ? (
            defense.snapshot ? (
              <button
                type="button"
                className="sfx-btn"
                disabled={!engine.canManage || engine.update.isPending}
                onClick={() =>
                  defense.snapshot && defense.restore(defense.snapshot)
                }
              >
                <RotateCcw size={16} aria-hidden="true" />
                {t("storefrontV5.cards.protecao.restore")}
              </button>
            ) : null
          ) : (
            <button
              type="button"
              className="sfx-btn sfx-btn--defense"
              disabled={!engine.canManage || engine.update.isPending}
              onClick={defense.apply}
            >
              <ShieldAlert size={16} aria-hidden="true" />
              {t("storefrontV5.ops.protecao.apply")}
            </button>
          )}
        </div>
      </SummaryCard>

      <SummaryCard
        panel="diagnostico"
        sub={false}
        go={t("storefrontV5.cards.diagnostico.go")}
        status={
          issues ? (
            <span className="sfx-pill sfx-pill--warn">
              {t("storefrontV5.cards.diagnostico.issues", { count: issues })}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.diagnostico.allGood")}
            </span>
          )
        }
        brief={
          issues
            ? t("storefrontV5.cards.diagnostico.issues", { count: issues })
            : t("storefrontV5.cards.diagnostico.allGood")
        }
      >
        <ul className="sfx-diagvis">
          {sorted.slice(0, 4).map((row) => (
            <li key={row.id}>
              <i
                className={`sfx-dot sfx-dot--${row.tone === "ok" ? "ok" : row.tone === "bad" ? "bad" : row.tone === "info" ? "info" : "warn"}`}
                aria-hidden="true"
              />
              <b>{row.label}</b>
              <em>{row.observed}</em>
            </li>
          ))}
        </ul>
      </SummaryCard>

      <SummaryCard
        panel="agendados"
        sub={false}
        status={
          view.scheduleEnabled ? (
            <span className="sfx-pill sfx-pill--warn">
              {t("storefrontV5.ops.board.on")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.ops.board.off")}
            </span>
          )
        }
        brief={t(
          view.scheduleEnabled
            ? "storefrontV5.ops.board.on"
            : "storefrontV5.ops.board.off",
        )}
      >
        <div className="sfx-offvis">
          <span aria-hidden="true">
            <CalendarClock size={26} />
            {view.scheduleEnabled ? null : (
              <i>
                <X size={12} />
              </i>
            )}
          </span>
          <p>
            {t(
              view.scheduleEnabled
                ? "storefrontV5.cards.agendados.on"
                : "storefrontV5.cards.agendados.off",
            )}
          </p>
        </div>
      </SummaryCard>

      <SummaryCard
        panel="sms"
        sub={false}
        status={
          <span className="sfx-pill sfx-pill--off">
            {t("storefrontV5.ops.board.off")}
          </span>
        }
        brief={t("storefrontV5.ops.board.off")}
      >
        <div className="sfx-offvis">
          <span aria-hidden="true">
            <MessageSquareText size={26} />
            <i>
              <X size={12} />
            </i>
          </span>
          <p>{t("storefrontV5.cards.sms.off", { count: view.otpHourlyCap })}</p>
        </div>
      </SummaryCard>
    </div>
  );
}

/** O QR do link (o mesmo gerador da casca), desenhado no navegador. */
function useStoreQr(url: string | null): string | null {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    if (!url) {
      setQr(null);
      return;
    }
    let stopped = false;
    void import("qrcode-generator")
      .then(({ default: make }) => {
        if (stopped) return;
        const code = make(0, "M");
        code.addData(url);
        code.make();
        setQr(code.createDataURL(4, 2));
      })
      .catch(() => {
        if (!stopped) setQr(null);
      });
    return () => {
      stopped = true;
    };
  }, [url]);
  return qr;
}
