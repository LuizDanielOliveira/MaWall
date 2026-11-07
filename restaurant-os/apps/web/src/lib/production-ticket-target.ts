import type { ProductionPrintDocument } from "./api";

export type ProductionTicketTarget = {
  kind: Extract<ProductionPrintDocument, "kitchen-ticket" | "bar-ticket">;
  ticketId: string;
};

/**
 * `kitchen-ticket/<id>` ou `bar-ticket/<id>` (o `escposPath` da previa).
 * Leve de proposito: o `PrintButton` esta em telas com teto de bytes (a de
 * entregas) e so precisa SABER se e comanda; o envio carrega sob demanda.
 */
export function productionTicketTarget(
  escposPath: string | null | undefined,
): ProductionTicketTarget | null {
  if (typeof escposPath !== "string") return null;
  const match = /^\/?(kitchen-ticket|bar-ticket)\/([^/?#]+)$/.exec(
    escposPath.trim(),
  );
  if (!match) return null;
  return {
    kind: match[1] as ProductionTicketTarget["kind"],
    ticketId: decodeURIComponent(match[2]),
  };
}
