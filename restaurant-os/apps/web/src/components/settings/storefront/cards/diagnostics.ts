import type { TFunction } from "i18next";
import type { StorefrontEngine } from "../engine-context";

/*
 * A CONFERENCIA "CONFIGURADO × OFERECIDO" (P7, X10), pura e num lugar so: o
 * painel Diagnostico mostra a tabela inteira, o cartao do quadro mostra as
 * linhas que pedem atencao primeiro. As duas leituras sao as que o motor JA
 * faz — a configuracao da filial e a loja publicada (a mesma que o cliente
 * le). Sem leitura publica valida, a coluna "o cliente recebe" diz "nao
 * conferido", nunca um estado deduzido.
 */
export type DiagnosticTone = "ok" | "warn" | "bad" | "info";
export type DiagnosticRow = {
  id: string;
  label: string;
  configured: string;
  observed: string;
  tone: DiagnosticTone;
};

export function diagnosticRows(
  engine: Pick<
    StorefrontEngine,
    "data" | "publishedState" | "published" | "coupons"
  >,
  t: TFunction,
): DiagnosticRow[] {
  const { data } = engine;
  const live = data.enabled && Boolean(data.slug);
  const observed =
    live && !engine.published.isError ? engine.publishedState : undefined;
  const unknown = t("storefrontV5.ops.diagnostico.unknown");
  const on = (value: boolean) =>
    t(
      value
        ? "storefrontV5.ops.diagnostico.on"
        : "storefrontV5.ops.diagnostico.off",
    );
  const activeCoupons =
    engine.coupons.data?.data.filter((coupon) => coupon.active).length ?? null;
  const rows: DiagnosticRow[] = [];

  // Conta do cliente (S6): ligada aqui e disponivel na loja.
  const login = observed?.capabilities.customerLogin;
  rows.push({
    id: "login",
    label: t("storefrontV5.ops.diagnostico.rows.login"),
    configured: on(data.customerLoginEnabled),
    observed:
      login === undefined
        ? unknown
        : t(
            login
              ? "storefrontV5.ops.diagnostico.available"
              : "storefrontV5.ops.diagnostico.unavailable",
          ),
    tone:
      login === undefined
        ? "info"
        : data.customerLoginEnabled && !login
          ? "bad"
          : "ok",
  });

  // Exigir conta (c6): gravada e valendo, ou gravada e SEM efeito agora.
  if (data.requireCustomerAccountBeforePayment) {
    const blocked = data.requireAccountBlockedReason ?? null;
    rows.push({
      id: "require",
      label: t("storefrontV5.ops.diagnostico.rows.require"),
      configured: on(true),
      observed: blocked
        ? t(`storefrontV5.ops.diagnostico.blocked.${blocked}`)
        : t("storefrontV5.ops.diagnostico.inEffect"),
      tone: blocked ? "bad" : "ok",
    });
  }

  // Cupons (S8): a liberacao da plataforma manda.
  const coupon = observed?.capabilities.coupon;
  rows.push({
    id: "coupons",
    label: t("storefrontV5.ops.diagnostico.rows.coupons"),
    configured:
      activeCoupons === null
        ? unknown
        : t("storefrontV5.ops.diagnostico.activeCount", {
            count: activeCoupons,
          }),
    observed:
      coupon === undefined
        ? unknown
        : t(
            coupon
              ? "storefrontV5.ops.diagnostico.released"
              : "storefrontV5.ops.diagnostico.platformOff",
          ),
    tone:
      coupon === undefined
        ? "info"
        : !coupon && (activeCoupons ?? 0) > 0
          ? "bad"
          : "ok",
  });

  // Avaliacoes (S9).
  const reviews = observed?.capabilities.reviews;
  rows.push({
    id: "reviews",
    label: t("storefrontV5.ops.diagnostico.rows.reviews"),
    configured: on(data.reviewsEnabled),
    observed:
      reviews === undefined
        ? unknown
        : t(
            reviews
              ? "storefrontV5.ops.diagnostico.receiving"
              : "storefrontV5.ops.diagnostico.unavailable",
          ),
    tone:
      reviews === undefined
        ? "info"
        : data.reviewsEnabled && !reviews
          ? "warn"
          : "ok",
  });

  // Pedido na mesa (S10): liberacao + QR ativo.
  const table = observed?.capabilities.table;
  rows.push({
    id: "table",
    label: t("storefrontV5.ops.diagnostico.rows.table"),
    configured: on(data.acceptsTable),
    observed:
      table === undefined
        ? unknown
        : table
          ? t("storefrontV5.ops.diagnostico.tables", {
              count: data.activeTableQrCount,
            })
          : t("storefrontV5.ops.diagnostico.releaseOff"),
    tone:
      table === undefined
        ? "info"
        : data.acceptsTable && !table
          ? "warn"
          : "ok",
  });

  // Hospedagem de imagens (S11): e da conta, nao da loja publicada.
  rows.push({
    id: "storage",
    label: t("storefrontV5.ops.diagnostico.rows.storage"),
    configured: t("storefrontV5.ops.diagnostico.account"),
    observed: t(
      data.imageStorageActive
        ? "storefrontV5.ops.diagnostico.storageOn"
        : "storefrontV5.ops.diagnostico.storageOff",
    ),
    tone: data.imageStorageActive ? "ok" : "warn",
  });

  // Consultas de mapa (S12): o unico teto que o servidor mede.
  const quota = data.quoteQuota;
  rows.push({
    id: "quote",
    label: t("storefrontV5.ops.diagnostico.rows.quote"),
    configured:
      data.quoteHourlyCap > 0
        ? t("storefrontV5.ops.diagnostico.perHour", {
            count: data.quoteHourlyCap,
          })
        : t("storefrontV5.ops.diagnostico.noCap"),
    observed:
      quota && quota.limit > 0
        ? t("storefrontV5.ops.diagnostico.quota", {
            used: quota.used,
            limit: quota.limit,
            minutes: Math.max(1, Math.ceil(quota.resetInSeconds / 60)),
          })
        : t("storefrontV5.ops.diagnostico.noCount"),
    tone: quota && quota.limit > 0 && quota.used >= quota.limit ? "warn" : "ok",
  });

  // IP real do cliente (c3): sem ele, a regra "mesma internet" do presente de
  // boas-vindas nao pode ser prometida. Ausente (API anterior) = nao conferido.
  if (data.clientIpTrusted !== undefined)
    rows.push({
      id: "clientIp",
      label: t("storefrontV5.ops.diagnostico.rows.clientIp"),
      configured: t("storefrontV5.ops.diagnostico.platform"),
      observed: t(
        data.clientIpTrusted
          ? "storefrontV5.ops.diagnostico.ipSeen"
          : "storefrontV5.ops.diagnostico.ipNotSeen",
      ),
      tone: data.clientIpTrusted ? "ok" : "info",
    });

  return rows;
}

/** Quantas linhas pedem atencao (o selo do cartao). */
export function diagnosticIssues(rows: DiagnosticRow[]): number {
  return rows.filter((row) => row.tone === "warn" || row.tone === "bad").length;
}
