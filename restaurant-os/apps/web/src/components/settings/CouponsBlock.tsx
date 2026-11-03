import { realBrandId, useBrandLens } from "../../lib/brand-lens";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BadgePercent,
  Banknote,
  ChevronDown,
  Eye,
  PartyPopper,
  Plus,
  Truck,
  X,
} from "lucide-react";
import { useContext, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  CouponInput,
  CouponSummary,
  CouponType,
} from "../../lib/api";
import {
  couponBodyForType,
  couponExhausted,
  couponLedgerMismatch,
  couponLimitsToFirstPurchase,
  couponReachesSomeone,
  couponValueField,
  couponWallState,
  normalizeCouponCode,
} from "../../lib/coupon-admin-ui";
import {
  formatCurrency,
  formatDateTime,
  formatTime,
  parseMoneyInput,
} from "../../ui/formatters";
import { storefrontAdminApi as admin } from "../../lib/storefront-admin-api";
import {
  dateInput,
  dateOutput,
  useStorefrontCommand,
} from "./storefront-admin-command";
import { useCouponRefusals } from "./storefront-clients-data";
import {
  KConfirm,
  KField,
  KMeter,
  KPager,
  KSeg,
  KTab,
} from "./storefront/clients-kit";
import { formatDayMonth, shortMoney } from "./storefront/clients-format";
import { StorefrontEngineContext } from "./storefront/engine-context";
import {
  PanelHostContext,
  usePanelChrome,
  usePanelTab,
} from "./storefront/panel-chrome";
import { BrandScopeField } from "./storefront/BrandScopeField";
import { PanelNote, SwitchRow } from "./storefront/panel-kit";
import { previewBus, usePreviewBus } from "./storefront/preview-bus";
import {
  COUPON_REFUSAL_REASONS,
  couponOff,
} from "./storefront/welcome/welcome-rules";

/**
 * CUPONS DA FILIAL (K1, SPEC §3.1) — a lista, o editor em quatro abas e o uso.
 *
 * As cinco rotas de cupom existiam, testadas, e nenhuma tela as chamava; este
 * bloco e o chamador desde a primeira onda e continua sendo na casa nova: a
 * gaveta "Cupons" (`storefront/panels/CuponsPanel.tsx`) so o embrulha.
 *
 * A PAREDE, E POR QUE ELA E DITA E NAO OBEDECIDA. `PUBLIC_COUPON` e capacidade
 * de release: quando o servidor diz `capabilities.coupon: false`, a loja
 * publica recusa todo cupom. O cadastro segue liberado de proposito (preparar
 * a promocao antes de a chave virar e trabalho legitimo) e a tela DIZ a parede
 * antes da lista — o dono nao pode anunciar no Instagram um codigo que a loja
 * recusa em silencio.
 *
 * O EDITOR E UM OBJETO COMPOSTO (SPEC §1.2 item 9): nada grava ao sair de um
 * campo. O rodape da gaveta diz "Salvar cupom" (apagado e "Nada mudou ainda"
 * sem mudanca) e "Descartar" com rascunho; fechar a gaveta, trocar de painel
 * ou de area com rascunho pergunta antes, no proprio rodape. O celular ao lado
 * ja mostra o cupom como vai ficar (`previewBus.couponDraft`).
 *
 * PAUSAR E ENCERRAR PEDEM CONFIRMACAO NO PROPRIO CUPOM. Encerrar = baixar o
 * teto para o que JA foi resgatado, para o CAS de `redeemOnAccept` parar de
 * casar no proximo aceite; o historico fica e o contador nao volta. So aparece
 * com pelo menos um resgate: `maxRedemptions: 0` e "sem teto", o oposto do
 * gesto — sem resgate nenhum a ferramenta certa e pausar.
 */

type Draft = {
  brandId: string | null;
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
  // Vazio e nao "1": o campo mostra o default da coluna como dica e o aviso
  // de "primeira compra" explica o que ele significa. Preencher com 1 faria o
  // dono achar que ele escolheu aquilo.
  maxRedemptionsPerPhone: "",
  appliesToPickup: true,
  appliesToDelivery: true,
  brandId: null,
  isPublic: false,
  isWelcome: false,
  firstOrderOnly: false,
  headline: "",
  description: "",
  startsAt: "",
  endsAt: "",
};

/** "Criar outro presente": ja nasce na vitrine e so no 1o pedido. */
const WELCOME_DRAFT: Draft = {
  ...EMPTY_DRAFT,
  isPublic: true,
  isWelcome: true,
  firstOrderOnly: true,
  maxRedemptionsPerPhone: "1",
};

type Editor = { id: string | null; original: Draft; draft: Draft };
type FieldErrors = Partial<Record<keyof Draft, string>>;
type Filter = "all" | "active" | "paused" | "scheduled" | "ended";

const EDITOR_TABS = ["desconto", "quem", "vitrine", "quando"] as const;
type EditorTab = (typeof EDITOR_TABS)[number];
const LIST_TABS = ["lista", "uso"] as const;
const PAGE = 4;
const USE_PAGE = 5;

/** Em que aba mora cada campo: um erro leva a pessoa ate a aba dele. */
const FIELD_TAB: Record<keyof Draft, EditorTab> = {
  brandId: "vitrine",
  code: "desconto",
  type: "desconto",
  percentOff: "desconto",
  amountOff: "desconto",
  minSubtotal: "desconto",
  maxRedemptions: "quem",
  maxRedemptionsPerPhone: "quem",
  appliesToPickup: "quem",
  appliesToDelivery: "quem",
  firstOrderOnly: "quem",
  isPublic: "vitrine",
  isWelcome: "vitrine",
  headline: "vitrine",
  description: "vitrine",
  startsAt: "quando",
  endsAt: "quando",
};

function draftOf(item: CouponSummary): Draft {
  return {
    code: item.code,
    type: item.type,
    percentOff: item.percentOff === null ? "" : String(item.percentOff),
    amountOff:
      item.amountOffCents === null ? "" : formatCurrency(item.amountOffCents),
    minSubtotal: item.minSubtotalCents
      ? formatCurrency(item.minSubtotalCents)
      : "",
    maxRedemptions: String(item.usage.cap),
    maxRedemptionsPerPhone: String(item.maxRedemptionsPerPhone),
    appliesToPickup: item.appliesToPickup,
    appliesToDelivery: item.appliesToDelivery,
    brandId: item.brandId ?? null,
    isPublic: item.isPublic,
    isWelcome: item.isWelcome,
    firstOrderOnly: item.firstOrderOnly,
    headline: item.headline ?? "",
    description: item.description ?? "",
    startsAt: dateInput(item.startsAt),
    endsAt: dateInput(item.endsAt),
  };
}

const sameDraft = (a: Draft, b: Draft) =>
  (Object.keys(a) as (keyof Draft)[]).every((key) => a[key] === b[key]);

/** O grupo do filtro: o mesmo juizo da pilula de cada cupom. */
function filterOf(coupon: CouponSummary): Exclude<Filter, "all"> {
  if (coupon.status === "PAUSED") return "paused";
  if (coupon.status === "SCHEDULED") return "scheduled";
  if (coupon.status === "EXPIRED" || couponExhausted(coupon)) return "ended";
  return "active";
}

const nonNegativeInt = (value: string) =>
  value.trim() === "" || /^\d+$/.test(value.trim());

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
  const command = useStorefrontCommand(token);
  const { setTab } = usePanelTab();
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [confirm, setConfirm] = useState<{
    kind: "pause" | "end";
    id: string;
  } | null>(null);
  // O cupom cujo gesto (pausar, reativar, encerrar) falhou: a frase do
  // servidor aparece nele, e nao num aviso solto.
  const [failedId, setFailedId] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; at: number } | null>(null);
  const [usePage, setUsePage] = useState(0);
  const [openUse, setOpenUse] = useState<string | null>(null);
  const intent = usePreviewBus((state) => state.couponIntent);
  // Fora da aba (o bloco montado sozinho) nao ha motor: a leitura do IP vira
  // "nao conferido", que e o lado seguro da frase.
  const engine = useContext(StorefrontEngineContext);
  const ipTrusted = engine?.data.clientIpTrusted === true;
  const host = useContext(PanelHostContext);

  // A MESMA chave da leitura do motor (StorefrontPanel): a lista inteira da
  // filial (ate 100) chega uma vez e serve ao quadro, ao presente e a esta
  // gaveta. Filtro e pagina sao locais — a contagem de cada filtro precisa
  // da lista toda.
  const list = useQuery({
    queryKey: ["storefront-coupons", command.identity, "ALL"],
    queryFn: ({ signal }) =>
      admin.coupons(
        token as string,
        { status: "ALL", limit: 100 },
        { signal },
      ),
    enabled: canManage && Boolean(token),
  });
  const wall = couponWallState(list.data);
  const { activeBrandId } = useBrandLens();
  const coupons = useMemo(
    () =>
      (list.data?.data ?? []).filter(
        (coupon) =>
          !activeBrandId ||
          !coupon.brandId ||
          coupon.brandId === activeBrandId,
      ),
    [activeBrandId, list.data],
  );
  const groups = useMemo(() => {
    const out: Record<Filter, CouponSummary[]> = {
      all: coupons,
      active: [],
      paused: [],
      scheduled: [],
      ended: [],
    };
    for (const coupon of coupons) out[filterOf(coupon)].push(coupon);
    return out;
  }, [coupons]);
  const shown = groups[filter];
  const pageItems = shown.slice(page * PAGE, page * PAGE + PAGE);

  const dirty = editor ? !sameDraft(editor.draft, editor.original) : false;

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["storefront-coupons"] });
    void queryClient.invalidateQueries({
      queryKey: ["storefront-v5-published"],
    });
  }

  function openEditor(id: string | null, draft: Draft) {
    command.setError(null);
    setEditor({ id, original: draft, draft });
    setErrors({});
    setFormError(null);
    setLeaving(false);
    setConfirm(null);
    setTab("desconto");
  }

  function closeEditor() {
    command.setError(null);
    setEditor(null);
    setErrors({});
    setFormError(null);
    setLeaving(false);
    setTab("lista");
  }

  // Pedido de outro painel ("Criar outro presente", "Editar" no ticket do
  // presente): atendido assim que a lista existe, e limpo em seguida.
  useEffect(() => {
    if (!intent || !canManage) return;
    if (intent.kind === "new") {
      previewBus.set({ couponIntent: null });
      setEditor({
        id: null,
        original: intent.welcome ? WELCOME_DRAFT : EMPTY_DRAFT,
        draft: intent.welcome ? WELCOME_DRAFT : EMPTY_DRAFT,
      });
      setErrors({});
      setFormError(null);
      setTab("desconto");
      return;
    }
    const target = coupons.find((coupon) => coupon.id === intent.id);
    if (!target) return;
    previewBus.set({ couponIntent: null });
    const draft = draftOf(target);
    setEditor({ id: target.id, original: draft, draft });
    setErrors({});
    setFormError(null);
    setTab("desconto");
  }, [intent, coupons, canManage, setTab]);

  // O celular ao lado mostra o cupom do editor, como ele vai ficar.
  const draft = editor?.draft ?? null;
  const editingId = editor?.id ?? null;
  useEffect(() => {
    if (!draft) return;
    const minimum = parseMoneyInput(draft.minSubtotal);
    const amount = parseMoneyInput(draft.amountOff);
    previewBus.set({
      couponDraft: {
        id: editingId,
        active: true,
        code: normalizeCouponCode(draft.code),
        type: draft.type,
        percentOff: Number(draft.percentOff) || null,
        amountOffCents: amount.ok ? amount.cents : null,
        minSubtotalCents: minimum.ok ? minimum.cents : 0,
        isPublic: draft.isPublic,
        isWelcome: draft.isWelcome,
        firstOrderOnly: draft.firstOrderOnly,
        headline: draft.headline.trim() || null,
        description: draft.description.trim() || null,
        appliesToPickup: draft.appliesToPickup,
        appliesToDelivery: draft.appliesToDelivery,
      },
    });
    return () => previewBus.set({ couponDraft: null });
  }, [draft, editingId]);

  function change(patch: Partial<Draft>) {
    setEditor((current) =>
      current ? { ...current, draft: { ...current.draft, ...patch } } : current,
    );
    setFormError(null);
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(patch) as (keyof Draft)[]) delete next[key];
      return next;
    });
  }

  function validate(value: Draft): FieldErrors {
    const found: FieldErrors = {};
    const required = t("storefrontV5.panels.cupons.errors.required");
    if (!normalizeCouponCode(value.code)) found.code = required;
    const field = couponValueField(value.type);
    if (field === "percentOff") {
      const percent = Number(value.percentOff);
      if (!/^\d+$/.test(value.percentOff.trim()) || percent < 1 || percent > 100)
        found.percentOff = t("settings.coupons.errors.PERCENT_OUT_OF_RANGE");
    }
    if (field === "amountOffCents") {
      const parsed = parseMoneyInput(value.amountOff);
      if (!parsed.ok || parsed.cents <= 0)
        found.amountOff = t("settings.coupons.errors.AMOUNT_REQUIRED");
    }
    if (value.minSubtotal.trim() && !parseMoneyInput(value.minSubtotal).ok)
      found.minSubtotal = t("settings.coupons.errors.MIN_SUBTOTAL_OUT_OF_RANGE");
    if (!nonNegativeInt(value.maxRedemptions))
      found.maxRedemptions = t("storefrontV5.panels.cupons.errors.integer");
    if (!nonNegativeInt(value.maxRedemptionsPerPhone))
      found.maxRedemptionsPerPhone = t(
        "storefrontV5.panels.cupons.errors.integer",
      );
    if (!couponReachesSomeone(value))
      found.appliesToDelivery = t("settings.coupons.errors.NO_FULFILLMENT");
    if (
      value.startsAt &&
      value.endsAt &&
      new Date(value.endsAt) <= new Date(value.startsAt)
    )
      found.endsAt = t("settings.coupons.errors.WINDOW_INVERTED");
    if (value.isPublic) {
      if (!value.headline.trim())
        found.headline = t("storefrontV5.panels.cupons.errors.publicHeadline");
      if (!value.endsAt)
        found.endsAt = t("storefrontV5.panels.cupons.errors.publicEnd");
      if (!(Number(value.maxRedemptions) > 0))
        found.maxRedemptions = t("storefrontV5.panels.cupons.errors.publicCap");
      if (!(Number(value.maxRedemptionsPerPhone) >= 1))
        found.maxRedemptionsPerPhone = t(
          "storefrontV5.panels.cupons.errors.publicPerPhone",
        );
    }
    return found;
  }

  async function submit() {
    if (!editor) return;
    const value = editor.draft;
    const found = validate(value);
    if (Object.keys(found).length) {
      setErrors(found);
      setFormError(t("storefrontV5.panels.cupons.errors.fix"));
      const first = (Object.keys(found) as (keyof Draft)[])[0];
      setTab(FIELD_TAB[first]);
      return;
    }
    const body: CouponInput = {
      code: normalizeCouponCode(value.code),
      type: value.type,
      appliesToPickup: value.appliesToPickup,
      appliesToDelivery: value.appliesToDelivery,
      isPublic: value.isPublic,
      brandId: value.brandId,
      isWelcome: value.isWelcome,
      firstOrderOnly: value.firstOrderOnly,
      headline: value.headline.trim() || null,
      description: value.description.trim() || null,
      startsAt: dateOutput(value.startsAt),
      endsAt: dateOutput(value.endsAt),
    };
    const field = couponValueField(value.type);
    if (field === "percentOff") body.percentOff = Number(value.percentOff);
    if (field === "amountOffCents") {
      const parsed = parseMoneyInput(value.amountOff);
      if (parsed.ok) body.amountOffCents = parsed.cents;
    }
    if (value.minSubtotal.trim()) {
      const parsed = parseMoneyInput(value.minSubtotal);
      if (parsed.ok) body.minSubtotalCents = parsed.cents;
    } else body.minSubtotalCents = 0;
    if (value.maxRedemptions.trim())
      body.maxRedemptions = Number(value.maxRedemptions);
    if (value.maxRedemptionsPerPhone.trim())
      body.maxRedemptionsPerPhone = Number(value.maxRedemptionsPerPhone);
    const id = editor.id;
    // `couponBodyForType` remove o valor do tipo ERRADO: sem isso, trocar o
    // tipo deixaria o campo antigo no corpo e o servidor recusaria com
    // VALUE_NOT_FOR_TYPE sobre um campo que a tela nao mostra.
    const sent = couponBodyForType(body) as CouponInput;
    const result = await command.run(
      `coupon:${id ?? "new"}:${JSON.stringify(sent)}`,
      (token, options) =>
        id
          ? admin.updateCoupon(token, id, sent, options)
          : admin.createCoupon(token, sent, options),
    );
    if (!result) return;
    setSaved({ id: result.id, at: Date.now() });
    closeEditor();
    refresh();
  }

  async function setActive(coupon: CouponSummary, active: boolean) {
    setFailedId(null);
    const result = await command.run(
      `coupon:active:${coupon.id}:${active}`,
      (token, options) =>
        admin.setCouponActive(token, coupon.id, active, options),
    );
    setConfirm(null);
    if (result) {
      setSaved({ id: coupon.id, at: Date.now() });
      refresh();
    } else setFailedId(coupon.id);
  }

  async function endNow(coupon: CouponSummary) {
    setFailedId(null);
    const result = await command.run(
      `coupon:end:${coupon.id}:${coupon.usage.redeemed}`,
      (token, options) =>
        admin.updateCoupon(
          token,
          coupon.id,
          { maxRedemptions: coupon.usage.redeemed },
          options,
        ),
    );
    setConfirm(null);
    if (result) {
      setSaved({ id: coupon.id, at: Date.now() });
      refresh();
    } else setFailedId(coupon.id);
  }

  usePanelChrome(
    editor
      ? {
          tabs: EDITOR_TABS,
          heading: {
            title:
              normalizeCouponCode(editor.draft.code) ||
              t("storefrontV5.panels.cupons.editor.newTitle"),
            back: {
              label: t("storefrontV5.panels.cupons.editor.back"),
              onBack: () => (dirty ? setLeaving(true) : closeEditor()),
            },
          },
          footer: {
            mode: "draft",
            label: t("storefrontV5.panels.cupons.editor.save"),
            dirty,
            saving: command.busy,
            error: formError ?? command.error,
            canSave: !command.blocked,
            onSave: () => void submit(),
            onDiscard: () => {
              setEditor((current) =>
                current ? { ...current, draft: current.original } : current,
              );
              setErrors({});
              setFormError(null);
              setLeaving(false);
            },
          },
        }
      : {
          tabs: LIST_TABS,
          footer: {
            mode: "list",
            hint: t("storefrontV5.panels.cupons.listHint"),
          },
        },
  );

  if (!canManage)
    return (
      <PanelNote tone="info">
        {t("storefrontV5.panels.cupons.permission")}
      </PanelNote>
    );

  const wallNote =
    wall === "BLOCKED" ? (
      <PanelNote tone="bad" role="status">
        <p>
          <strong>{t("settings.coupons.wall.blockedTitle")}</strong>
          {t("settings.coupons.wall.blocked")}
        </p>
      </PanelNote>
    ) : null;

  if (editor) {
    const value = editor.draft;
    const valueField = couponValueField(value.type);
    const code = normalizeCouponCode(value.code);
    const publicRules = [
      ["headline", Boolean(value.headline.trim())],
      ["endsAt", Boolean(value.endsAt)],
      ["cap", Number(value.maxRedemptions) > 0],
      ["perPhone", Number(value.maxRedemptionsPerPhone) >= 1],
    ] as const;
    return (
      <div className="sfk-editor" data-coupon-editor={editor.id ?? "new"}>
        {leaving ? (
          <KConfirm
            title={t("storefrontV5.panels.cupons.editor.leaveTitle")}
            confirmLabel={t("storefrontV5.panels.cupons.editor.leaveConfirm")}
            keepLabel={t("storefrontV5.panels.cupons.editor.leaveKeep")}
            onConfirm={closeEditor}
            onKeep={() => setLeaving(false)}
          />
        ) : null}
        <KTab tab="desconto">
          <KField
            field="code"
            label={t("settings.coupons.field.code")}
            value={value.code}
            maxLength={64}
            counter
            mono
            required
            placeholder={t("settings.coupons.field.codePlaceholder")}
            error={errors.code}
            hint={
              code
                ? t("settings.coupons.field.codePreview", { code })
                : t("storefrontV5.panels.cupons.editor.codeHint")
            }
            onChange={(code) => change({ code })}
          />
          <KSeg
            label={t("settings.coupons.field.type")}
            value={value.type}
            onChange={(type) => change({ type })}
            options={[
              {
                value: "PERCENT",
                label: t("storefrontV5.panels.cupons.editor.typePERCENT"),
                icon: <BadgePercent size={16} aria-hidden="true" />,
              },
              {
                value: "FIXED",
                label: t("storefrontV5.panels.cupons.editor.typeFIXED"),
                icon: <Banknote size={16} aria-hidden="true" />,
              },
              {
                value: "FREE_SHIPPING",
                label: t("storefrontV5.panels.cupons.editor.typeFREE_SHIPPING"),
                icon: <Truck size={16} aria-hidden="true" />,
              },
            ]}
          />
          <div className="sfk-row2">
            {valueField === "percentOff" ? (
              <KField
                field="percentOff"
                label={t("storefrontV5.panels.cupons.editor.discount")}
                value={value.percentOff}
                inputMode="numeric"
                mono
                suffix="%"
                error={errors.percentOff}
                onChange={(percentOff) => change({ percentOff })}
              />
            ) : valueField === "amountOffCents" ? (
              <KField
                field="amountOff"
                label={t("storefrontV5.panels.cupons.editor.discount")}
                value={value.amountOff}
                inputMode="decimal"
                placeholder={formatCurrency(0)}
                mono
                error={errors.amountOff}
                onChange={(amountOff) => change({ amountOff })}
              />
            ) : (
              <p className="sfk-f__hint sfk-center">
                {t("storefrontV5.panels.cupons.editor.shippingHint")}
              </p>
            )}
            <KField
              field="minSubtotal"
              label={t("settings.coupons.field.minSubtotal")}
              value={value.minSubtotal}
              inputMode="decimal"
              mono
              placeholder={t("settings.coupons.field.noFloor")}
              hint={t("storefrontV5.panels.cupons.editor.minHint")}
              error={errors.minSubtotal}
              onChange={(minSubtotal) => change({ minSubtotal })}
            />
          </div>
        </KTab>
        <KTab tab="quem">
          <SwitchRow
            field="firstOrderOnly"
            label={t("storefrontV5.panels.cupons.editor.firstOrderOnly")}
            hint={t(
              value.firstOrderOnly
                ? "storefrontV5.panels.cupons.editor.firstOrderOn"
                : "storefrontV5.panels.cupons.editor.firstOrderOff",
            )}
            checked={value.firstOrderOnly}
            onChange={(firstOrderOnly) =>
              change({
                firstOrderOnly,
                isWelcome: firstOrderOnly && value.isWelcome,
              })
            }
          />
          {value.firstOrderOnly ? (
            <PanelNote tone="info" icon={<PartyPopper size={16} />}>
              {
                // A frase da "mesma internet" so aparece quando a API ve o IP
                // de verdade do cliente (contrato c3): com o IP do proxy ela
                // seria falsa, e e exatamente o erro que confundiu o dono.
                t(
                  ipTrusted
                    ? "storefrontV5.admin.firstOrderWarning"
                    : "storefrontV5.welcome.firstOrderWarningNoIp",
                )
              }
            </PanelNote>
          ) : null}
          <div className="sfk-row2">
            <KField
              field="maxRedemptionsPerPhone"
              label={t("settings.coupons.field.perPhone")}
              value={value.maxRedemptionsPerPhone}
              inputMode="numeric"
              mono
              placeholder="1"
              suffix={t("storefrontV5.panels.cupons.editor.times")}
              error={errors.maxRedemptionsPerPhone}
              hint={
                // O DEFAULT QUE SURPREENDE: sem tocar no campo, a promocao vale
                // uma vez por telefone — "primeira compra com desconto".
                couponLimitsToFirstPurchase({
                  maxRedemptionsPerPhone: value.maxRedemptionsPerPhone.trim()
                    ? Number(value.maxRedemptionsPerPhone)
                    : 1,
                }) && !value.firstOrderOnly
                  ? t("settings.coupons.field.perPhoneWarning")
                  : t("storefrontV5.panels.cupons.editor.perPhoneHint")
              }
              onChange={(maxRedemptionsPerPhone) =>
                change({ maxRedemptionsPerPhone })
              }
            />
            <KField
              field="maxRedemptions"
              label={t("settings.coupons.field.maxRedemptions")}
              value={value.maxRedemptions}
              inputMode="numeric"
              mono
              placeholder="0"
              hint={t("storefrontV5.panels.cupons.editor.capHint")}
              error={errors.maxRedemptions}
              onChange={(maxRedemptions) => change({ maxRedemptions })}
            />
          </div>
          <div className="sfk-row2">
            <SwitchRow
              field="appliesToPickup"
              label={t("settings.coupons.field.pickup")}
              checked={value.appliesToPickup}
              onChange={(appliesToPickup) => change({ appliesToPickup })}
            />
            <SwitchRow
              field="appliesToDelivery"
              label={t("settings.coupons.field.delivery")}
              checked={value.appliesToDelivery}
              onChange={(appliesToDelivery) => change({ appliesToDelivery })}
            />
          </div>
          {errors.appliesToDelivery ? (
            <p className="sfk-f__err" role="alert">
              {errors.appliesToDelivery}
            </p>
          ) : (
            <p className="sfk-f__hint">
              {t("storefrontV5.panels.cupons.editor.tableHint")}
            </p>
          )}
        </KTab>
        <KTab tab="vitrine">
          {value.isWelcome ? null : (
            <BrandScopeField
              value={value.brandId}
              none={t("storefrontV5.ops.marcas.scopeAll")}
              onChange={(brandId) => change({ brandId })}
            />
          )}
          <SwitchRow
            field="isPublic"
            label={t("storefrontV5.panels.cupons.editor.isPublic")}
            hint={t(
              value.isPublic
                ? "storefrontV5.panels.cupons.editor.isPublicOn"
                : "storefrontV5.panels.cupons.editor.isPublicOff",
            )}
            checked={value.isPublic}
            onChange={(isPublic) =>
              change({ isPublic, isWelcome: isPublic && value.isWelcome })
            }
          />
          <SwitchRow
            field="isWelcome"
            label={t("storefrontV5.panels.cupons.editor.isWelcome")}
            hint={t(
              value.isWelcome
                ? "storefrontV5.panels.cupons.editor.isWelcomeOn"
                : "storefrontV5.panels.cupons.editor.isWelcomeOff",
            )}
            checked={value.isWelcome}
            onChange={(isWelcome) =>
              change({
                isWelcome,
                // O presente tem uma vaga por filial: vale em todas as lojas.
                brandId: isWelcome ? null : value.brandId,
                isPublic: isWelcome || value.isPublic,
                firstOrderOnly: isWelcome || value.firstOrderOnly,
                maxRedemptionsPerPhone:
                  isWelcome && !value.maxRedemptionsPerPhone.trim()
                    ? "1"
                    : value.maxRedemptionsPerPhone,
              })
            }
          />
          <KField
            field="headline"
            label={t("storefrontV5.panels.cupons.editor.headline")}
            value={value.headline}
            maxLength={48}
            counter
            phone="couponHeadline"
            required={value.isPublic}
            placeholder={t("storefrontV5.panels.cupons.editor.headlinePlaceholder")}
            error={errors.headline}
            onChange={(headline) => change({ headline })}
          />
          <KField
            field="description"
            label={t("storefrontV5.panels.cupons.editor.description")}
            value={value.description}
            maxLength={120}
            counter
            phone="couponDescription"
            placeholder={t(
              "storefrontV5.panels.cupons.editor.descriptionPlaceholder",
            )}
            onChange={(description) => change({ description })}
          />
          {value.isPublic ? (
            <ul
              className="sfk-reqs"
              aria-label={t("storefrontV5.panels.cupons.editor.publicRules")}
            >
              {publicRules.map(([rule, ok]) => (
                <li
                  key={rule}
                  className={`sfx-pill ${ok ? "sfx-pill--ok" : "sfx-pill--warn"}`}
                >
                  {t(`storefrontV5.panels.cupons.editor.rule.${rule}`)}
                  <span className="sfk-sr">
                    {t(
                      ok
                        ? "storefrontV5.panels.cupons.editor.ruleOk"
                        : "storefrontV5.panels.cupons.editor.ruleMissing",
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </KTab>
        <KTab tab="quando">
          <div className="sfk-row2">
            <KField
              field="startsAt"
              type="datetime-local"
              label={t("storefrontV5.panels.cupons.editor.startsAt")}
              value={value.startsAt}
              onChange={(startsAt) => change({ startsAt })}
            />
            <KField
              field="endsAt"
              type="datetime-local"
              label={t("storefrontV5.panels.cupons.editor.endsAt")}
              value={value.endsAt}
              required={value.isPublic}
              error={errors.endsAt}
              onChange={(endsAt) => change({ endsAt })}
            />
          </div>
          <p className="sfk-f__hint">
            {t("storefrontV5.panels.cupons.editor.whenHint")}
          </p>
        </KTab>
        {host ? null : (
          // Fora da gaveta (o bloco montado sozinho) nao ha rodape: os
          // botoes ficam no proprio editor, com o mesmo erro e o mesmo rotulo.
          <div className="sfk-inline-actions">
            {formError ?? command.error ? (
              <p className="sfk-f__err" role="alert">
                {formError ?? command.error}
              </p>
            ) : null}
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              disabled={command.busy}
              onClick={closeEditor}
            >
              {t("storefrontV5.panels.cupons.editor.back")}
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--primary"
              disabled={!dirty || command.busy}
              onClick={() => void submit()}
            >
              {t("storefrontV5.panels.cupons.editor.save")}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <KTab tab="lista">
        {wallNote}
        <div className="sfk-listhead">
          <div
            className="sfk-fpills"
            role="group"
            aria-label={t("storefrontV5.panels.cupons.filterLabel")}
          >
            {(["all", "active", "paused", "scheduled", "ended"] as const).map(
              (value) => (
                <button
                  key={value}
                  type="button"
                  className="sfk-fpill"
                  aria-pressed={filter === value}
                  onClick={() => {
                    setFilter(value);
                    setPage(0);
                  }}
                >
                  {t(`storefrontV5.panels.cupons.filter.${value}`)}
                  <span>{groups[value].length}</span>
                </button>
              ),
            )}
          </div>
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            disabled={command.busy}
            onClick={() =>
              openEditor(null, {
                ...EMPTY_DRAFT,
                brandId: realBrandId(activeBrandId),
              })
            }
          >
            <Plus size={16} aria-hidden="true" />
            {t("storefrontV5.panels.cupons.new")}
          </button>
        </div>
        {list.isLoading ? (
          <p className="sfx-phint" role="status">
            {t("settings.coupons.loading")}
          </p>
        ) : list.isError ? (
          <PanelNote tone="bad" role="alert">
            <p>{t("storefrontV5.panels.cupons.loadFailed")}</p>
            <button
              type="button"
              className="sfx-linkbtn"
              onClick={() => void list.refetch()}
            >
              {t("settings.coupons.reload")}
            </button>
          </PanelNote>
        ) : pageItems.length === 0 ? (
          <div className="sfk-empty" role="status">
            <b>
              {t(
                coupons.length
                  ? "storefrontV5.panels.cupons.emptyFilter"
                  : "storefrontV5.panels.cupons.empty",
              )}
            </b>
            {coupons.length ? null : (
              <span>{t("storefrontV5.panels.cupons.emptyHint")}</span>
            )}
          </div>
        ) : (
          <ul className="sfk-cpns">
            {pageItems.map((coupon) => (
              <CouponRow
                key={coupon.id}
                coupon={coupon}
                busy={command.busy}
                confirm={confirm?.id === coupon.id ? confirm.kind : null}
                error={failedId === coupon.id ? command.error : null}
                savedAt={saved?.id === coupon.id ? saved.at : null}
                onEdit={() => openEditor(coupon.id, draftOf(coupon))}
                onAsk={(kind) => {
                  setFailedId(null);
                  setConfirm({ kind, id: coupon.id });
                }}
                onKeep={() => setConfirm(null)}
                onResume={() => void setActive(coupon, true)}
                onPause={() => void setActive(coupon, false)}
                onEnd={() => void endNow(coupon)}
              />
            ))}
          </ul>
        )}
        {shown.length > PAGE ? (
          <KPager
            text={t("storefrontV5.panels.cupons.pager", {
              from: page * PAGE + 1,
              to: Math.min(shown.length, page * PAGE + PAGE),
              total: shown.length,
            })}
            canPrev={page > 0}
            canNext={(page + 1) * PAGE < shown.length}
            onPrev={() => setPage((value) => value - 1)}
            onNext={() => setPage((value) => value + 1)}
            prevLabel={t("storefrontV5.panels.cupons.prev")}
            nextLabel={t("storefrontV5.panels.cupons.next")}
          />
        ) : null}
      </KTab>
      <KTab tab="uso">
        <p className="sfx-phint">{t("storefrontV5.panels.cupons.use.intro")}</p>
        {coupons.length === 0 ? (
          <div className="sfk-empty" role="status">
            <b>{t("storefrontV5.panels.cupons.empty")}</b>
          </div>
        ) : (
          <ul className="sfk-uses">
            {coupons
              .slice(usePage * USE_PAGE, usePage * USE_PAGE + USE_PAGE)
              .map((coupon) => (
                <CouponUseRow
                  key={coupon.id}
                  coupon={coupon}
                  token={token}
                  identity={command.identity}
                  open={openUse === coupon.id}
                  onToggle={() =>
                    setOpenUse((current) =>
                      current === coupon.id ? null : coupon.id,
                    )
                  }
                />
              ))}
          </ul>
        )}
        {coupons.length > USE_PAGE ? (
          <KPager
            text={t("storefrontV5.panels.cupons.pager", {
              from: usePage * USE_PAGE + 1,
              to: Math.min(coupons.length, usePage * USE_PAGE + USE_PAGE),
              total: coupons.length,
            })}
            canPrev={usePage > 0}
            canNext={(usePage + 1) * USE_PAGE < coupons.length}
            onPrev={() => setUsePage((value) => value - 1)}
            onNext={() => setUsePage((value) => value + 1)}
            prevLabel={t("storefrontV5.panels.cupons.prev")}
            nextLabel={t("storefrontV5.panels.cupons.next")}
          />
        ) : null}
      </KTab>
    </>
  );
}

/** O bloco do valor ("30% OFF", "R$ 15 OFF", caminhao "FRETE"). */
function CouponOffBlock({ coupon }: { coupon: CouponSummary }) {
  const { t } = useTranslation();
  const off = couponOff(coupon);
  return (
    <span className="sfk-cpn__off" aria-hidden="true">
      {off.kind === "percent" ? (
        `${off.value}%`
      ) : off.kind === "amount" ? (
        shortMoney(off.cents)
      ) : (
        <Truck size={20} aria-hidden="true" />
      )}
      <small>
        {t(
          off.kind === "shipping"
            ? "storefrontV5.panels.cupons.offShipping"
            : "storefrontV5.panels.cupons.off",
        )}
      </small>
    </span>
  );
}

function CouponRow({
  coupon,
  busy,
  confirm,
  error,
  savedAt,
  onEdit,
  onAsk,
  onKeep,
  onResume,
  onPause,
  onEnd,
}: {
  coupon: CouponSummary;
  busy: boolean;
  confirm: "pause" | "end" | null;
  error: string | null;
  savedAt: number | null;
  onEdit: () => void;
  onAsk: (kind: "pause" | "end") => void;
  onKeep: () => void;
  onResume: () => void;
  onPause: () => void;
  onEnd: () => void;
}) {
  const { t } = useTranslation();
  const brands = useContext(StorefrontEngineContext)?.brands ?? [];
  const exhausted = couponExhausted(coupon);
  const group = filterOf(coupon);
  const tone =
    group === "active"
      ? "ok"
      : group === "paused"
        ? "warn"
        : group === "scheduled"
          ? "info"
          : "off";
  const status = exhausted
    ? t("storefrontV5.panels.cupons.exhausted")
    : t(`settings.coupons.status.${coupon.status}`);
  const usage =
    coupon.usage.cap > 0
      ? t("storefrontV5.panels.cupons.usageCap", {
          used: coupon.usage.redeemed,
          cap: coupon.usage.cap,
        })
      : t("storefrontV5.panels.cupons.usageFree", {
          count: coupon.usage.redeemed,
        });
  if (confirm === "end")
    return (
      <li>
        <KConfirm
          title={t("storefrontV5.panels.cupons.endTitle", { code: coupon.code })}
          body={t("storefrontV5.panels.cupons.endBody", {
            used: coupon.usage.redeemed,
          })}
          confirmLabel={t("settings.coupons.endNow")}
          keepLabel={t("storefrontV5.panels.cupons.keep")}
          busy={busy}
          onConfirm={onEnd}
          onKeep={onKeep}
        />
      </li>
    );
  if (confirm === "pause")
    return (
      <li>
        <KConfirm
          tone="warn"
          title={t("storefrontV5.panels.cupons.pauseTitle", {
            code: coupon.code,
          })}
          body={
            brands.length > 0 && !coupon.brandId
              ? t("shell.brand.couponPauseAll")
              : t(
                  coupon.isWelcome
                    ? "storefrontV5.panels.cupons.pauseWelcomeBody"
                    : "storefrontV5.panels.cupons.pauseBody",
                )
          }
          confirmLabel={t("settings.coupons.pause")}
          keepLabel={t("storefrontV5.panels.cupons.keep")}
          busy={busy}
          onConfirm={onPause}
          onKeep={onKeep}
        />
      </li>
    );
  return (
    <li className={`sfk-cpn is-${tone}`} data-coupon={coupon.code}>
      <CouponOffBlock coupon={coupon} />
      <span className="sfk-cpn__t">
        <span className="sfk-cpn__code">
          <b>{coupon.code}</b>
          {coupon.isWelcome ? (
            <span className="sfx-pill sfk-pill--brand">
              <PartyPopper size={13} aria-hidden="true" />
              {t("storefrontV5.panels.cupons.welcomeBadge")}
            </span>
          ) : null}
          {brands.length > 0 ? (
            <span className="sfx-pill">
              {coupon.brandId
                ? brands.find((brand) => brand.id === coupon.brandId)?.name
                : t("shell.brand.couponAll")}
            </span>
          ) : null}
        </span>
        <small>
          {[
            coupon.minSubtotalCents > 0
              ? t("storefrontV5.panels.cupons.from", {
                  value: formatCurrency(coupon.minSubtotalCents),
                })
              : t("storefrontV5.panels.cupons.noMinimum"),
            usage,
            t(
              coupon.isPublic
                ? "storefrontV5.panels.cupons.public"
                : "storefrontV5.panels.cupons.codeOnly",
            ),
          ].join(" · ")}
        </small>
        {error ? (
          <small className="sfk-err" role="alert">
            {error}
          </small>
        ) : null}
      </span>
      <span className="sfk-cpn__r">
        {savedAt ? (
          <span className="sfx-st sfx-st--saved" role="status">
            {t("storefrontV5.panels.cupons.savedAt", {
              time: formatTime(new Date(savedAt)),
            })}
          </span>
        ) : (
          <span className={`sfx-pill sfx-pill--${tone}`}>{status}</span>
        )}
        <span className="sfk-cpn__acts">
          <button
            type="button"
            className="sfx-btn sfx-btn--ghost"
            disabled={busy}
            onClick={onEdit}
          >
            {t("storefrontV5.panels.cupons.edit")}
          </button>
          {coupon.active ? (
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              disabled={busy}
              onClick={() => onAsk("pause")}
            >
              {t("settings.coupons.pause")}
            </button>
          ) : (
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              disabled={busy}
              onClick={onResume}
            >
              {t("settings.coupons.resume")}
            </button>
          )}
          {coupon.active && !exhausted && coupon.usage.redeemed > 0 ? (
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost sfx-btn--icon"
              disabled={busy}
              aria-label={t("storefrontV5.panels.cupons.endLabel", {
                code: coupon.code,
              })}
              title={t("settings.coupons.endNowHint")}
              onClick={() => onAsk("end")}
            >
              <X size={18} aria-hidden="true" />
            </button>
          ) : null}
        </span>
      </span>
    </li>
  );
}

/**
 * O CONSUMO DE UMA PROMOCAO: contador, livro, ultimo uso e as recusas reais
 * por motivo (contrato c4). Sob demanda — sao tres leituras por cupom no
 * servidor, e abrir a aba Uso nao deveria custar isso por promocao cadastrada.
 *
 * `redeemedCount` (a coluna que o CAS incrementa) e `ledger` (as linhas de
 * resgate) precisam bater; esta e a unica tela do produto onde os dois se
 * encontram.
 */
function CouponUseRow({
  coupon,
  token,
  identity,
  open,
  onToggle,
}: {
  coupon: CouponSummary;
  token: string | null;
  identity: string;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const detail = useQuery({
    queryKey: ["storefront-coupon", identity, coupon.id],
    queryFn: ({ signal }) =>
      admin.coupon(token as string, coupon.id, { signal }),
    enabled: open && Boolean(token),
  });
  const refusals = useCouponRefusals(token, coupon.id, open);
  const mismatch = couponLedgerMismatch(detail.data);
  const reasons = COUPON_REFUSAL_REASONS.filter(
    (reason) => (refusals.data?.byReason?.[reason] ?? 0) > 0,
  );
  const panelId = `sfk-use-${coupon.id}`;
  return (
    <li className="sfk-use">
      <button
        type="button"
        className="sfk-use__head"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="sfk-use__t">
          <b>{coupon.code}</b>
          <small>
            {coupon.usage.cap > 0
              ? t("storefrontV5.panels.cupons.usageCap", {
                  used: coupon.usage.redeemed,
                  cap: coupon.usage.cap,
                })
              : t("storefrontV5.panels.cupons.usageFree", {
                  count: coupon.usage.redeemed,
                })}
            {coupon.endsAt
              ? ` · ${t("storefrontV5.panels.cupons.until", {
                  date: formatDayMonth(coupon.endsAt),
                })}`
              : ""}
          </small>
        </span>
        <KMeter
          used={coupon.usage.redeemed}
          cap={coupon.usage.cap}
          label={t("storefrontV5.panels.cupons.meter", { code: coupon.code })}
        />
        <ChevronDown
          size={18}
          aria-hidden="true"
          className={open ? "sfk-rot" : undefined}
        />
      </button>
      {open ? (
        <div className="sfk-use__body" id={panelId}>
          {detail.isLoading ? (
            <p className="sfx-phint" role="status">
              {t("settings.coupons.loading")}
            </p>
          ) : detail.isError ? (
            <p className="sfx-phint sfx-phint--bad" role="alert">
              {t("settings.coupons.errors.unknown")}
            </p>
          ) : detail.data ? (
            <ul className="sfk-kv">
              <li>
                <span>{t("storefrontV5.panels.cupons.use.ledger")}</span>
                <b>
                  {t("settings.coupons.ledger", {
                    count: detail.data.usage.ledger,
                  })}
                </b>
              </li>
              <li>
                <span>{t("storefrontV5.panels.cupons.use.last")}</span>
                <b>
                  {detail.data.usage.lastRedeemedAt
                    ? formatDateTime(detail.data.usage.lastRedeemedAt)
                    : t("settings.coupons.neverRedeemed")}
                </b>
              </li>
              <li>
                <span>{t("storefrontV5.panels.cupons.use.check")}</span>
                {mismatch ? (
                  <b className="sfk-err" role="alert">
                    {t("settings.coupons.ledgerMismatch", {
                      counter: detail.data.usage.redeemed,
                      ledger: detail.data.usage.ledger,
                    })}
                  </b>
                ) : (
                  <b className="sfk-ok">
                    {t("storefrontV5.panels.cupons.use.matches")}
                  </b>
                )}
              </li>
            </ul>
          ) : null}
          <div className="sfk-refusals">
            <p className="sfk-refusals__h">
              <Eye size={15} aria-hidden="true" />
              {t("storefrontV5.panels.cupons.use.refusalsTitle", {
                days: refusals.data?.days ?? 7,
              })}
            </p>
            {refusals.isLoading ? (
              <p className="sfx-phint" role="status">
                {t("settings.coupons.loading")}
              </p>
            ) : refusals.isError ? (
              <p className="sfx-phint">
                {t("storefrontV5.panels.cupons.use.refusalsUnavailable")}
              </p>
            ) : refusals.data && refusals.data.total === 0 ? (
              <p className="sfx-phint">
                {t("storefrontV5.panels.cupons.use.refusalsNone")}
              </p>
            ) : refusals.data ? (
              <ul className="sfk-kv">
                {reasons.map((reason) => (
                  <li key={reason}>
                    <span>{t(`storefrontV5.welcome.refusal.${reason}`)}</span>
                    <b>{refusals.data.byReason[reason]}</b>
                  </li>
                ))}
                <li className="sfk-kv__total">
                  <span>{t("storefrontV5.panels.cupons.use.refusalsTotal")}</span>
                  <b>{refusals.data.total}</b>
                </li>
              </ul>
            ) : null}
            <p className="sfk-f__hint">
              {t("storefrontV5.panels.cupons.use.refusalsNote")}
            </p>
          </div>
        </div>
      ) : null}
    </li>
  );
}
