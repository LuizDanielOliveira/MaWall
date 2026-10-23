import { ApiError } from "../../../lib/api-error";
import {
  FISCAL_RATE_FIELDS,
  FISCAL_TAX_CSV_FIELDS,
} from "../../../lib/fiscal-tax-fields";
import {
  operatorErrorMessage,
  serverErrorCode,
  type OperatorTranslate,
} from "../../../lib/operator-error";
import {
  FISCAL_CODE_FIELDS,
  type FiscalBlocker,
  type FiscalCategoryRow,
  type FiscalCodeField,
  type FiscalCodes,
  type FiscalCodesBody,
  type FiscalCodesList,
  type FiscalCsvIssue,
  type FiscalImportItem,
  type FiscalImportReport,
  type FiscalPostalCodeAddress,
  type FiscalProfile,
  type FiscalProfilePatch,
  type FiscalReadinessState,
  type NonProductLineKey,
  type NonProductLineMode,
  type ProductFiscalField,
} from "../../../lib/fiscal-api";

/**
 * AS CONTAS DA ABA "NOTA FISCAL", sem React (nota fiscal, passo F1).
 *
 * Tudo o que a tela decide e mora aqui, para os testes provarem pelo
 * comportamento: o que o regime exige, o que falta e onde se resolve, o que
 * o formulario do emitente realmente muda, o endereco que o CEP preenche, o
 * corpo dos codigos, a previa do CSV linha a linha e o modelo que o contador
 * recebe. As regras de formato continuam no servidor (`fiscal-codes.ts`):
 * aqui so se mostra o que ele recusou, no campo e na linha.
 */

export const FISCAL_QUERY_KEYS = {
  root: ["fiscal"] as const,
  readiness: ["fiscal", "readiness"] as const,
  profile: ["fiscal", "profile"] as const,
  codes: ["fiscal", "codes"] as const,
  product: (productId: string) => ["fiscal", "product", productId] as const,
};

/** NFC-e options; legacy stored values remain visible for correction. */
export const CSOSN_OPTIONS = [
  "102",
  "103",
  "300",
  "400",
  "500",
  "900",
] as const;

export const CST_ICMS_OPTIONS = ["00", "20", "40", "41", "60", "90"] as const;

export const ORIGIN_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

export const TAX_REGIMES = [1, 2, 3, 4] as const;

export const NON_PRODUCT_LINES: ReadonlyArray<{
  mode: "serviceFeeMode" | "deliveryFeeMode" | "residualLineMode";
  line: NonProductLineKey;
}> = [
  { mode: "serviceFeeMode", line: "SERVICE_FEE" },
  { mode: "deliveryFeeMode", line: "DELIVERY_FEE" },
  { mode: "residualLineMode", line: "RESIDUAL" },
];

export const NON_PRODUCT_LINE_MODES: readonly NonProductLineMode[] = [
  "OMIT",
  "OTHER_EXPENSES",
  "ITEM",
];

/**
 * O QUE O ITEM PRECISA TER para sair na nota, pelo regime (CRT). Espelho de
 * `requiredFiscalFields` do servidor: CSOSN no Simples e no MEI, CST do ICMS
 * no regime normal e no Simples com excesso de sublimite, e o IBS/CBS so no
 * regime normal (desde 03/08/2026). Regime vazio conta como Simples.
 */
export function requiredFiscalFields(
  taxRegime: number | null | undefined,
): FiscalCodeField[] {
  if (taxRegime === 3) {
    return [
      "ncm",
      "cfop",
      "cstIcms",
      "origin",
      "unit",
      "cClassTrib",
      "cstIbsCbs",
    ];
  }
  if (taxRegime === 2) return ["ncm", "cfop", "cstIcms", "origin", "unit"];
  return ["ncm", "cfop", "csosn", "origin", "unit"];
}

/** As colunas que a tabela mostra: o exigido pelo regime e o CEST (opcional). */
export function visibleFiscalFields(
  taxRegime: number | null | undefined,
): FiscalCodeField[] {
  const shown = new Set<FiscalCodeField>([
    ...requiredFiscalFields(taxRegime),
    "cest",
  ]);
  return FISCAL_CODE_FIELDS.filter((field) => shown.has(field));
}

export function missingFields(
  codes: Partial<FiscalCodes> | null | undefined,
  taxRegime: number | null | undefined,
): FiscalCodeField[] {
  return requiredFiscalFields(taxRegime).filter(
    (field) => codes?.[field] === null || codes?.[field] === undefined,
  );
}

/** O passo do trilho: 0 nao ligada, 1 pronta para ligar, 2 ligada. */
export function readinessStep(state: FiscalReadinessState): 0 | 1 | 2 {
  if (state === "ENABLED") return 2;
  if (state === "READY_TO_ENABLE") return 1;
  return 0;
}

/** Onde cada falta se resolve nesta tela (`null`: fora dela). */
export type FiscalTarget =
  "profile" | "lines" | "codes" | "import" | "activation";

export function blockerTarget(blocker: FiscalBlocker): FiscalTarget | null {
  switch (blocker.code) {
    case "PROFILE_INCOMPLETE":
      return "profile";
    case "NON_PRODUCT_LINE_CODES_MISSING":
      return "lines";
    case "PRODUCTS_WITHOUT_CODES":
    case "CODES_TO_CONFIRM":
      return "codes";
    case "TAX_CONFIGURATION_INVALID":
      return blocker.products.length === 0 && blocker.lines.length > 0
        ? "lines"
        : "codes";
    case "CERTIFICATE_MISSING":
    case "CERTIFICATE_EXPIRED":
    case "PROVIDER_COMPANY_MISSING":
      return "activation";
    case "HOMOLOGATION_REQUIRED":
      return "profile";
    default:
      return null;
  }
}

/** O que falta, separado por dono: a filial nunca ve como tarefa dela o que e do MaWall. */
export function blockerGroups(blockers: readonly FiscalBlocker[]) {
  return {
    branch: blockers.filter((blocker) => blocker.owner === "BRANCH"),
    mawall: blockers.filter((blocker) => blocker.owner === "MAWALL"),
    regulator: blockers.filter((blocker) => blocker.owner === "REGULATOR"),
  };
}

/** Os numeros que a frase de cada falta interpola. */
export function blockerCount(blocker: FiscalBlocker): number {
  switch (blocker.code) {
    case "PROFILE_INCOMPLETE":
      return blocker.fields.length;
    case "PRODUCTS_WITHOUT_CODES":
    case "CODES_TO_CONFIRM":
    case "TAX_CONFIGURATION_INVALID":
      return blocker.count;
    case "NON_PRODUCT_LINE_CODES_MISSING":
      return blocker.lines.length;
    default:
      return 1;
  }
}

/** Fracao (0..1) dos produtos ativos que ja tem codigo, proprio ou herdado. */
export function coverageRatio(active: number, covered: number): number {
  if (active <= 0) return 0;
  return Math.min(1, Math.max(0, covered / active));
}

/* ---------------------------- emitente ---------------------------- */

export const PROFILE_TEXT_FIELDS = [
  "cnpj",
  "stateRegistration",
  "legalName",
  "tradeName",
  "addressPostalCode",
  "addressStreet",
  "addressNumber",
  "addressComplement",
  "addressDistrict",
  "cityName",
  "state",
  "cityIbgeCode",
] as const;

export type ProfileTextField = (typeof PROFILE_TEXT_FIELDS)[number];

export type ProfileDraft = Record<ProfileTextField, string> & {
  taxRegime: string;
  nfceSeries: string;
  sefazEnvironment: FiscalProfile["sefazEnvironment"];
  serviceFeeMode: NonProductLineMode;
  deliveryFeeMode: NonProductLineMode;
  residualLineMode: NonProductLineMode;
  lineCodes: Record<NonProductLineKey, CodesDraft>;
};

/** Campos que nao mudam por aqui com a nota ligada (sao do assistente do F6). */
export const ENABLED_LOCKED_FIELDS = [
  "cnpj",
  "stateRegistration",
  "taxRegime",
  "sefazEnvironment",
  "nfceSeries",
] as const;

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/** CNPJ (inclusive o alfanumerico de jul/2026) com a mascara de leitura. */
export function formatCnpj(value: string): string {
  const raw = value
    .replace(/[^0-9A-Za-z]/g, "")
    .toUpperCase()
    .slice(0, 14);
  const parts = [
    raw.slice(0, 2),
    raw.slice(2, 5),
    raw.slice(5, 8),
    raw.slice(8, 12),
    raw.slice(12, 14),
  ];
  let out = parts[0];
  if (parts[1]) out += `.${parts[1]}`;
  if (parts[2]) out += `.${parts[2]}`;
  if (parts[3]) out += `/${parts[3]}`;
  if (parts[4]) out += `-${parts[4]}`;
  return out;
}

export function formatPostalCode(value: string): string {
  const digits = onlyDigits(value).slice(0, 8);
  return digits.length > 5
    ? `${digits.slice(0, 5)}-${digits.slice(5)}`
    : digits;
}

export function profileDraft(profile: FiscalProfile): ProfileDraft {
  const text = (value: string | null | undefined) => value ?? "";
  const lines = profile.nonProductLineCodes ?? {};
  return {
    cnpj: profile.cnpj ? formatCnpj(profile.cnpj) : "",
    stateRegistration: text(profile.stateRegistration),
    legalName: text(profile.legalName),
    tradeName: text(profile.tradeName),
    addressPostalCode: profile.addressPostalCode
      ? formatPostalCode(profile.addressPostalCode)
      : "",
    addressStreet: text(profile.addressStreet),
    addressNumber: text(profile.addressNumber),
    addressComplement: text(profile.addressComplement),
    addressDistrict: text(profile.addressDistrict),
    cityName: text(profile.cityName),
    state: text(profile.state),
    cityIbgeCode: text(profile.cityIbgeCode),
    taxRegime: profile.taxRegime === null ? "" : String(profile.taxRegime),
    nfceSeries: String(profile.nfceSeries),
    sefazEnvironment: profile.sefazEnvironment,
    serviceFeeMode: profile.serviceFeeMode,
    deliveryFeeMode: profile.deliveryFeeMode,
    residualLineMode: profile.residualLineMode,
    lineCodes: {
      SERVICE_FEE: codesDraft(lines.SERVICE_FEE),
      DELIVERY_FEE: codesDraft(lines.DELIVERY_FEE),
      RESIDUAL: codesDraft(lines.RESIDUAL),
    },
  };
}

/**
 * OUTRA GRAVACAO CHEGOU COM UM RASCUNHO ABERTO (outra aba, outra pessoa; o
 * react-query rele ao focar a janela). O que a pessoa mudou aqui fica; o
 * resto vem do servidor — campo a campo, e codigo a codigo nas taxas que saem
 * como item. Manter o rascunho inteiro seria pior: o proximo salvar mandaria
 * de volta o valor velho dos campos que ela nem tocou. `kept` diz se havia
 * algo dela (a tela avisa); sem nada dela, o rascunho e o retrato novo.
 */
export function rebaseProfileDraft(
  base: ProfileDraft,
  next: ProfileDraft,
  draft: ProfileDraft,
): { draft: ProfileDraft; kept: boolean } {
  let kept = false;
  const merged: Record<string, unknown> = { ...next };
  for (const key of Object.keys(draft) as (keyof ProfileDraft)[]) {
    if (key === "lineCodes") continue;
    if (draft[key] !== base[key]) {
      merged[key] = draft[key];
      kept = true;
    }
  }
  const lineCodes = { ...next.lineCodes };
  for (const line of Object.keys(draft.lineCodes) as NonProductLineKey[]) {
    const codes = { ...next.lineCodes[line] };
    for (const field of Object.keys(codes) as ProductFiscalField[]) {
      if (draft.lineCodes[line][field] !== base.lineCodes[line][field]) {
        codes[field] = draft.lineCodes[line][field];
        kept = true;
      }
    }
    lineCodes[line] = codes;
  }
  merged.lineCodes = lineCodes;
  return { draft: merged as ProfileDraft, kept };
}

function normalizedText(field: ProfileTextField, value: string): string | null {
  // A mesma leitura do servidor: espaco repetido vira um, e o CNPJ, a IE e o
  // CEP perdem a pontuacao. Sem isto o formulario reenviado acusaria mudanca.
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length === 0) return null;
  if (field === "cnpj") return trimmed.replace(/[\s./-]/g, "").toUpperCase();
  if (field === "stateRegistration") return trimmed.replace(/[\s./-]/g, "");
  if (field === "addressPostalCode") return onlyDigits(trimmed);
  if (field === "state") return trimmed.toUpperCase();
  return trimmed;
}

/**
 * O PATCH DO EMITENTE: so o que mudou contra o que o servidor tem, ja na
 * forma que ele grava (CNPJ sem mascara, CEP so digitos, numero como
 * numero). O formulario reenviado sem mudanca vira patch vazio, e a tela diz
 * "nada para salvar" em vez de gravar uma trilha de auditoria sem mudanca.
 * O que nao e numero vai como esta: quem recusa com motivo e o servidor.
 */
export function profilePatch(
  profile: FiscalProfile,
  draft: ProfileDraft,
): { patch: FiscalProfilePatch; changed: string[] } {
  const patch: Record<string, unknown> = {};
  for (const field of PROFILE_TEXT_FIELDS) {
    const next = normalizedText(field, draft[field]);
    const before = profile[field]?.trim() || null;
    if (next !== before) patch[field] = next;
  }
  const regime = draft.taxRegime.trim();
  const nextRegime = regime === "" ? null : Number(regime);
  if (nextRegime !== profile.taxRegime) patch.taxRegime = nextRegime;
  const series = draft.nfceSeries.trim();
  const nextSeries = /^\d+$/.test(series) ? Number(series) : series;
  if (nextSeries !== profile.nfceSeries) patch.nfceSeries = nextSeries;
  for (const key of [
    "sefazEnvironment",
    "serviceFeeMode",
    "deliveryFeeMode",
    "residualLineMode",
  ] as const) {
    if (draft[key] !== profile[key]) patch[key] = draft[key];
  }
  const lines = linesPatch(profile, draft);
  if (lines !== undefined) patch.nonProductLineCodes = lines;
  return { patch: patch as FiscalProfilePatch, changed: Object.keys(patch) };
}

/**
 * Os codigos das linhas sem produto vao inteiros (o servidor troca o JSON) e
 * so quando algum mudou. A linha em "como item" leva o que esta no
 * rascunho; a que saiu de "como item" guarda o que tinha, para voltar sem
 * redigitar o que o contador mandou.
 */
function linesPatch(profile: FiscalProfile, draft: ProfileDraft) {
  const before = compactLines(
    (profile.nonProductLineCodes ?? {}) as Record<string, unknown>,
  );
  const next: Record<string, Record<string, unknown>> = {};
  for (const { mode, line } of NON_PRODUCT_LINES) {
    if (draft[mode] !== "ITEM") {
      if (before[line]) next[line] = before[line];
      continue;
    }
    const body = codesBody(draft.lineCodes[line], FISCAL_CODE_FIELDS);
    const filled = Object.fromEntries(
      Object.entries(body).filter(([, value]) => value !== null),
    );
    if (Object.keys(filled).length > 0) next[line] = filled;
  }
  if (stableJson(before) === stableJson(next)) return undefined;
  return Object.keys(next).length === 0
    ? null
    : (next as FiscalProfilePatch["nonProductLineCodes"]);
}

function compactLines(lines: Record<string, unknown>) {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [line, codes] of Object.entries(lines)) {
    if (!codes || typeof codes !== "object") continue;
    const filled = Object.fromEntries(
      Object.entries(codes as Record<string, unknown>).filter(
        ([, value]) => value !== null && value !== undefined,
      ),
    );
    if (Object.keys(filled).length > 0) out[line] = filled;
  }
  return out;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map(
      (key) =>
        `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`,
    )
    .join(",")}}`;
}

/**
 * O ENDERECO QUE O CEP PREENCHE. Devolve o rascunho novo e os campos que de
 * fato mudaram (a tela acende so esses). O que o CEP nao trouxe (rua de CEP
 * geral, codigo IBGE da segunda base) fica como estava, e `ibgeMissing` pede
 * para conferir o municipio em vez de gravar um codigo inventado.
 */
export function applyPostalAddress(
  draft: ProfileDraft,
  address: FiscalPostalCodeAddress,
): { draft: ProfileDraft; filled: ProfileTextField[]; ibgeMissing: boolean } {
  const next: ProfileDraft = { ...draft };
  const filled: ProfileTextField[] = [];
  const set = (field: ProfileTextField, value: string | null) => {
    if (value === null || value.trim() === "") return;
    if (next[field] !== value) {
      next[field] = value;
      filled.push(field);
    }
  };
  set("addressPostalCode", formatPostalCode(address.postalCode));
  set("addressStreet", address.street);
  set("addressDistrict", address.district);
  set("cityName", address.cityName);
  set("state", address.state);
  set("cityIbgeCode", address.cityIbgeCode);
  return {
    draft: next,
    filled: filled.filter((field) => field !== "addressPostalCode"),
    ibgeMissing: address.cityIbgeCode === null,
  };
}

/* ----------------------------- codigos ----------------------------- */

export type CodesDraft = Record<ProductFiscalField, string>;

export function codesDraft(
  codes:
    | Partial<Record<ProductFiscalField, string | number | null>>
    | null
    | undefined,
): CodesDraft {
  const draft = {} as CodesDraft;
  for (const field of [...FISCAL_CODE_FIELDS, "gtin"] as const) {
    const value = codes?.[field];
    draft[field] = value === null || value === undefined ? "" : String(value);
  }
  return draft;
}

/**
 * O CORPO DO PUT DOS CODIGOS. Vazio vira `null` (na categoria, "nao
 * informado"; no produto, "herda da categoria"); a origem vai como numero
 * quando e um digito, e como texto quando nao e, para o servidor recusar
 * com o motivo no campo certo.
 */
export function codesBody(
  draft: CodesDraft,
  fields: readonly ProductFiscalField[],
): FiscalCodesBody {
  const body: FiscalCodesBody = {};
  for (const field of fields) {
    const value = (draft[field] ?? "").trim();
    if (value === "") body[field] = null;
    else if (field === "origin" && /^\d$/.test(value))
      body[field] = Number(value);
    else
      body[field] = FISCAL_RATE_FIELDS.has(field)
        ? value.replace(",", ".")
        : value;
  }
  return body;
}

/** Os campos que o rascunho muda contra o que esta gravado. */
export function changedCodeFields(
  before:
    | Partial<Record<ProductFiscalField, string | number | null>>
    | null
    | undefined,
  draft: CodesDraft,
  fields: readonly ProductFiscalField[],
): ProductFiscalField[] {
  const current = codesDraft(before);
  return fields.filter(
    (field) => (current[field] ?? "").trim() !== (draft[field] ?? "").trim(),
  );
}

export type CategoryStatus =
  "missing" | "toConfirm" | "incomplete" | "confirmed";

export function categoryStatus(
  row: Pick<FiscalCategoryRow, "codes" | "toConfirm" | "taxIssues">,
  taxRegime: number | null,
): CategoryStatus {
  if (!row.codes) return "missing";
  if (row.taxIssues?.length) return "incomplete";
  if (row.toConfirm) return "toConfirm";
  return missingFields(row.codes, taxRegime).length > 0
    ? "incomplete"
    : "confirmed";
}

/**
 * O que o filtro "so o que falta" deixa na tabela. `keep` segura as linhas
 * que a pessoa esta usando agora — a que esta em edicao e a que acabou de
 * gravar, enquanto acende: trocar o filtro nao tira da tela o formulario
 * aberto (e o Cancelar dele), e "Confirmar" nao some com a confirmacao antes
 * de ela ser vista.
 */
export function pendingCategories(
  rows: readonly FiscalCategoryRow[],
  taxRegime: number | null,
  keep: ReadonlySet<string> = new Set(),
): FiscalCategoryRow[] {
  return rows.filter(
    (row) =>
      keep.has(row.categoryId) ||
      categoryStatus(row, taxRegime) !== "confirmed",
  );
}

/* --------------------------- movimento --------------------------- */

/**
 * O teto da fila (Movimento Brasa, docs/movimento-brasa.md): do oitavo filho
 * em diante todos chegam juntos, como `.ros-cascade` faz — lista longa nao
 * vira desfile. O indice vai em `--fsc-i`.
 */
export const FISCAL_CASCADE_CAP = 7;

export function cascadeIndex(index: number): number {
  return Math.min(Math.max(index, 0), FISCAL_CASCADE_CAP);
}

/* ----------------------------- gesto ----------------------------- */

/**
 * UM GESTO, UMA CHAVE — presa ao que o gesto MANDA.
 *
 * A retentativa depois de um timeout (ou da rede que caiu com o pedido no
 * ar) leva a MESMA chave, e o servidor que ja gravou devolve a primeira
 * resposta em vez de gravar de novo (sem trilha de auditoria dobrada, sem o
 * "Gravado" de um segundo POST vazio). Uma recusa NOMEADA (o servidor
 * respondeu com `code`) fecha o gesto, como o sucesso: o proximo toque e
 * outro gesto. E se a pessoa mudou o que manda (outro rascunho, outra linha,
 * outro comando), a chave e nova: o servidor recusaria a chave velha com
 * corpo diferente.
 *
 * Os codigos do kernel de idempotencia que dizem "repita com a MESMA chave"
 * nao sao recusa: `IDEMPOTENCY_COMMAND_PENDING` (o primeiro pedido ainda
 * esta rodando), `IDEMPOTENCY_COMMAND_STILL_PENDING`,
 * `IDEMPOTENCY_OUTCOME_UNKNOWN` (o efeito pode ter gravado sem resposta) e
 * `IDEMPOTENCY_KERNEL_UNAVAILABLE` (503 antes de decidir). Fechar o gesto
 * neles faria o proximo toque cunhar chave nova e rodar o comando de novo.
 */
export type FiscalGesture = { signature: string; key: string };

export function gestureKeyFor(
  slot: { current: FiscalGesture | null },
  command: string,
  body: unknown,
  mint: (command: string) => string,
): string {
  const signature = `${command}:${JSON.stringify(body ?? null)}`;
  if (slot.current?.signature === signature) return slot.current.key;
  const key = mint(command);
  slot.current = { signature, key };
  return key;
}

const GESTURE_STILL_OPEN = new Set([
  "IDEMPOTENCY_COMMAND_PENDING",
  "IDEMPOTENCY_COMMAND_STILL_PENDING",
  "IDEMPOTENCY_OUTCOME_UNKNOWN",
  "IDEMPOTENCY_KERNEL_UNAVAILABLE",
]);

/** O kernel pediu a mesma chave de novo: o gesto continua aberto. */
export function gestureStillOpen(failure: unknown): boolean {
  const code = serverErrorCode(failure);
  return code !== null && GESTURE_STILL_OPEN.has(code);
}

/** Depois da resposta: sucesso (`null`) ou recusa nomeada fecham o gesto. */
export function settleGesture(
  slot: { current: FiscalGesture | null },
  failure: unknown,
): void {
  if (failure === null) {
    slot.current = null;
    return;
  }
  if (serverErrorCode(failure) && !gestureStillOpen(failure))
    slot.current = null;
}

/* --------------------------- recusas --------------------------- */

export type FieldIssue = {
  reason: string;
  codeField?: string;
  codeReason?: string;
};

/**
 * `fields` da recusa estruturada (perfil e codigos): campo -> motivo. So
 * campo e motivo atravessam; nenhum texto do servidor vira copy de tela. O
 * codigo de uma taxa que sai como item chega como `nonProductLineCodes.<TAXA>`
 * com `codeField`; a chave vira `nonProductLineCodes.<TAXA>.<campo>`, para
 * cada campo da taxa ter a sua marca (duas recusas na mesma taxa nao se
 * apagam).
 */
export function serverFieldErrors(error: unknown): Map<string, FieldIssue> {
  const issues = new Map<string, FieldIssue>();
  if (!(error instanceof ApiError)) return issues;
  const payload = error.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return issues;
  const fields = (payload as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return issues;
  for (const entry of fields) {
    if (typeof entry === "string") {
      if (!issues.has(entry)) issues.set(entry, { reason: "LOCKED" });
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const { field, reason, codeField, codeReason } = entry as Record<
      string,
      unknown
    >;
    if (typeof field !== "string" || typeof reason !== "string") continue;
    const key = typeof codeField === "string" ? `${field}.${codeField}` : field;
    if (issues.has(key)) continue;
    issues.set(key, {
      reason,
      ...(typeof codeField === "string" ? { codeField } : {}),
      ...(typeof codeReason === "string" ? { codeReason } : {}),
    });
  }
  return issues;
}

/** A recusa do servidor em portugues simples: primeiro o codigo FISCAL_*. */
export function fiscalErrorMessage(
  error: unknown,
  t: OperatorTranslate,
  fallback: string,
): string {
  const code = serverErrorCode(error);
  if (code) {
    const key = `fiscal.errors.${code}`;
    const copy = t(key);
    if (typeof copy === "string" && copy.trim() && copy !== key) return copy;
  }
  return operatorErrorMessage(error, t, fallback);
}

/** As recusas de CSV que vieram no corpo de um 400 `FISCAL_CSV_INVALID`. */
export function serverCsvIssues(error: unknown): FiscalCsvIssue[] {
  if (!(error instanceof ApiError)) return [];
  const payload = error.payload as { errors?: unknown } | null;
  if (!payload || !Array.isArray(payload.errors)) return [];
  return payload.errors.filter(
    (issue): issue is FiscalCsvIssue =>
      Boolean(issue) &&
      typeof issue === "object" &&
      typeof (issue as FiscalCsvIssue).line === "number" &&
      typeof (issue as FiscalCsvIssue).code === "string",
  );
}

/* ------------------------------- CSV ------------------------------- */

/**
 * O ARQUIVO DO CONTADOR EM TEXTO. O Excel em portugues salva "CSV (separado
 * por virgulas)" em Windows-1252, nao em UTF-8: lido como UTF-8, todo nome
 * com acento ("Pao", "Porcoes" com til e cedilha) vira o caractere de
 * substituicao e o servidor responde "Categoria nao encontrada no cardapio"
 * — e ninguem descobre que o problema e a codificacao. Primeiro UTF-8
 * estrito (o modelo que o MaWall entrega tem BOM e e UTF-8); se algum byte
 * nao for UTF-8 valido, o arquivo e Windows-1252. O hash continua coerente:
 * o servidor faz o sha256 do TEXTO que recebe, e a gravacao reenvia o mesmo
 * texto da previa.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export type CsvPreviewLine =
  | { line: number; kind: "item"; item: FiscalImportItem }
  | { line: number; kind: "error"; issues: FiscalCsvIssue[] };

/**
 * A PREVIA LINHA A LINHA: cada linha do arquivo, na ordem do arquivo, com o
 * que ela faz ou com o que esta errado NELA. Os erros do arquivo inteiro
 * (linha 0) ficam fora: a tela os mostra no topo, sem numero de linha.
 */
export function csvPreviewLines(report: FiscalImportReport): CsvPreviewLine[] {
  const byLine = new Map<number, FiscalCsvIssue[]>();
  for (const issue of report.errors) {
    if (issue.line <= 0) continue;
    const list = byLine.get(issue.line) ?? [];
    list.push(issue);
    byLine.set(issue.line, list);
  }
  const lines: CsvPreviewLine[] = [];
  for (const [line, issues] of byLine)
    lines.push({ line, kind: "error", issues });
  for (const item of report.items) {
    if (byLine.has(item.line)) continue;
    lines.push({ line: item.line, kind: "item", item });
  }
  return lines.sort((left, right) => left.line - right.line);
}

export function csvFileIssues(report: FiscalImportReport): FiscalCsvIssue[] {
  return report.errors.filter((issue) => issue.line <= 0);
}

export function importTotals(report: FiscalImportReport) {
  const { categories, products } = report.summary;
  return {
    create: categories.CREATE + products.CREATE,
    update: categories.UPDATE + products.UPDATE,
    clear: categories.CLEAR + products.CLEAR,
    unchanged: categories.UNCHANGED + products.UNCHANGED,
    changed:
      categories.CREATE +
      categories.UPDATE +
      categories.CLEAR +
      products.CREATE +
      products.UPDATE +
      products.CLEAR,
  };
}

const CSV_HEADER = [
  "TIPO",
  "CATEGORIA",
  "PRODUTO",
  "SKU",
  "NCM",
  "CFOP",
  "CSOSN",
  "CST_ICMS",
  "CEST",
  "ORIGEM",
  "UNIDADE",
  "CCLASSTRIB",
  "CST_IBS_CBS",
  "GTIN",
  ...(Object.keys(
    FISCAL_TAX_CSV_FIELDS,
  ) as (keyof typeof FISCAL_TAX_CSV_FIELDS)[]),
] as const;

const CSV_FIELD: Partial<
  Record<(typeof CSV_HEADER)[number], ProductFiscalField>
> = {
  NCM: "ncm",
  CFOP: "cfop",
  CSOSN: "csosn",
  CST_ICMS: "cstIcms",
  CEST: "cest",
  ORIGEM: "origin",
  UNIDADE: "unit",
  CCLASSTRIB: "cClassTrib",
  CST_IBS_CBS: "cstIbsCbs",
  GTIN: "gtin",
  ...FISCAL_TAX_CSV_FIELDS,
};

/** Marca de UTF-8 no inicio: o Excel abre o acento do nome certo. */
const CSV_BOM = String.fromCharCode(0xfeff);

function csvCell(value: string): string {
  // Celula que comeca por = + - @ vira formula no Excel. Um ESPACO na frente
  // a desarma (o Excel e o LibreOffice leem " -Promo" como texto) e volta
  // sem estrago: o servidor apara cada celula antes de casar o nome
  // (`fiscal-codes-csv.ts`), entao " -Promo" casa com a categoria "-Promo".
  // O apostrofo nao servia: ele volta no arquivo salvo e o nome nao casa.
  const safe = /^[=+\-@]/.test(value) ? ` ${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * O MODELO QUE O CONTADOR RECEBE: uma linha por categoria, com o que ja esta
 * gravado, e uma por produto que tem excecao propria. Ponto e virgula (o
 * Excel brasileiro abre assim) e BOM, para o acento do nome nao quebrar.
 * Quem devolve o arquivo preenchido passa pela previa antes de gravar.
 */
export function buildFiscalCsvTemplate(list: FiscalCodesList): string {
  const rows: string[][] = [[...CSV_HEADER]];
  const value = (raw: string | number | null | undefined) =>
    raw === null || raw === undefined ? "" : String(raw);
  for (const category of list.categories) {
    rows.push(
      CSV_HEADER.map((column) => {
        if (column === "TIPO") return "CATEGORIA";
        if (column === "CATEGORIA") return category.name;
        if (column === "PRODUTO" || column === "SKU" || column === "GTIN")
          return "";
        const field = CSV_FIELD[column] as FiscalCodeField;
        return value(category.codes?.[field]);
      }),
    );
  }
  for (const product of list.products) {
    if (!product.own) continue;
    const own = product.own;
    rows.push(
      CSV_HEADER.map((column) => {
        if (column === "TIPO") return "PRODUTO";
        if (column === "CATEGORIA") return product.categoryName ?? "";
        if (column === "PRODUTO") return product.name;
        if (column === "SKU") return product.sku ?? "";
        const field = CSV_FIELD[column];
        return field ? value(own[field]) : "";
      }),
    );
  }
  return `${CSV_BOM}${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}\r\n`;
}

/* ----------------------------- produto ----------------------------- */

export type ProductFieldOrigin = "own" | "inherited" | "missing" | "empty";

/** De onde vem cada codigo que a nota do produto leva. */
export function productFieldOrigin(
  product: {
    own: Partial<Record<ProductFiscalField, unknown>> | null;
    inherited: readonly FiscalCodeField[];
    missing: readonly FiscalCodeField[];
  },
  field: ProductFiscalField,
): ProductFieldOrigin {
  const own = product.own?.[field];
  if (own !== null && own !== undefined) return "own";
  if (field !== "gtin" && product.inherited.includes(field)) return "inherited";
  if (field !== "gtin" && product.missing.includes(field)) return "missing";
  return "empty";
}
