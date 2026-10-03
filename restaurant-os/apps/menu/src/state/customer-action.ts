/**
 * `store: true` quando o link veio da LOJA (`#redefinir=`), e nao do e-mail: a
 * saida de um link vencido e diferente — quem veio da loja nao tem e-mail
 * para pedir outro (revisao de UX da R1, M4).
 */
export type CustomerAction = { kind: 'verify-email' | 'reset-password'; token: string | null; store?: true };

/**
 * Mail proofs stay in memory and never enter router state, storage or query strings.
 *
 * DOIS FORMATOS DE LINK PARA A MESMA ACAO (02/10/2026):
 *   - `#customer-action=reset-password&token=<t>` / `verify-email` — os links
 *     do e-mail de recuperacao (`store-customer-password.service.ts`);
 *   - `#redefinir=<t>` — o link de UMA vez que a LOJA gera no painel
 *     ("redefinir acesso", contrato c1, achado X9) para quem esqueceu a senha
 *     e nunca cadastrou e-mail. O atendente manda pelo WhatsApp; curto e em
 *     portugues porque a pessoa ve o link inteiro na conversa.
 * Os dois usam o MESMO token de recuperacao de 256 bits, de uso unico, e a
 * mesma rota de troca. O fragmento nunca vai a servidor nenhum (o navegador
 * nao o manda) e sai da barra de enderecos antes de qualquer rede.
 */
export function readCustomerAction(hash: string): CustomerAction | null {
  const params = new URLSearchParams(hash.slice(1));
  const shop = params.get('redefinir');
  const kind = shop !== null ? 'reset-password' : params.get('customer-action');
  if (kind !== 'verify-email' && kind !== 'reset-password') return null;
  const token = shop ?? params.get('token');
  return { kind, token: token && /^[A-Za-z0-9_-]{32,512}$/.test(token) ? token : null, ...(shop !== null ? { store: true as const } : {}) };
}
export function captureCustomerAction(location: Pick<Location, 'hash' | 'pathname' | 'search'>, history: Pick<History, 'state' | 'replaceState'>): CustomerAction | null {
  const action = readCustomerAction(location.hash);
  if (action) history.replaceState(history.state, '', location.pathname + location.search);
  return action;
}
