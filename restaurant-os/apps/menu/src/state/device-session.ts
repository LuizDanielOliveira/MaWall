/**
 * O PERFIL DE DISPOSITIVO DO PROVEDOR, SO ONDE ELE SERVE (achado m5, 02/10/2026).
 *
 * O `security.js` do Mercado Pago publica `window.MP_DEVICE_SESSION_ID`, que o
 * cartao le na hora de selar (`card-tokenization.ts`) e que pesa na decisao do
 * antifraude — a primeira cobranca real desta loja voltou
 * `cc_rejected_high_risk` sem ele. Ate 02/10 o `serve.mjs` punha a tag no
 * `<head>` de TODA pagina: quem so olhava o cardapio baixava e executava um
 * script de terceiro (mais o widget que ele busca) na primeira tela. O provedor
 * documenta a tag "no seu checkout" (`view="checkout"`); e e aqui que ela nasce
 * agora: quando o fechamento abre numa loja que oferece cartao online.
 *
 * O NONCE VEM DA PROPRIA POLITICA DESTA RESPOSTA. `serve.mjs` continua
 * costurando um nonce novo por requisicao no `script-src` (e a mesma politica
 * de antes, byte a byte). O `security.js` propaga o nonce da propria tag para o
 * widget que injeta — por isso a tag criada aqui leva o nonce. Sem nonce na
 * politica (vite preview, dev, um build cuja politica mudou de forma) nada e
 * carregado: cobranca sem perfil, que e o desfecho de sempre sem o servidor.
 *
 * Uma vez por pagina: o script e global e reentrar so duplicaria a coleta.
 *
 * DESDE A REVISAO DE PAGAMENTO DA R1+R2 (m-C): a coleta tambem comeca na
 * SACOLA (`CartScreen`) e ao abrir "+ Novo cartao" na carteira da conta
 * (`AccountWallet`). So no fechamento, o script tinha poucos segundos para
 * chegar antes do "Pagar" — e `esperarPerfilDeDispositivo` espera no maximo
 * 1,5 s: num 3G lento o cartao salvo + CVV selava sem perfil, o defeito mudo
 * de 27/08. Continua fora da Home.
 *
 * NOTA SOBRE UM COMENTARIO CONGELADO: `card-tokenization.ts` ainda diz que
 * "quem coloca o script na pagina e apps/menu/serve.mjs". Desde 02/10/2026 e
 * ESTE arquivo. O comentario mora num bloco com hash do trilho de pagamento e
 * so muda na proxima alteracao pinada daquele arquivo, com o motivo ao lado.
 */
export const DEVICE_SESSION_SCRIPT = 'https://www.mercadopago.com/v2/security.js';
let requested = false;

export function loadDeviceSession(): void {
  if (requested || typeof document === 'undefined') return;
  const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '';
  // A diretiva inteira, e o nonce em QUALQUER posicao dela: antivirus de
  // desktop (medido: Kaspersky) reescreve a politica do documento e poe as
  // origens dele na frente do `script-src`. Exigir o nonce logo depois do nome
  // da diretiva deixava sem perfil exatamente a maquina que mais o precisa.
  const directive = /(?:^|;)\s*script-src\s([^;]*)/.exec(policy)?.[1] ?? '';
  const nonce = directive.includes('https://www.mercadopago.com') ? /'nonce-([A-Za-z0-9+/=]{16,64})'/.exec(directive)?.[1] : undefined;
  if (!nonce) return;
  requested = true;
  const script = document.createElement('script');
  script.src = DEVICE_SESSION_SCRIPT;
  script.async = true;
  script.nonce = nonce;
  // Os mesmos atributos que o servidor escrevia (ver o comentario de
  // `withDeviceProfile` em `serve.mjs`): `view` diz em que tela a coleta
  // aconteceu; `output` mantem o par com um `<input id="deviceId">` opcional.
  script.setAttribute('view', 'checkout');
  script.setAttribute('output', 'deviceId');
  document.head.append(script);
}
