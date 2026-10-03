import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ChevronLeft,
  Lock,
  Plus,
  Search,
  Star,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  apiFetch,
  type Product,
  type StorefrontLoyalty,
  type StorefrontLoyaltyInput,
  type StorefrontLoyaltyRewardInput,
} from "../../lib/api";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import { useStorefrontCommand } from "./storefront-admin-command";
import { KConfirm, KField, KPager } from "./storefront/clients-kit";
import {
  useChromeRelay,
  type ChromeReport,
} from "./storefront/footer-relay";
import { PanelNote, SwitchRow } from "./storefront/panel-kit";
import { previewBus } from "./storefront/preview-bus";

/*
 * CLUBE DE PONTOS (K3-K4, SPEC §3.1): Programa, Niveis e Recompensas.
 *
 * O Clube e da REDE: le e grava so quem administra a rede (`tenant.manage`),
 * e sem essa permissao o bloco nem consulta o servidor. Os pontos nascem em
 * pedidos entregues; ativar exige a conta do cliente funcionando
 * (`customerLoginResolved`), e o interruptor diz isso em vez de falhar no
 * servidor.
 *
 * TRES OBJETOS COMPOSTOS, TRES BOTOES. Programa (a frase com lacunas, captura
 * 45), Niveis (a escada, captura 59) e cada Recompensa salvam pelo proprio
 * "Salvar ‹objeto›" no rodape da gaveta (`useChromeRelay`); nada grava ao sair
 * de um campo. O programa e os niveis vao no MESMO `PUT /v1/storefront/loyalty`
 * (o servidor recebe o programa inteiro): salvar os niveis manda o programa
 * GRAVADO, e salvar o programa manda os niveis GRAVADOS — um rascunho de uma
 * aba nunca vaza para a outra.
 *
 * Com `part`, uma aba so; sem `part` (o bloco montado sozinho), as tres
 * empilhadas, com os botoes no proprio bloco.
 */

type Part = "program" | "levels" | "rewards";
type Props = {
  token: string | null;
  canManageNetwork: boolean;
  canViewCatalog: boolean;
  storageConfigured: boolean;
  part?: Part;
  /** Relato do rodape para a gaveta; sem ele, os botoes ficam no bloco. */
  report?: ChromeReport;
};

const PROGRAM_LIMITS = {
  pointsPerReal: [1, 100],
  ratingBonusPoints: [0, 1000],
  maxPointsPerDay: [1, 100000],
  pointsExpireMonths: [0, 36],
} as const;
type ProgramNumber = keyof typeof PROGRAM_LIMITS;
type ProgramDraft = {
  enabled: boolean;
  name: string;
} & Record<ProgramNumber, string>;

const LEVEL_MARKS = ["🌊", "🌀", "⭐", "💎", "👑"];
const REWARD_PAGE = 5;

function programDraftOf(data: StorefrontLoyalty): ProgramDraft {
  return {
    enabled: data.enabled,
    name: data.name,
    pointsPerReal: String(data.pointsPerReal),
    ratingBonusPoints: String(data.ratingBonusPoints),
    maxPointsPerDay: String(data.maxPointsPerDay),
    pointsExpireMonths: String(data.pointsExpireMonths),
  };
}

/** O programa GRAVADO, no formato do PUT (sem os campos so de leitura). */
function savedProgram(data: StorefrontLoyalty): StorefrontLoyaltyInput {
  return {
    enabled: data.enabled,
    name: data.name,
    pointsPerReal: data.pointsPerReal,
    ratingBonusPoints: data.ratingBonusPoints,
    maxPointsPerDay: data.maxPointsPerDay,
    pointsExpireMonths: data.pointsExpireMonths,
    levels: data.levels.map((level) => ({ ...level })),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function useLoyalty(token: string | null, canManageNetwork: boolean) {
  const command = useStorefrontCommand(token);
  const client = useQueryClient();
  // A mesma chave do motor (`StorefrontPanel`): uma leitura para a aba toda.
  const key = useMemo(
    () => ["storefront-admin", command.identity, "loyalty"],
    [command.identity],
  );
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.loyalty(token as string, { signal }),
    enabled: Boolean(token) && canManageNetwork,
  });
  return { command, client, key, query };
}

export function StorefrontLoyaltyBlock(props: Props) {
  const { t } = useTranslation();
  if (!props.canManageNetwork)
    return (
      <PanelNote tone="info" icon={<Lock size={16} />}>
        {t("storefrontV5.admin.networkOnly")}
      </PanelNote>
    );
  const parts: Part[] = props.part ? [props.part] : ["program", "levels", "rewards"];
  return (
    <div className="sfk-club">
      {parts.map((part) =>
        part === "program" ? (
          <ProgramPart key={part} {...props} />
        ) : part === "levels" ? (
          <LevelsPart key={part} {...props} />
        ) : (
          <RewardsPart key={part} {...props} />
        ),
      )}
    </div>
  );
}

/** Os botoes do proprio bloco, quando nao ha gaveta para leva-los. */
function InlineActions({
  label,
  dirty,
  busy,
  onSave,
  onDiscard,
}: {
  label: string;
  dirty: boolean;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="sfk-inline-actions">
      {dirty ? (
        <button
          type="button"
          className="sfx-btn sfx-btn--ghost"
          disabled={busy}
          onClick={onDiscard}
        >
          {t("storefrontV5.shell.footer.discard")}
        </button>
      ) : null}
      <button
        type="button"
        className="sfx-btn sfx-btn--primary"
        disabled={!dirty || busy}
        onClick={onSave}
      >
        {label}
      </button>
    </div>
  );
}

function ProgramPart({ token, canManageNetwork, report }: Props) {
  const { t } = useTranslation();
  const { command, client, key, query } = useLoyalty(token, canManageNetwork);
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof ProgramDraft, string>>>(
    {},
  );
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const data = query.data;
  const original = useMemo(() => (data ? programDraftOf(data) : null), [data]);
  const value = draft ?? original;
  const dirty = Boolean(draft && original && !same(draft, original));

  // O celular ao lado le o programa como vai ficar (nome e pontos por real).
  useEffect(() => {
    if (!draft || !data) return;
    previewBus.set({
      loyaltyDraft: {
        ...savedProgram(data),
        enabled: draft.enabled,
        name: draft.name.trim() || data.name,
        pointsPerReal: Number(draft.pointsPerReal) || data.pointsPerReal,
        ratingBonusPoints:
          Number(draft.ratingBonusPoints) || data.ratingBonusPoints,
      },
    });
    return () => previewBus.set({ loyaltyDraft: null });
  }, [draft, data]);

  function change(patch: Partial<ProgramDraft>) {
    if (!value) return;
    setDraft({ ...value, ...patch });
    setErrors({});
  }

  async function save() {
    if (!draft || !data) return;
    const found: Partial<Record<keyof ProgramDraft, string>> = {};
    if (!draft.name.trim())
      found.name = t("storefrontV5.panels.clube.program.errors.name");
    for (const field of Object.keys(PROGRAM_LIMITS) as ProgramNumber[]) {
      const [min, max] = PROGRAM_LIMITS[field];
      const number = Number(draft[field]);
      if (!/^\d+$/.test(draft[field].trim()) || number < min || number > max)
        found[field] = t("storefrontV5.panels.clube.program.errors.range", {
          min,
          max,
        });
    }
    if (Object.keys(found).length) {
      setErrors(found);
      return;
    }
    const body: StorefrontLoyaltyInput = {
      ...savedProgram(data),
      enabled: draft.enabled,
      name: draft.name.trim(),
      pointsPerReal: Number(draft.pointsPerReal),
      ratingBonusPoints: Number(draft.ratingBonusPoints),
      maxPointsPerDay: Number(draft.maxPointsPerDay),
      pointsExpireMonths: Number(draft.pointsExpireMonths),
    };
    const result = await command.run(
      `loyalty:${JSON.stringify(body)}`,
      (token, options) => api.updateLoyalty(token, body, options),
    );
    if (!result) return;
    client.setQueryData(key, result);
    setDraft(null);
    setSavedAt(Date.now());
    void client.invalidateQueries({ queryKey: ["storefront-v5-published"] });
  }

  const errorText = Object.values(errors).find(Boolean) ?? command.error;
  useChromeRelay(report, {
    footer: {
      mode: "draft",
      label: t("storefrontV5.panels.clube.program.save"),
      dirty,
      saving: command.busy,
      error: errorText ?? null,
      savedAt,
      onSave: () => void save(),
      onDiscard: () => {
        setDraft(null);
        setErrors({});
      },
    },
  });

  if (query.isError)
    return (
      <PanelNote tone="bad" role="alert">
        <p>{t("storefrontV5.admin.loadFailed")}</p>
        <button
          type="button"
          className="sfx-linkbtn"
          onClick={() => void query.refetch()}
        >
          {t("storefrontV5.admin.retry")}
        </button>
      </PanelNote>
    );
  if (!value || !data)
    return (
      <p className="sfx-phint" role="status">
        {t("storefrontV5.admin.loading")}
      </p>
    );
  const blockedActivation = !data.customerLoginResolved && !value.enabled;
  const blank = (
    field: ProgramNumber,
    label: string,
    width: "s" | "m" = "s",
  ) => (
    <span className={`sfk-blank sfk-blank--${width}`}>
      <input
        value={value[field]}
        inputMode="numeric"
        aria-label={label}
        aria-invalid={errors[field] ? true : undefined}
        disabled={command.busy}
        onChange={(event) => change({ [field]: event.target.value })}
      />
    </span>
  );
  return (
    <section className="sfk-part" data-part="program">
      <SwitchRow
        field="loyaltyEnabled"
        label={t("storefrontV5.panels.clube.program.enabled")}
        hint={t(
          value.enabled
            ? "storefrontV5.panels.clube.program.enabledOn"
            : "storefrontV5.panels.clube.program.enabledOff",
        )}
        checked={value.enabled}
        disabled={command.busy || blockedActivation}
        onChange={(enabled) => change({ enabled })}
      />
      {data.customerLoginResolved ? null : (
        <PanelNote tone={value.enabled ? "warn" : "bad"} icon={<TriangleAlert size={16} />}>
          {t("storefrontV5.admin.verifiedPrerequisite")}
        </PanelNote>
      )}
      <div className="sfk-sentence">
        <p>
          {t("storefrontV5.panels.clube.program.s1a")}{" "}
          <span className="sfk-blank sfk-blank--l">
            <input
              value={value.name}
              maxLength={24}
              aria-label={t("storefrontV5.panels.clube.program.nameLabel")}
              aria-invalid={errors.name ? true : undefined}
              disabled={command.busy}
              onChange={(event) => change({ name: event.target.value })}
            />
          </span>{" "}
          {t("storefrontV5.panels.clube.program.s1b")}{" "}
          {blank("pointsPerReal", t("storefrontV5.admin.pointsPerReal"))}{" "}
          {t("storefrontV5.panels.clube.program.s1c", {
            count: Number(value.pointsPerReal) || 0,
          })}
        </p>
        <p>
          {t("storefrontV5.panels.clube.program.s2a")}{" "}
          {blank(
            "ratingBonusPoints",
            t("storefrontV5.admin.ratingBonusPoints"),
            "m",
          )}{" "}
          {t("storefrontV5.panels.clube.program.s2b")}
        </p>
        <p>
          {t("storefrontV5.panels.clube.program.s3a")}{" "}
          {blank("maxPointsPerDay", t("storefrontV5.admin.maxPointsPerDay"), "m")}{" "}
          {t("storefrontV5.panels.clube.program.s3b")}
        </p>
        <p>
          {t("storefrontV5.panels.clube.program.s4a")}{" "}
          {blank(
            "pointsExpireMonths",
            t("storefrontV5.admin.pointsExpireMonths"),
          )}{" "}
          {t("storefrontV5.panels.clube.program.s4b")}{" "}
          <small>{t("storefrontV5.panels.clube.program.s4c")}</small>
        </p>
      </div>
      {Object.keys(errors).length ? (
        <p className="sfk-f__err" role="alert">
          {errorText}
        </p>
      ) : null}
      <p className="sfk-f__hint sfk-iconline">
        <Lock size={14} aria-hidden="true" />
        {t("storefrontV5.panels.clube.program.network")}
      </p>
      <p className="sfk-f__hint">{t("storefrontV5.admin.loyaltyHint")}</p>
      {report ? null : (
        <InlineActions
          label={t("storefrontV5.panels.clube.program.save")}
          dirty={dirty}
          busy={command.busy}
          onSave={() => void save()}
          onDiscard={() => setDraft(null)}
        />
      )}
    </section>
  );
}

type LevelRow = { name: string; minPoints: string };

function LevelsPart({ token, canManageNetwork, report }: Props) {
  const { t } = useTranslation();
  const { command, client, key, query } = useLoyalty(token, canManageNetwork);
  const [draft, setDraft] = useState<LevelRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const data = query.data;
  const original = useMemo<LevelRow[] | null>(
    () =>
      data
        ? data.levels.map((level) => ({
            name: level.name,
            minPoints: String(level.minPoints),
          }))
        : null,
    [data],
  );
  const rows = draft ?? original ?? [];
  const dirty = Boolean(draft && original && !same(draft, original));

  useEffect(() => {
    if (!draft || !data) return;
    const levels = draft
      .filter((row) => row.name.trim())
      .map((row) => ({
        name: row.name.trim(),
        minPoints: Number(row.minPoints) || 0,
      }));
    previewBus.set({ loyaltyDraft: { ...savedProgram(data), levels } });
    return () => previewBus.set({ loyaltyDraft: null });
  }, [draft, data]);

  function edit(next: LevelRow[]) {
    setDraft(next);
    setError(null);
  }

  async function save() {
    if (!draft || !data) return;
    const levels = draft.map((row) => ({
      name: row.name.trim(),
      minPoints: Number(row.minPoints),
    }));
    if (
      !levels.length ||
      levels.some(
        (level, index) =>
          !level.name ||
          !/^\d+$/.test(draft[index].minPoints.trim()) ||
          (index > 0 && level.minPoints <= levels[index - 1].minPoints),
      )
    ) {
      setError(t("storefrontV5.admin.levelOrder"));
      return;
    }
    const body = { ...savedProgram(data), levels };
    const result = await command.run(
      `loyalty:${JSON.stringify(body)}`,
      (token, options) => api.updateLoyalty(token, body, options),
    );
    if (!result) return;
    client.setQueryData(key, result);
    setDraft(null);
    setSavedAt(Date.now());
    void client.invalidateQueries({ queryKey: ["storefront-v5-published"] });
  }

  useChromeRelay(report, {
    footer: {
      mode: "draft",
      label: t("storefrontV5.panels.clube.levels.save"),
      dirty,
      saving: command.busy,
      error: error ?? command.error,
      savedAt,
      onSave: () => void save(),
      onDiscard: () => {
        setDraft(null);
        setError(null);
      },
    },
  });

  if (!data)
    return (
      <p className="sfx-phint" role="status">
        {t(query.isError ? "storefrontV5.admin.loadFailed" : "storefrontV5.admin.loading")}
      </p>
    );
  const top = Math.max(1, rows.length - 1);
  return (
    <section className="sfk-part" data-part="levels">
      <ol
        className="sfk-ladder"
        aria-label={t("storefrontV5.panels.clube.levels.ladder")}
      >
        {rows.map((row, index) => (
          <li key={index} style={{ "--sfx-k-step": index / top } as CSSProperties}>
            <span className="sfk-ladder__bar" aria-hidden="true">
              {LEVEL_MARKS[index] ?? LEVEL_MARKS[0]}
            </span>
            <b>{row.name || t("storefrontV5.panels.clube.levels.unnamed")}</b>
            <small>
              {t("storefrontV5.panels.clube.levels.points", {
                count: Number(row.minPoints) || 0,
              })}
            </small>
          </li>
        ))}
      </ol>
      <ul className="sfk-levels">
        {rows.map((row, index) => (
          <li key={index}>
            <span className="sfk-levels__mark" aria-hidden="true">
              {LEVEL_MARKS[index] ?? LEVEL_MARKS[0]}
            </span>
            <KField
              className="sfk-f--bare"
              label={t("storefrontV5.panels.clube.levels.nameLabel", {
                n: index + 1,
              })}
              value={row.name}
              maxLength={16}
              disabled={command.busy}
              onChange={(name) =>
                edit(rows.map((item, i) => (i === index ? { ...item, name } : item)))
              }
            />
            <KField
              className="sfk-f--bare"
              label={t("storefrontV5.panels.clube.levels.minLabel", {
                n: index + 1,
              })}
              value={row.minPoints}
              inputMode="numeric"
              mono
              suffix={t("storefrontV5.panels.clube.levels.pts")}
              disabled={command.busy || (index === 0 && row.minPoints === "0")}
              onChange={(minPoints) =>
                edit(
                  rows.map((item, i) =>
                    i === index ? { ...item, minPoints } : item,
                  ),
                )
              }
            />
            {index > 0 ? (
              <button
                type="button"
                className="sfx-btn sfx-btn--ghost sfx-btn--icon"
                aria-label={t("storefrontV5.admin.removeLevel", {
                  name: row.name || index + 1,
                })}
                disabled={command.busy}
                onClick={() => edit(rows.filter((_, i) => i !== index))}
              >
                <Trash2 size={17} aria-hidden="true" />
              </button>
            ) : (
              <span className="sfk-levels__spacer" />
            )}
          </li>
        ))}
      </ul>
      {rows.length < 5 ? (
        <button
          type="button"
          className="sfx-btn sfk-self-start"
          disabled={command.busy}
          onClick={() =>
            edit([
              ...rows,
              {
                name: "",
                minPoints: String(
                  (Number(rows.at(-1)?.minPoints) || 0) + (rows.length ? 500 : 0),
                ),
              },
            ])
          }
        >
          <Plus size={16} aria-hidden="true" />
          {t("storefrontV5.admin.addLevel")}
        </button>
      ) : null}
      {error ? (
        <p className="sfk-f__err" role="alert">
          {error}
        </p>
      ) : null}
      <p className="sfk-f__hint">{t("storefrontV5.panels.clube.levels.hint")}</p>
      {report ? null : (
        <InlineActions
          label={t("storefrontV5.panels.clube.levels.save")}
          dirty={dirty}
          busy={command.busy}
          onSave={() => void save()}
          onDiscard={() => setDraft(null)}
        />
      )}
    </section>
  );
}

const NEW_REWARD: StorefrontLoyaltyRewardInput = {
  name: "",
  productId: "",
  costPoints: 100,
  emoji: null,
  imageUrl: null,
  active: true,
  sortOrder: 0,
};

function RewardsPart({
  token,
  canManageNetwork,
  canViewCatalog,
  storageConfigured,
  report,
}: Props) {
  const { t } = useTranslation();
  const { command, client, key, query } = useLoyalty(token, canManageNetwork);
  const products = useQuery({
    queryKey: ["storefront-admin", command.identity, "products"],
    queryFn: ({ signal }) =>
      apiFetch<Product[]>("/products", { token: token as string, signal }),
    enabled: Boolean(token) && canManageNetwork && canViewCatalog,
  });
  const [editing, setEditing] = useState<{
    id: string;
    original: StorefrontLoyaltyRewardInput;
    draft: StorefrontLoyaltyRewardInput;
  } | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [mediaBusy, setMediaBusy] = useState(false);
  // A foto escolhida e ainda nao enviada aparece no cartao da recompensa (o
  // campo de imagem ficou sem area propria).
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [asking, setAsking] = useState<"remove" | "leave" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const rewards = useMemo(() => query.data?.rewards ?? [], [query.data]);
  const byId = useMemo(
    () => new Map((products.data ?? []).map((product) => [product.id, product])),
    [products.data],
  );
  const dirty = Boolean(editing && !same(editing.draft, editing.original));

  // A previa so precisa do rascunho quando o CONTEUDO muda: a assinatura
  // em texto evita republicar a cada quadro.
  const rewardSignature = editing
    ? JSON.stringify({ ...editing.draft, id: editing.id })
    : null;
  useEffect(() => {
    if (!rewardSignature) return;
    previewBus.set({ rewardDraft: JSON.parse(rewardSignature) });
    return () => previewBus.set({ rewardDraft: null });
  }, [rewardSignature]);

  function open(id: string, draft: StorefrontLoyaltyRewardInput) {
    setEditing({ id, original: draft, draft });
    setPendingImage(null);
    setAsking(null);
    setError(null);
    setSearch("");
    command.setError(null);
  }
  function close() {
    setEditing(null);
    setAsking(null);
    setError(null);
  }
  function change(patch: Partial<StorefrontLoyaltyRewardInput>) {
    setEditing((current) =>
      current ? { ...current, draft: { ...current.draft, ...patch } } : current,
    );
    setError(null);
  }

  async function save() {
    if (!editing) return;
    if (mediaBusy) {
      setError(t("storefrontV5.media.wait"));
      return;
    }
    const draft = editing.draft;
    if (!draft.name.trim() || !draft.productId) {
      setError(t("storefrontV5.panels.clube.rewards.errors.required"));
      return;
    }
    if (!Number.isInteger(draft.costPoints) || draft.costPoints < 1 || draft.costPoints > 100000) {
      setError(t("storefrontV5.panels.clube.rewards.errors.cost"));
      return;
    }
    // So as chaves gravaveis do DTO: preco e produto nunca mudam por tabela.
    const body: StorefrontLoyaltyRewardInput = {
      name: draft.name.trim(),
      productId: draft.productId,
      costPoints: draft.costPoints,
      emoji: draft.emoji?.trim() || null,
      imageUrl: draft.imageUrl ?? null,
      active: Boolean(draft.active),
      sortOrder: draft.sortOrder ?? 0,
    };
    const id = editing.id;
    const result = await command.run(
      `reward:${id}:${JSON.stringify(body)}`,
      (token, options) =>
        id === "new"
          ? api.createLoyaltyReward(token, body, options)
          : api.updateLoyaltyReward(token, id, body, options),
    );
    if (!result) return;
    close();
    setSavedAt(Date.now());
    await client.invalidateQueries({ queryKey: key });
  }

  async function remove() {
    if (!editing || editing.id === "new") return;
    const id = editing.id;
    const result = await command.run(`reward:delete:${id}`, (token, options) =>
      api.deleteLoyaltyReward(token, id, options),
    );
    if (!result) return;
    close();
    await client.invalidateQueries({ queryKey: key });
  }

  useChromeRelay(
    report,
    editing
      ? {
          footer: {
            mode: "draft",
            label: t("storefrontV5.panels.clube.rewards.save"),
            dirty,
            saving: command.busy,
            error: error ?? command.error,
            canSave: !mediaBusy,
            onSave: () => void save(),
            onDiscard: () =>
              setEditing((current) =>
                current ? { ...current, draft: current.original } : current,
              ),
          },
          extra: {
            label: t("storefrontV5.panels.clube.rewards.back"),
            onClick: () => (dirty ? setAsking("leave") : close()),
          },
        }
      : {
          footer: {
            mode: "list",
            hint: t("storefrontV5.panels.clube.rewards.listHint"),
          },
        },
  );

  if (!query.data)
    return (
      <p className="sfx-phint" role="status">
        {t(query.isError ? "storefrontV5.admin.loadFailed" : "storefrontV5.admin.loading")}
      </p>
    );

  if (editing) {
    const draft = editing.draft;
    const product = byId.get(draft.productId);
    const term = search.trim().toLocaleLowerCase();
    const choices = (products.data ?? [])
      .filter((item) => item.isActive)
      .filter((item) => !term || item.name.toLocaleLowerCase().includes(term))
      .slice(0, 6);
    const image = pendingImage ?? draft.imageUrl ?? product?.imageUrl ?? null;
    return (
      <section className="sfk-part" data-part="reward-editor">
        {asking === "leave" ? (
          <KConfirm
            title={t("storefrontV5.panels.clube.rewards.leaveTitle")}
            confirmLabel={t("storefrontV5.shell.footer.discardConfirm")}
            keepLabel={t("storefrontV5.shell.footer.keepEditing")}
            onConfirm={close}
            onKeep={() => setAsking(null)}
          />
        ) : null}
        {/* O cartao E a miniatura (M1 da revisao de fidelidade): a imagem
            escolhida aparece nele, e o campo de imagem embaixo dele fica so
            com o nome e os botoes. Ativa e ordem sobem para a coluna dos
            campos. A recompensa nova cabia em 1440 e rolava ~180 px a
            1280x800 e ~430 px no celular. */}
        <div className="sfk-rw-grid">
          <div className="sfk-col sfk-rw-side">
            <div className="sfk-reward sfk-reward--preview" aria-hidden="true">
              <span
                className="sfk-reward__img"
                style={image ? { backgroundImage: `url("${image}")` } : undefined}
              >
                <span className="sfk-reward__pts">
                  <Star size={12} />
                  {t("storefrontV5.admin.rewardCost", { points: draft.costPoints })}
                </span>
              </span>
              <span className="sfk-reward__t">
                <b>
                  {draft.emoji ? `${draft.emoji} ` : ""}
                  {draft.name || t("storefrontV5.panels.clube.rewards.newName")}
                </b>
                <small>
                  {t(
                    draft.active
                      ? "storefrontV5.panels.clube.rewards.active"
                      : "storefrontV5.panels.clube.rewards.paused",
                  )}
                </small>
              </span>
            </div>
            <StoreMediaField
              draftOnly
              bare
              linkInput={false}
              onBusyChange={setMediaBusy}
              onPreview={setPendingImage}
              label={t("storefrontV5.panels.clube.rewards.image")}
              kind="STORE_LOGO"
              shape="square"
              value={draft.imageUrl ?? null}
              storageConfigured={storageConfigured}
              onChange={async (imageUrl) => {
                change({ imageUrl });
                return true;
              }}
            />
          </div>
          <div className="sfk-col">
            <KField
              field="rewardName"
              label={t("storefrontV5.admin.name")}
              value={draft.name}
              maxLength={40}
              counter
              required
              placeholder={t("storefrontV5.panels.clube.rewards.namePlaceholder")}
              disabled={command.busy}
              onChange={(name) => change({ name })}
            />
            <div className="sfk-row2 sfk-row2--keep">
              <KField
                field="costPoints"
                label={t("storefrontV5.admin.costPoints")}
                value={String(draft.costPoints)}
                inputMode="numeric"
                mono
                suffix={t("storefrontV5.panels.clube.levels.pts")}
                disabled={command.busy}
                onChange={(value) =>
                  change({ costPoints: Number(value.replace(/\D/g, "")) || 0 })
                }
              />
              <KField
                field="emoji"
                label={t("storefrontV5.panels.clube.rewards.emoji")}
                value={draft.emoji ?? ""}
                maxLength={16}
                disabled={command.busy}
                onChange={(emoji) => change({ emoji })}
              />
            </div>
            <div className="sfk-row2 sfk-row2--keep sfk-row2--end">
              <SwitchRow
                field="rewardActive"
                label={t("storefrontV5.panels.clube.rewards.activeLabel")}
                checked={Boolean(draft.active)}
                disabled={command.busy}
                onChange={(active) => change({ active })}
              />
              <KField
                field="sortOrder"
                label={t("storefrontV5.admin.sortOrder")}
                value={String(draft.sortOrder ?? 0)}
                inputMode="numeric"
                mono
                disabled={command.busy}
                onChange={(value) =>
                  change({ sortOrder: Number(value.replace(/\D/g, "")) || 0 })
                }
              />
            </div>
          </div>
        </div>
        <fieldset className="sfk-fieldset">
          <legend>{t("storefrontV5.admin.product")}</legend>
          {canViewCatalog ? (
            <>
              <KField
                type="search"
                label={t("storefrontV5.panels.clube.rewards.search")}
                value={search}
                prefix={<Search size={16} />}
                onChange={setSearch}
              />
              <div
                className="sfk-fpills"
                role="radiogroup"
                aria-label={t("storefrontV5.admin.product")}
              >
                {draft.productId && !product ? (
                  <button
                    type="button"
                    className="sfk-fpill"
                    role="radio"
                    aria-checked
                  >
                    {t("storefrontV5.admin.savedProduct")}
                  </button>
                ) : null}
                {choices.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="sfk-fpill"
                    role="radio"
                    aria-checked={draft.productId === item.id}
                    disabled={command.busy}
                    onClick={() => change({ productId: item.id })}
                  >
                    {item.imageUrl ? (
                      <span
                        className="sfk-fpill__img"
                        style={{ backgroundImage: `url("${item.imageUrl}")` }}
                        aria-hidden="true"
                      />
                    ) : null}
                    {item.name}
                  </button>
                ))}
              </div>
              {products.isError ? (
                <p className="sfk-f__err" role="alert">
                  {t("storefrontV5.catalogFailed")}
                </p>
              ) : null}
            </>
          ) : (
            <p className="sfx-phint">{t("storefrontV5.catalogPermission")}</p>
          )}
        </fieldset>
        {error ? (
          <p className="sfk-f__err" role="alert">
            {error}
          </p>
        ) : null}
        {editing.id !== "new" ? (
          asking === "remove" ? (
            <KConfirm
              title={t("storefrontV5.panels.clube.rewards.removeTitle", {
                name: editing.original.name,
              })}
              body={t("storefrontV5.panels.clube.rewards.removeBody")}
              confirmLabel={t("storefrontV5.admin.remove")}
              keepLabel={t("storefrontV5.panels.cupons.keep")}
              busy={command.busy}
              onConfirm={() => void remove()}
              onKeep={() => setAsking(null)}
            />
          ) : (
            <button
              type="button"
              className="sfx-linkbtn sfk-linkbtn--danger sfk-self-start"
              disabled={command.busy}
              onClick={() => setAsking("remove")}
            >
              <Trash2 size={15} aria-hidden="true" />
              {t("storefrontV5.panels.clube.rewards.remove")}
            </button>
          )
        ) : null}
        {report ? null : (
          <div className="sfk-inline-actions">
            <button type="button" className="sfx-btn sfx-btn--ghost" onClick={close}>
              <ChevronLeft size={16} aria-hidden="true" />
              {t("storefrontV5.panels.clube.rewards.back")}
            </button>
            <InlineActions
              label={t("storefrontV5.panels.clube.rewards.save")}
              dirty={dirty}
              busy={command.busy || mediaBusy}
              onSave={() => void save()}
              onDiscard={() =>
                setEditing((current) =>
                  current ? { ...current, draft: current.original } : current,
                )
              }
            />
          </div>
        )}
      </section>
    );
  }

  const shown = rewards.slice(page * REWARD_PAGE, page * REWARD_PAGE + REWARD_PAGE);
  return (
    <section className="sfk-part" data-part="rewards">
      {savedAt ? (
        <p className="sfx-st sfx-st--saved" role="status">
          {t("storefrontV5.panels.clube.rewards.saved")}
        </p>
      ) : null}
      <ul className="sfk-rewards">
        {shown.map((item) => {
          const image = item.imageUrl ?? byId.get(item.productId)?.imageUrl ?? null;
          return (
            <li key={item.id}>
              <button
                type="button"
                className="sfk-reward"
                data-reward={item.id}
                disabled={command.busy}
                onClick={() =>
                  open(item.id, {
                    name: item.name,
                    productId: item.productId,
                    costPoints: item.costPoints,
                    emoji: item.emoji ?? null,
                    imageUrl: item.imageUrl ?? null,
                    active: item.active,
                    sortOrder: item.sortOrder,
                  })
                }
              >
                <span
                  className="sfk-reward__img"
                  style={image ? { backgroundImage: `url("${image}")` } : undefined}
                >
                  <span className="sfk-reward__pts">
                    <Star size={12} aria-hidden="true" />
                    {t("storefrontV5.admin.rewardCost", { points: item.costPoints })}
                  </span>
                </span>
                <span className="sfk-reward__t">
                  <b>
                    {item.emoji ? `${item.emoji} ` : ""}
                    {item.name}
                  </b>
                  <small>
                    {t(
                      item.active
                        ? "storefrontV5.panels.clube.rewards.activeEdit"
                        : "storefrontV5.panels.clube.rewards.pausedEdit",
                    )}
                  </small>
                </span>
              </button>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className="sfk-reward sfk-reward--add"
            disabled={command.busy}
            onClick={() =>
              open("new", { ...NEW_REWARD, sortOrder: rewards.length })
            }
          >
            <Plus size={20} aria-hidden="true" />
            <b>{t("storefrontV5.admin.addReward")}</b>
            <small>{t("storefrontV5.panels.clube.rewards.addHint")}</small>
          </button>
        </li>
      </ul>
      {rewards.length > REWARD_PAGE ? (
        <KPager
          text={t("storefrontV5.panels.clube.rewards.pager", {
            from: page * REWARD_PAGE + 1,
            to: Math.min(rewards.length, page * REWARD_PAGE + REWARD_PAGE),
            total: rewards.length,
          })}
          canPrev={page > 0}
          canNext={(page + 1) * REWARD_PAGE < rewards.length}
          onPrev={() => setPage((value) => value - 1)}
          onNext={() => setPage((value) => value + 1)}
          prevLabel={t("storefrontV5.panels.cupons.prev")}
          nextLabel={t("storefrontV5.panels.cupons.next")}
        />
      ) : null}
    </section>
  );
}
