const PIX_ONLINE_UNAVAILABLE_MESSAGE = "Pix online indisponivel neste momento";

/**
 * Dinheiro nao usa o default fechado como se fosse uma resposta autoritativa.
 * O QR integrado so aparece depois que a API moderna devolveu explicitamente
 * PUBLIC_PIX_ONLINE=true; resposta antiga, carregamento e erro ficam em hold.
 */
export function canOfferPixOnline(state) {
  return (
    state?.releaseCapabilitiesKnown === true &&
    state.releaseCapabilities?.PUBLIC_PIX_ONLINE === true
  );
}

/**
 * O stop-ship novo responde 409; a indisponibilidade antiga do provider usa
 * 503. O 409 precisa tambem carregar a mensagem especifica para nao vestir um
 * conflito financeiro real (por exemplo, outra cobranca ativa) de capability
 * desligada.
 */
export function isPixOnlineUnavailableError(error) {
  if (error === null || typeof error !== "object") return false;
  if (error.status === 503) return true;
  if (error.status !== 409) return false;

  const payload =
    error.payload !== null && typeof error.payload === "object"
      ? error.payload
      : null;
  const payloadMessage =
    payload && "message" in payload ? payload.message : null;

  return (
    error.message === PIX_ONLINE_UNAVAILABLE_MESSAGE ||
    payloadMessage === PIX_ONLINE_UNAVAILABLE_MESSAGE
  );
}
