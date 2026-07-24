// Fonte única de verdade dos tipos de objeto da planta no front.
// A lista precisa ser IDÊNTICA (mesmos itens, mesma ordem alfabética) à
// FLOOR_OBJECT_TYPES do DTO da API em
// services/api/src/floor-maps/dto/floor-object.dto.ts — o teste de contrato
// src/lib/floor-object-types.test.mjs compara as duas fontes por leitura de
// código e falha se divergirem.
export const FLOOR_OBJECT_TYPES = [
  "area",
  "bar",
  "bathroom",
  "cashier",
  "decoration",
  "divider",
  "door",
  "entrance",
  "kitchen",
  "pass",
  "pillar",
  "plant",
  "reception",
  "sofa",
  "table",
  "text",
  "waiting_area",
  "wall",
  "window",
] as const;

export type FloorObjectType = (typeof FLOOR_OBJECT_TYPES)[number];

const FLOOR_OBJECT_TYPE_SET: ReadonlySet<string> = new Set(FLOOR_OBJECT_TYPES);

export function isFloorObjectType(value: string): value is FloorObjectType {
  return FLOOR_OBJECT_TYPE_SET.has(value);
}

// Aliases que já circularam em versões antigas da biblioteca do editor ou em
// dados gravados antes da validação (Prisma guarda FloorObject.type como
// String livre, então plantas antigas podem ter qualquer coisa aqui).
// "waiting" e "decor" são os ids atuais da paleta do FloorMapCanvas; "exit"
// aparece nos mapas de rótulo/ícone do canvas; os demais são grafias
// razoáveis de dados legados/importados.
export const LEGACY_FLOOR_TYPE_ALIASES: Record<string, FloorObjectType> = {
  bath: "bathroom",
  counter: "cashier",
  deco: "decoration",
  decor: "decoration",
  exit: "door",
  pilar: "pillar",
  reception_desk: "reception",
  register: "cashier",
  waiting: "waiting_area",
  wc: "bathroom",
};

/**
 * Normaliza um tipo bruto vindo do editor ou do banco para a forma canônica.
 * Desconhecido NUNCA descarta o objeto: rebaixa para "decoration" (neutro
 * visualmente, sem semântica operacional) e sinaliza via `unknown` para a
 * camada de cima auditar — perder um objeto do salão em silêncio é pior do
 * que exibi-lo como decoração.
 */
export function normalizeFloorObjectType(raw: string): {
  type: FloorObjectType;
  changed: boolean;
  unknown: boolean;
} {
  // Casing/espaços variam em dados antigos porque o campo nunca foi validado
  // no banco; normalizar antes do lookup evita falsos "desconhecidos".
  const candidate = raw.trim().toLowerCase();

  if (isFloorObjectType(candidate)) {
    return { type: candidate, changed: candidate !== raw, unknown: false };
  }

  const alias = LEGACY_FLOOR_TYPE_ALIASES[candidate];
  if (alias) {
    return { type: alias, changed: true, unknown: false };
  }

  return { type: "decoration", changed: true, unknown: true };
}

/**
 * Normaliza a lista de objetos antes do PUT de salvamento. Quando um tipo
 * muda, o valor original é preservado em `metadata.originalType` (só na
 * primeira mudança, para não perder a origem em normalizações encadeadas) e
 * a mudança sai em `issues` — a migração é auditável e reversível, nada some
 * em silêncio.
 */
export function normalizeFloorObjectsForSave<
  T extends { type: string; metadata?: unknown },
>(
  objects: T[],
): {
  objects: T[];
  issues: Array<{ index: number; from: string; to: string; unknown: boolean }>;
} {
  const issues: Array<{
    index: number;
    from: string;
    to: string;
    unknown: boolean;
  }> = [];

  const normalized = objects.map((object, index) => {
    const result = normalizeFloorObjectType(object.type);
    if (!result.changed) {
      return object;
    }

    issues.push({
      index,
      from: object.type,
      to: result.type,
      unknown: result.unknown,
    });

    const baseMetadata =
      object.metadata &&
      typeof object.metadata === "object" &&
      !Array.isArray(object.metadata)
        ? (object.metadata as Record<string, unknown>)
        : {};
    const metadata: Record<string, unknown> = { ...baseMetadata };
    if (metadata.originalType === undefined) {
      metadata.originalType = object.type;
    }

    // Cast necessário: spread de genérico com override não volta a `T` para o
    // compilador, mas só estreitamos `type` (string → união canônica).
    return { ...object, type: result.type, metadata } as T;
  });

  return { objects: normalized, issues };
}
