import { apiFetch, type IntegrationConnectionProvisioned } from "./api";

/**
 * Chamadas da 99Food que so a tela de Integracoes usa.
 *
 * Fora do objeto `api` (que mora no pacote de entrada) de proposito: a rota
 * de Entregas ficou a 400,05 de 400 KiB, e o que so uma tela preguicosa usa
 * nao tem por que viajar em todas.
 */

/** Previa/resultado do envio do cardapio a 99Food. */
export type NinetyNineFoodMenuSummary = {
  items: number;
  categories: number;
  skipped: Array<{ productId: string; name: string; reason: string }>;
};

const merchantPath = (publicId: string, rest: string) =>
  `/integrations/connections/${encodeURIComponent(publicId)}/merchant/${rest}`;

export const ninetyNineFoodApi = {
  /** O servidor ja tem o aplicativo da 99Food (APP ID e secret)? */
  onboarding(token: string) {
    return apiFetch<{ managedCredentialsAvailable: boolean; appId: string | null }>(
      "/integrations/ninetynine-food/onboarding",
      { token },
    );
  },
  /** "Conectar 99Food": conexao com as credenciais da plataforma. */
  createManagedConnection(
    token: string,
    body: { displayName?: string; brandId?: string | null },
  ) {
    return apiFetch<IntegrationConnectionProvisioned>(
      "/integrations/ninetynine-food/connections",
      { method: "POST", token, body },
    );
  },
  /** Link para a loja autorizar o MaWall na 99Food (autoatendimento). */
  authorizationUrl(token: string, publicId: string) {
    return apiFetch<{ url: string }>(merchantPath(publicId, "authorization-url"), {
      token,
    });
  },
  /** Previa do cardapio que subiria para a 99Food (sem rede). */
  menuPreview(token: string, publicId: string) {
    return apiFetch<NinetyNineFoodMenuSummary>(merchantPath(publicId, "menu-upload"), {
      token,
    });
  },
  /** Envia o cardapio inteiro; a 99Food processa em segundo plano. */
  uploadMenu(token: string, publicId: string) {
    return apiFetch<NinetyNineFoodMenuSummary & { taskId: string | null; linked: number }>(
      merchantPath(publicId, "menu-upload"),
      { method: "POST", token },
    );
  },
  /** Andamento: 0 esperando, 1 ok, 2 falhou, 3 vai repetir, 4 rodando. */
  menuTask(token: string, publicId: string, taskId: string) {
    return apiFetch<{ taskId: string; status: number | null; message: string | null }>(
      merchantPath(publicId, `menu-upload/${encodeURIComponent(taskId)}`),
      { token },
    );
  },
  /**
   * Pedidos de cancelamento/reembolso do CLIENTE: a loja decide (ligado) ou o
   * atendimento da 99Food decide (desligado).
   */
  setCustomerRequests(
    token: string,
    publicId: string,
    body: { cancel: boolean; refund: boolean },
  ) {
    return apiFetch<{ cancel: boolean; refund: boolean }>(
      merchantPath(publicId, "customer-requests"),
      { method: "PUT", token, body },
    );
  },
};
