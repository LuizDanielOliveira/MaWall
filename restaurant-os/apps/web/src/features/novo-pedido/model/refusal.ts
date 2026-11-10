/*
 * O QUE FAZER COM UM ERRO DE ENVIO.
 *
 * - Sem resposta (rede, tempo esgotado) ou 5xx: INCERTO. O pedido pode ter
 *   sido gravado. O rascunho congela e "Tentar de novo" reenvia o mesmo corpo
 *   com a mesma chave: o servidor devolve o recibo se o primeiro gravou.
 * - Comando ainda rodando no servidor (`IDEMPOTENCY_COMMAND_PENDING`): tambem
 *   incerto, e repetir a mesma chave e o certo.
 * - 4xx: RECUSA definitiva. O texto do servidor aparece na faixa acima do
 *   botao (nunca em toast) e, quando a frase nomeia um produto, a linha dele e
 *   marcada ("Acabou · Tirar / Trocar"). Ate o servidor mandar a linha
 *   estruturada (S7), casar pelo nome e o melhor que a tela sabe.
 * - Sem caixa aberto (`CASH_REGISTER_REQUIRED`): pergunta, nao erro (pede o
 *   motivo da carteira, como o Vender).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Line } from "./draft";
import { fold } from "./catalog-model";

export type Refusal =
  | { kind: "unknown" }
  | { kind: "wallet" }
  /** S3: liberar fora do raio sem `delivery.out_of_range` (403). */
  | { kind: "outForbidden" }
  /** A aprovacao do gerente venceu, foi usada ou faltou (Ajustes, contrato 1). */
  | { kind: "approval" }
  | { kind: "refused"; message: string; lineKeys: string[] };

type ErrorLike = { status?: unknown; payload?: unknown; message?: unknown };

function codeOf(error: ErrorLike | null | undefined): string | null {
  const payload = error?.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const code = (payload as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

const UNCERTAIN_CODES = new Set([
  "IDEMPOTENCY_COMMAND_PENDING",
  "IDEMPOTENCY_KERNEL_UNAVAILABLE",
]);

export function classifyError(error: unknown, lines: readonly Line[]): Refusal {
  const value = (error ?? {}) as ErrorLike;
  const status = typeof value.status === "number" ? value.status : 0;
  const code = codeOf(value);
  if (code === "CASH_REGISTER_REQUIRED") return { kind: "wallet" };
  if (code === "DELIVERY_OUT_OF_RANGE_FORBIDDEN") return { kind: "outForbidden" };
  if (code === "APPROVAL_INVALID" || code === "APPROVAL_REQUIRED") return { kind: "approval" };
  if (code && UNCERTAIN_CODES.has(code)) return { kind: "unknown" };
  if (!status || status >= 500 || status === 408 || status === 429) {
    return { kind: "unknown" };
  }
  const message = typeof value.message === "string" ? value.message : "";
  return { kind: "refused", message, lineKeys: linesNamedIn(message, lines) };
}

/**
 * As linhas que a frase do servidor nomeia. As frases conhecidas:
 * "Produto indisponivel: X.", "X nao e desta marca", "Estoque insuficiente de
 * I para P.", "X nao esta disponivel agora." (opcao), "Categoria inativa: X.".
 * Casa pelo nome do produto e, quando nenhuma linha casa, pelo nome de uma
 * escolha da linha (opcao pausada).
 */
export function linesNamedIn(message: string, lines: readonly Line[]): string[] {
  const text = fold(message);
  if (!text) return [];
  const byName = lines.filter((line) => line.name && text.includes(fold(line.name)));
  if (byName.length) {
    // "Batata" e "Batata Trufada": fica so o nome mais longo que casou.
    const longest = Math.max(...byName.map((line) => line.name.length));
    const exact = byName.filter((line) => line.name.length === longest);
    return exact.map((line) => line.key);
  }
  return lines
    .filter((line) =>
      line.summary
        .split(" · ")
        .map((part) => fold(part.replace(/^\d+x\s+/, "")))
        .some((part) => part.length > 2 && text.includes(part)),
    )
    .map((line) => line.key);
}
