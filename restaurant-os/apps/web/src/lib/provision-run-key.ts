/**
 * A CHAVE DO RUN DE ONBOARDING PRECISA NASCER NO CLIENTE.
 *
 * O servidor ja e idempotente por `onboardingRunId`: repetir o POST com a
 * mesma chave devolve o tenant original e reemite o convite em vez de criar
 * outra conta (`tenants.service.ts`, `provision`/`replayProvision`). So que o
 * console nunca mandava a chave — entao o servidor gerava uma nova a cada
 * tentativa e o replay era codigo morto.
 *
 * O estrago acontecia quando o POST era interrompido no meio: o cliente
 * desistia em 25s, o servidor commitava a conta depois (orcamento de ate 30s),
 * e o link de ativacao de uso unico ia embora com a resposta descartada. O
 * operador repetia o formulario e recebia "ja existe um usuario com esse
 * e-mail", sem que nada ligasse aquele e-mail a uma conta que ele acredita nao
 * existir. Com a chave no cliente, repetir o formulario E o caminho de
 * recuperacao.
 *
 * A armadilha do outro lado: `replayProvision` responde 409
 * `PROVISION_IDEMPOTENCY_KEY_REUSED` se a MESMA chave voltar com um payload
 * diferente. Entao a chave nao pode ser eterna — ela vale para UM conteudo de
 * formulario. Corrigiu o e-mail digitado errado? E outra tentativa, e merece
 * chave nova. E o que a impressao digital abaixo decide.
 *
 * A chave vive em `sessionStorage` porque o caso real inclui recarregar a
 * pagina depois de um timeout; uma variavel em memoria morreria justamente na
 * hora em que ela e util.
 */

export const PROVISION_RUN_STORAGE_KEY = "mawall.platform.provision-run";

export type ProvisionRunForm = {
  name: string;
  ownerName: string;
  ownerEmail: string;
  branchName?: string;
};

export type ProvisionRunRecord = {
  onboardingRunId: string;
  fingerprint: string;
  actorScope?: string;
};

/** Armazenamento minimo que este modulo consome (facil de simular em teste). */
export type ProvisionRunStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

/**
 * Identidade do conteudo do formulario, normalizada do mesmo jeito que o
 * servidor normaliza antes de calcular o `operationFingerprint`
 * (`trim`, e-mail em minusculas, filial vazia = "Matriz"). Se as duas
 * normalizacoes divergirem, uma retentativa identica aos olhos do operador
 * viraria chave nova aqui e conta duplicada la.
 */
export function provisionFormFingerprint(form: ProvisionRunForm): string {
  const branchName = (form.branchName ?? "").trim() || "Matriz";
  return JSON.stringify([
    "tenant-provision-v1",
    form.name.trim(),
    form.ownerName.trim(),
    form.ownerEmail.trim().toLowerCase(),
    branchName,
  ]);
}

/** Aceita o mesmo alfabeto que `ProvisionTenantDto` valida no servidor. */
function randomRunId(): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `console-${uuid}`;
}

function readRecord(
  storage: ProvisionRunStorage | null | undefined,
): ProvisionRunRecord | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(PROVISION_RUN_STORAGE_KEY);
  } catch {
    // Modo privado / storage bloqueado: sem persistencia, mas sem quebrar a
    // tela. O caller recebe chave nova e o provisionamento segue.
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as ProvisionRunRecord).onboardingRunId === "string" &&
      typeof (parsed as ProvisionRunRecord).fingerprint === "string" &&
      (parsed as ProvisionRunRecord).onboardingRunId.length >= 8
    ) {
      return parsed as ProvisionRunRecord;
    }
  } catch {
    return null;
  }
  return null;
}

export function readProvisionRunKey(
  storage: ProvisionRunStorage | null | undefined,
  actorScope: string,
): ProvisionRunRecord | null {
  const record = readRecord(storage);
  return record?.actorScope === actorScope ? record : null;
}

/**
 * Devolve a chave desta tentativa: a mesma de antes quando o formulario nao
 * mudou (retentativa = replay), uma nova quando mudou (tentativa diferente).
 */
export function resolveProvisionRunKey(
  storage: ProvisionRunStorage | null | undefined,
  form: ProvisionRunForm,
  options: { actorScope?: string; previous?: ProvisionRunRecord | null } = {},
): ProvisionRunRecord {
  const fingerprint = provisionFormFingerprint(form);
  const matches = (record: ProvisionRunRecord | null | undefined) =>
    record?.fingerprint === fingerprint &&
    record.actorScope === options.actorScope;
  if (matches(options.previous)) return options.previous!;
  const stored = readRecord(storage);
  if (matches(stored)) return stored!;

  const record: ProvisionRunRecord = {
    onboardingRunId: randomRunId(),
    fingerprint,
    ...(options.actorScope ? { actorScope: options.actorScope } : {}),
  };
  try {
    storage?.setItem(PROVISION_RUN_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Idem: sem persistencia a chave ainda vale para esta tentativa.
  }
  return record;
}

/** Desfecho conhecido (sucesso ou rollback): a chave cumpriu o papel. */
export function clearProvisionRunKey(
  storage: ProvisionRunStorage | null | undefined,
): void {
  try {
    storage?.removeItem(PROVISION_RUN_STORAGE_KEY);
  } catch {
    // Nada a fazer: a proxima chave nasce por divergencia de impressao digital.
  }
}
