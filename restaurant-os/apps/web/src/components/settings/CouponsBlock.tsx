import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Pause, Play, Plus, Ticket } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type CouponInput,
  type CouponLifecycle,
  type CouponSummary,
  type CouponType,
} from "../../lib/api";
import {
  COUPON_TYPES,
  couponBodyForType,
  couponExhausted,
  couponLedgerMismatch,
  couponLimitsToFirstPurchase,
  couponReachesSomeone,
  couponStatusTone,
  couponValueField,
  couponWallState,
  normalizeCouponCode,
} from "../../lib/coupon-admin-ui";
import {
  formatCurrency,
  formatDateTime,
  parseMoneyInput,
} from "../../ui/formatters";
import { storefrontAdminApi as admin } from "../../lib/storefront-admin-api";
import { AdminCheck, AdminField, AdminStatus } from "./storefront-admin-editor";
import {
  dateInput,
  dateOutput,
  useStorefrontCommand,
} from "./storefront-admin-command";

/**
 * Promocoes da filial — a administracao que nunca nasceu.
 *
 * Cinco rotas de CRUD de cupom existiam, testadas, e NENHUMA tela do admin as
 * chamava. Este bloco e o chamador.
 *
 * A PAREDE, E POR QUE ELA E DITA E NAO OBEDECIDA. `PUBLIC_COUPON` e capacidade
 * de release com `safeDefault: false`. Ate 14/09/2026 ela tambem estava em
 * `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` sob `PUBLIC_LINK_NOT_REVALIDATED` e
 * nem com a env ligada o cupom valia em producao; essa trava de codigo caiu, e
 * hoje quem decide e a env, desligada ate o dono vira-la (decisao de
 * 24/09/2026, tarefa 22). O estado que a tela mostra vem do servidor
 * (`capabilities.coupon`, o valor efetivo), nunca de uma suposicao daqui. O
 * cadastro segue liberado de proposito — preparar promocao antes de a chave
 * virar e trabalho legitimo, e esconder a tela so faria o dono cadastrar por
 * outro caminho. O que nao pode acontecer e ele anunciar no Instagram um codigo
 * que a loja recusa em silencio. Por isso a tela nasce funcional E honesta:
 * quando a capacidade esta desligada, ela diz.
 *
 * ONDE ESTE BLOCO MORA. No painel da Loja online, ao lado de horario e pausa,
 * porque e onde o SERVIDOR ja disse que cupom mora ("configuracao da loja
 * publica", `v1/storefront/coupons`, `branch.manage`). Sequer precisou de aba
 * nova: `settings.tabs` e derivado de `settingGroups` e ganhar uma entrada ali
 * exigiria um grupo que nao descreve campo de `BranchSettings` nenhum.
 */

type Draft = {
  code: string;
  type: CouponType;
  percentOff: string;
  amountOff: string;
  minSubtotal: string;
  maxRedemptions: string;
  maxRedemptionsPerPhone: string;
  appliesToPickup: boolean;
  appliesToDelivery: boolean;
  isPublic: boolean;
  isWelcome: boolean;
  firstOrderOnly: boolean;
  headline: string;
  description: string;
  startsAt: string;
  endsAt: string;
};

const EMPTY_DRAFT: Draft = {
  code: "",
  type: "PERCENT",
  percentOff: "",
  amountOff: "",
  minSubtotal: "",
  maxRedemptions: "",
  // Vazio e nao "1": o campo mostra o default da coluna como placeholder e o
  // aviso de "primeira compra" explica o que ele significa. Preencher com 1
  // faria o dono achar que ele escolheu aquilo.
  maxRedemptionsPerPhone: "",
  appliesToPickup: true,
  appliesToDelivery: true,
  isPublic: false,
  isWelcome: false,
  firstOrderOnly: false,
  headline: "",
  description: "",
  startsAt: "",
  endsAt: "",
};

export function CouponsBlock({
  token,
  canManage,
}: {
  /** `string | null` como nos blocos vizinhos: o painel monta antes do login
   *  resolver, e a consulta espera por `enabled`. */
  token: string | null;
  /** `branch.manage` — a mesma permissao que o servidor exige nas cinco rotas. */
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<"ALL" | CouponLifecycle>("ALL");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const command = useStorefrontCommand(token);

  const queryKey = ["storefront-coupons", command.identity, status, page];
  const list = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      admin.coupons(token as string, { status, page, limit: 20 }, { signal }),
    enabled: canManage && Boolean(token),
  });

  const wall = couponWallState(list.data);

  function done() {
    setError(null);
    setCreating(false);
    setDraft(EMPTY_DRAFT);
    setEditingId(null);
    void queryClient.invalidateQueries({ queryKey: ["storefront-coupons"] });
    void queryClient.invalidateQueries({
      queryKey: ["storefront-v5-published"],
    });
  }

  const create = {
    isPending: command.busy,
    mutate(body: CouponInput) {
      void command
        .run(
          `coupon:${editingId ?? "new"}:${JSON.stringify(body)}`,
          (token, options) =>
            editingId
              ? admin.updateCoupon(token, editingId, body, options)
              : admin.createCoupon(token, body, options),
        )
        .then((value) => {
          if (value) done();
        });
    },
  };
  const toggle = {
    isPending: command.busy,
    mutate({ id, active }: { id: string; active: boolean }) {
      void command
        .run(`coupon:active:${id}:${active}`, (token, options) =>
          admin.setCouponActive(token, id, active, options),
        )
        .then((value) => {
          if (value) done();
        });
    },
  };

  /**
   * Editar o TETO sem abrir formulario: e o gesto de "esta promocao esta saindo
   * cara" que o dono faz com pressa. Baixar o teto abaixo do ja resgatado e
   * permitido de proposito no servidor — encerra a promocao sem apagar o
   * historico.
   */
  const update = {
    isPending: command.busy,
    mutate({ id, body }: { id: string; body: Partial<CouponInput> }) {
      void command
        .run(`coupon:patch:${id}:${JSON.stringify(body)}`, (token, options) =>
          admin.updateCoupon(token, id, body, options),
        )
        .then((value) => {
          if (value) done();
        });
    },
  };

  if (!canManage) return null;

  const valueField = couponValueField(draft.type);

  function submit() {
    const code = normalizeCouponCode(draft.code);
    if (!couponReachesSomeone(draft)) {
      setError(t("settings.coupons.errors.NO_FULFILLMENT"));
      return;
    }

    const body: CouponInput = {
      code,
      type: draft.type,
      appliesToPickup: draft.appliesToPickup,
      appliesToDelivery: draft.appliesToDelivery,
      isPublic: draft.isPublic,
      isWelcome: draft.isWelcome,
      firstOrderOnly: draft.firstOrderOnly,
      headline: draft.headline.trim() || null,
      description: draft.description.trim() || null,
      startsAt: dateOutput(draft.startsAt),
      endsAt: dateOutput(draft.endsAt),
    };
    if (
      (draft.startsAt &&
        draft.endsAt &&
        new Date(draft.endsAt) <= new Date(draft.startsAt)) ||
      (draft.isPublic &&
        (!body.headline ||
          !body.endsAt ||
          !(Number(draft.maxRedemptions) > 0) ||
          !(Number(draft.maxRedemptionsPerPhone) >= 1))) ||
      (draft.isWelcome && (!draft.isPublic || !draft.firstOrderOnly))
    ) {
      setError(t("storefrontV5.admin.publicCouponRules"));
      return;
    }

    if (valueField === "percentOff") {
      body.percentOff = Number(draft.percentOff);
    }
    if (valueField === "amountOffCents") {
      const parsed = parseMoneyInput(draft.amountOff);
      if (!parsed.ok) {
        setError(t("settings.coupons.errors.AMOUNT_REQUIRED"));
        return;
      }
      body.amountOffCents = parsed.cents;
    }
    if (draft.minSubtotal.trim()) {
      const parsed = parseMoneyInput(draft.minSubtotal);
      if (!parsed.ok) {
        setError(t("settings.coupons.errors.MIN_SUBTOTAL_OUT_OF_RANGE"));
        return;
      }
      body.minSubtotalCents = parsed.cents;
    }
    if (draft.maxRedemptions.trim()) {
      body.maxRedemptions = Number(draft.maxRedemptions);
    }
    if (draft.maxRedemptionsPerPhone.trim()) {
      body.maxRedemptionsPerPhone = Number(draft.maxRedemptionsPerPhone);
    }

    // `couponBodyForType` remove o valor do tipo ERRADO: sem isso, trocar o
    // tipo no formulario deixaria o campo antigo no corpo e o servidor
    // recusaria com VALUE_NOT_FOR_TYPE sobre um campo que a tela nao mostra.
    create.mutate(couponBodyForType(body) as CouponInput);
  }

  return (
    <section
      data-sfp-section="cupons"
      className="sfp__block coupons"
      aria-labelledby="coupons-title"
    >
      <header className="coupons__head">
        <span className="sfp__label" id="coupons-title">
          <Ticket size={15} aria-hidden="true" />
          {t("settings.coupons.title")}
        </span>
        <p className="sfp__hint">{t("settings.coupons.hint")}</p>
      </header>

      {/* A PAREDE. Aparece ANTES da lista de proposito: quem abre esta tela para
          criar a promocao de sexta precisa ler isto antes de digitar o codigo,
          nao depois de divulga-lo. */}
      {wall === "BLOCKED" && (
        <p className="coupons__wall" role="status">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            <strong>{t("settings.coupons.wall.blockedTitle")}</strong>
            {t("settings.coupons.wall.blocked")}
          </span>
        </p>
      )}

      {error && (
        <p className="coupons__error" role="alert">
          {error}
        </p>
      )}
      <AdminStatus {...command} />

      <div className="coupons__filters">
        {(["ALL", "ACTIVE", "PAUSED", "SCHEDULED", "EXPIRED"] as const).map(
          (value) => (
            <button
              key={value}
              type="button"
              className={status === value ? "is-active" : ""}
              aria-pressed={status === value}
              onClick={() => {
                setStatus(value);
                setPage(1);
              }}
            >
              {t(`settings.coupons.status.${value}`)}
            </button>
          ),
        )}
        <button
          type="button"
          className="cust-primary coupons__new"
          disabled={command.busy}
          onClick={() => {
            setEditingId(null);
            setDraft(EMPTY_DRAFT);
            setCreating((open) => !open);
          }}
        >
          <Plus size={14} aria-hidden="true" />
          {t("settings.coupons.new")}
        </button>
      </div>

      {creating && (
        <div className="coupons__form">
          <fieldset disabled={command.busy}>
            <AdminCheck
              field="isPublic"
              checked={draft.isPublic}
              onChange={(isPublic) =>
                setDraft({
                  ...draft,
                  isPublic,
                  isWelcome: isPublic && draft.isWelcome,
                })
              }
            />
            <AdminCheck
              field="isWelcome"
              checked={draft.isWelcome}
              onChange={(isWelcome) =>
                setDraft({
                  ...draft,
                  isWelcome,
                  isPublic: isWelcome || draft.isPublic,
                  firstOrderOnly: isWelcome || draft.firstOrderOnly,
                })
              }
            />
            <AdminCheck
              field="firstOrderOnly"
              checked={draft.firstOrderOnly}
              onChange={(firstOrderOnly) =>
                setDraft({
                  ...draft,
                  firstOrderOnly,
                  isWelcome: firstOrderOnly && draft.isWelcome,
                })
              }
            />
            <p className="sfv__hint">
              {t("storefrontV5.admin.publicCouponRules")}
            </p>
            {draft.firstOrderOnly ? (
              <p className="sfv__hint">
                {t("storefrontV5.admin.firstOrderWarning")}
              </p>
            ) : null}
            <AdminField
              field="headline"
              value={draft.headline}
              maxLength={48}
              onChange={(headline) => setDraft({ ...draft, headline })}
            />
            <AdminField
              field="description"
              value={draft.description}
              maxLength={120}
              onChange={(description) => setDraft({ ...draft, description })}
            />
            <AdminField
              field="startsAt"
              type="datetime-local"
              value={draft.startsAt}
              onChange={(startsAt) => setDraft({ ...draft, startsAt })}
            />
            <AdminField
              field="endsAt"
              type="datetime-local"
              value={draft.endsAt}
              onChange={(endsAt) => setDraft({ ...draft, endsAt })}
            />
            <div className="sfv__coupon-preview">
              <strong>
                {draft.headline || normalizeCouponCode(draft.code)}
              </strong>
              <p>{draft.description}</p>
              <code>{normalizeCouponCode(draft.code)}</code>
            </div>
            <label>
              <span>{t("settings.coupons.field.code")}</span>
              <input
                value={draft.code}
                maxLength={64}
                onChange={(event) =>
                  setDraft({ ...draft, code: event.target.value })
                }
                placeholder={t("settings.coupons.field.codePlaceholder")}
              />
              {/* A PREVIA da normalizacao. O cliente digita no celular e o
                servidor guarda o codigo normalizado: sem ver "BEMVINDO10", o
                dono divulga "Bem Vindo 10" e acha que sao a mesma coisa. */}
              {draft.code.trim() !== "" && (
                <small>
                  {t("settings.coupons.field.codePreview", {
                    code: normalizeCouponCode(draft.code),
                  })}
                </small>
              )}
            </label>

            <label>
              <span>{t("settings.coupons.field.type")}</span>
              <select
                value={draft.type}
                onChange={(event) =>
                  setDraft({ ...draft, type: event.target.value as CouponType })
                }
              >
                {COUPON_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`settings.coupons.type.${type}`)}
                  </option>
                ))}
              </select>
            </label>

            {/* SO o campo do tipo escolhido. Oferecer "percentual" para frete
              gratis seria convidar a preencher o que sera recusado. */}
            {valueField === "percentOff" && (
              <label>
                <span>{t("settings.coupons.field.percent")}</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={draft.percentOff}
                  onChange={(event) =>
                    setDraft({ ...draft, percentOff: event.target.value })
                  }
                />
              </label>
            )}
            {valueField === "amountOffCents" && (
              <label>
                <span>{t("settings.coupons.field.amount")}</span>
                <input
                  inputMode="decimal"
                  value={draft.amountOff}
                  onChange={(event) =>
                    setDraft({ ...draft, amountOff: event.target.value })
                  }
                />
              </label>
            )}

            <label>
              <span>{t("settings.coupons.field.minSubtotal")}</span>
              <input
                inputMode="decimal"
                value={draft.minSubtotal}
                onChange={(event) =>
                  setDraft({ ...draft, minSubtotal: event.target.value })
                }
                placeholder={t("settings.coupons.field.noFloor")}
              />
            </label>

            <label>
              <span>{t("settings.coupons.field.maxRedemptions")}</span>
              <input
                type="number"
                min={0}
                value={draft.maxRedemptions}
                onChange={(event) =>
                  setDraft({ ...draft, maxRedemptions: event.target.value })
                }
                placeholder={t("settings.coupons.field.noCap")}
              />
            </label>

            <label>
              <span>{t("settings.coupons.field.perPhone")}</span>
              <input
                type="number"
                min={0}
                value={draft.maxRedemptionsPerPhone}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    maxRedemptionsPerPhone: event.target.value,
                  })
                }
                placeholder="1"
              />
              {/* O DEFAULT QUE SURPREENDE. Sem este aviso, uma promocao permanente
                cadastrada sem tocar no campo vale uma vez por telefone — que e
                "primeira compra com desconto", e o dono so descobre pela
                reclamacao de quem tentou usar de novo. */}
              {couponLimitsToFirstPurchase({
                maxRedemptionsPerPhone: draft.maxRedemptionsPerPhone.trim()
                  ? Number(draft.maxRedemptionsPerPhone)
                  : 1,
              }) && (
                <small>{t("settings.coupons.field.perPhoneWarning")}</small>
              )}
            </label>

            <div className="coupons__toggles">
              <label className="coupons__check">
                <input
                  type="checkbox"
                  checked={draft.appliesToPickup}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      appliesToPickup: event.target.checked,
                    })
                  }
                />
                {t("settings.coupons.field.pickup")}
              </label>
              <label className="coupons__check">
                <input
                  type="checkbox"
                  checked={draft.appliesToDelivery}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      appliesToDelivery: event.target.checked,
                    })
                  }
                />
                {t("settings.coupons.field.delivery")}
              </label>
            </div>

            <div className="coupons__formActions">
              <button
                type="button"
                className="cust-primary"
                disabled={create.isPending || !couponReachesSomeone(draft)}
                onClick={submit}
              >
                {t(editingId ? "settings.coupons.update" : "settings.coupons.save")}
              </button>
              <button
                type="button"
                className="cust-ghost"
                onClick={() => {
                  setCreating(false);
                  setDraft(EMPTY_DRAFT);
                  setError(null);
                }}
              >
                {t("settings.coupons.cancel")}
              </button>
            </div>
          </fieldset>
        </div>
      )}

      {list.isLoading ? (
        <p role="status">{t("settings.coupons.loading")}</p>
      ) : list.isError ? (
        <button
          type="button"
          className="cust-ghost"
          onClick={() => void list.refetch()}
        >
          {t("settings.coupons.reload")}
        </button>
      ) : (list.data?.data.length ?? 0) === 0 ? (
        <p role="status">{t("settings.coupons.empty")}</p>
      ) : (
        <ul className="coupons__list">
          {(list.data?.data ?? []).map((item) => (
            <CouponRow
              key={item.id}
              coupon={item}
              token={token}
              identity={command.identity}
              busy={toggle.isPending || update.isPending}
              onEdit={() => {
                setEditingId(item.id);
                setCreating(true);
                setError(null);
                setDraft({
                  code: item.code,
                  type: item.type,
                  percentOff: String(item.percentOff ?? ""),
                  amountOff: formatCurrency(item.amountOffCents ?? 0),
                  minSubtotal: formatCurrency(item.minSubtotalCents),
                  maxRedemptions: String(item.usage.cap),
                  maxRedemptionsPerPhone: String(item.maxRedemptionsPerPhone),
                  appliesToPickup: item.appliesToPickup,
                  appliesToDelivery: item.appliesToDelivery,
                  isPublic: item.isPublic,
                  isWelcome: item.isWelcome,
                  firstOrderOnly: item.firstOrderOnly,
                  headline: item.headline ?? "",
                  description: item.description ?? "",
                  startsAt: dateInput(item.startsAt),
                  endsAt: dateInput(item.endsAt),
                });
              }}
              onToggle={() =>
                toggle.mutate({ id: item.id, active: !item.active })
              }
              /*
               * Encerrar = baixar o teto para o que JA foi resgatado, para o
               * CAS de `redeemOnAccept` parar de casar no proximo aceite. O
               * historico fica e o `redeemedCount` nao volta.
               *
               * `redeemed` e nao um numero fixo: `maxRedemptions: 0` significa
               * "SEM teto", que e o oposto do gesto. Por isso o botao so
               * aparece com pelo menos um resgate — sem nenhum, a ferramenta
               * certa e pausar, e o botao ao lado ja faz isso.
               */
              onEndNow={() =>
                update.mutate({
                  id: item.id,
                  body: { maxRedemptions: item.usage.redeemed },
                })
              }
            />
          ))}
        </ul>
      )}
      {(list.data?.total ?? 0) > 20 ? (
        <div className="sfv__actions">
          <button
            type="button"
            disabled={page <= 1 || list.isFetching}
            onClick={() => setPage((p) => p - 1)}
          >
            {t("storefrontV5.admin.previous")}
          </button>
          <span>
            {page} / {Math.ceil((list.data?.total ?? 0) / 20)}
          </span>
          <button
            type="button"
            disabled={page * 20 >= (list.data?.total ?? 0) || list.isFetching}
            onClick={() => setPage((p) => p + 1)}
          >
            {t("storefrontV5.admin.next")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function CouponRow({
  coupon,
  token,
  busy,
  onToggle,
  onEndNow,
  onEdit,
  identity,
}: {
  coupon: CouponSummary;
  token: string | null;
  busy: boolean;
  onToggle: () => void;
  onEndNow: () => void;
  onEdit: () => void;
  identity: string;
}) {
  const { t } = useTranslation();
  const exhausted = couponExhausted(coupon);
  const [open, setOpen] = useState(false);

  /**
   * O consumo de UMA promocao: o contador, o LIVRO e o ultimo resgate.
   *
   * Sob demanda (`enabled: open`) e nao junto da lista: sao duas consultas por
   * cupom no servidor, e abrir a tela de Configuracoes nao deveria custar isso
   * por promocao cadastrada.
   *
   * Serve para uma pergunta que so esta resposta responde: `redeemedCount` (a
   * coluna que o CAS incrementa) e `ledger` (as linhas de resgate) precisam
   * bater. Em silencio, ninguem nunca compara os dois.
   */
  const detail = useQuery({
    queryKey: ["storefront-coupon", identity, coupon.id],
    queryFn: ({ signal }) =>
      admin.coupon(token as string, coupon.id, { signal }),
    enabled: open && Boolean(token),
  });
  const mismatch = couponLedgerMismatch(detail.data);

  return (
    <li className={`coupons__row is-${couponStatusTone(coupon.status)}`}>
      <span className="coupons__code">
        <strong>{coupon.code}</strong>
        <small>
          {coupon.type === "PERCENT"
            ? t("settings.coupons.valuePercent", { value: coupon.percentOff })
            : coupon.type === "FIXED"
              ? t("settings.coupons.valueFixed", {
                  value: formatCurrency(coupon.amountOffCents ?? 0),
                })
              : t("settings.coupons.type.FREE_SHIPPING")}
          {coupon.minSubtotalCents > 0 &&
            ` · ${t("settings.coupons.floor", {
              value: formatCurrency(coupon.minSubtotalCents),
            })}`}
        </small>
      </span>

      <span className="coupons__state">
        <em>{t(`settings.coupons.status.${coupon.status}`)}</em>
        <small>
          {t("settings.coupons.usage", {
            redeemed: coupon.usage.redeemed,
            cap:
              coupon.usage.cap > 0
                ? coupon.usage.cap
                : t("settings.coupons.noCapShort"),
          })}
        </small>
        {/* Esgotado por TETO nao e um estado do servidor — mas o cupom nao pega
            mais, e "Ativo · 50/50" sem esta linha e uma tela que mente pela
            omissao. */}
        {exhausted && (
          <small className="coupons__exhausted">
            {t("settings.coupons.exhausted")}
          </small>
        )}
      </span>

      <span className="coupons__actions">
        <button type="button" disabled={busy} onClick={onEdit}>
          {t("storefrontV5.admin.edit")}
        </button>
        <button
          type="button"
          className="cust-ghost"
          disabled={busy}
          onClick={onToggle}
        >
          {coupon.active ? (
            <>
              <Pause size={13} aria-hidden="true" />
              {t("settings.coupons.pause")}
            </>
          ) : (
            <>
              <Play size={13} aria-hidden="true" />
              {t("settings.coupons.resume")}
            </>
          )}
        </button>
        {/* So com pelo menos UM resgate: `maxRedemptions: 0` e "sem teto", o
            oposto do gesto. Sem resgate nenhum a ferramenta certa e pausar. */}
        {coupon.active && !exhausted && coupon.usage.redeemed > 0 && (
          <button
            type="button"
            className="cust-ghost"
            disabled={busy}
            title={t("settings.coupons.endNowHint")}
            onClick={onEndNow}
          >
            {t("settings.coupons.endNow")}
          </button>
        )}
        <button
          type="button"
          className="cust-ghost"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {t(
            open ? "settings.coupons.hideUsage" : "settings.coupons.showUsage",
          )}
        </button>
      </span>

      {open && (
        <div className="coupons__detail">
          {detail.isLoading ? (
            <small role="status">{t("settings.coupons.loading")}</small>
          ) : detail.isError ? (
            <small role="alert">{t("settings.coupons.errors.unknown")}</small>
          ) : detail.data ? (
            <>
              <small>
                {t("settings.coupons.ledger", {
                  count: detail.data.usage.ledger,
                })}
              </small>
              <small>
                {detail.data.usage.lastRedeemedAt
                  ? t("settings.coupons.lastRedeemed", {
                      date: formatDateTime(detail.data.usage.lastRedeemedAt),
                    })
                  : t("settings.coupons.neverRedeemed")}
              </small>
              {/* A divergencia que ninguem compara sozinho: `redeemedCount` e a
                  coluna que o CAS incrementa, `ledger` conta as linhas de
                  resgate. Se diferem, um dos dois esta errado — e esta e a
                  unica tela do produto onde os dois numeros se encontram. */}
              {mismatch && (
                <small className="coupons__mismatch" role="alert">
                  {t("settings.coupons.ledgerMismatch", {
                    counter: detail.data.usage.redeemed,
                    ledger: detail.data.usage.ledger,
                  })}
                </small>
              )}
            </>
          ) : null}
        </div>
      )}
    </li>
  );
}
