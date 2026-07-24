// Tradutor de erros técnicos do salvamento da planta para mensagens úteis.
// Regra de ouro: o texto cru do class-validator ("objects.0.type must be one
// of the following values: …") NUNCA chega a title/hint — ele sobrevive só em
// `technical`, que a UI decide expor (DEV/perfil autorizado). Strings pt-BR
// diretas de propósito: a UI pode envelopar em i18n depois sem quebrar nada.

export type FloorSaveErrorDescription = {
  title: string;
  hint: string;
  technical: string;
};

function extractStatus(error: unknown): number | null {
  if (error && typeof error === "object") {
    // Cobre ApiError do repo (status) e formatos Nest/fetch comuns (statusCode).
    const candidate = error as { status?: unknown; statusCode?: unknown };
    if (typeof candidate.status === "number") {
      return candidate.status;
    }
    if (typeof candidate.statusCode === "number") {
      return candidate.statusCode;
    }
  }
  return null;
}

function extractSearchableText(error: unknown): string {
  const parts: string[] = [String(error)];
  if (error && typeof error === "object") {
    const candidate = error as { message?: unknown; payload?: unknown };
    if (typeof candidate.message === "string") {
      parts.push(candidate.message);
    }
    if (candidate.payload !== undefined) {
      // O código de negócio (ex.: FLOOR_MAP_VERSION_CONFLICT) vive no payload
      // do ApiError, não na mensagem — serializa para poder detectá-lo.
      try {
        parts.push(JSON.stringify(candidate.payload));
      } catch {
        // Payload circular/não serializável: segue só com o que já temos.
      }
    }
  }
  return parts.join(" | ");
}

export function describeFloorSaveError(error: unknown): FloorSaveErrorDescription {
  const technical = String(error);
  const status = extractStatus(error);
  const text = extractSearchableText(error);

  // (a) Validação de tipo do DTO: um objeto da planta usa um tipo que a API
  // ainda não aceita. Checado antes dos status genéricos porque é a mensagem
  // mais específica que temos.
  if (/must be one of/i.test(text)) {
    return {
      title: "Não foi possível salvar um objeto da planta.",
      hint: "Esse objeto ainda não é compatível com a versão atual da planta. Atualize a página ou remova o objeto antes de salvar.",
      technical,
    };
  }

  // (b) CAS de versão: outra tela salvou primeiro e a versão local ficou velha.
  if (status === 409 || text.includes("FLOOR_MAP_VERSION_CONFLICT")) {
    return {
      title: "A planta foi alterada em outra tela.",
      hint: "Recarregue a página para carregar a versão mais recente antes de continuar editando.",
      technical,
    };
  }

  // (c) Sessão expirada/inválida.
  if (status === 401 || /unauthorized|sess[aã]o expirad/i.test(text)) {
    return {
      title: "Sua sessão expirou.",
      hint: "Entre novamente para continuar editando a planta.",
      technical,
    };
  }

  // (d) Fallback genérico: sem diagnóstico confiável, orienta a ação segura.
  return {
    title: "Não foi possível salvar a planta.",
    hint: "Verifique sua conexão e tente novamente. Se o problema continuar, recarregue a página.",
    technical,
  };
}
