/**
 * CADA PASSO TEM ENDERECO.
 *
 * Antes disto nao havia `pushState`, `replaceState` nem `popstate` em nenhum
 * arquivo da loja, e o preco era cobrado do cliente em quatro lugares: o botao
 * Voltar do Android no checkout SAIA do site levando a sacola junto; a rolagem
 * do cardapio continuava valendo no passo seguinte, jogando quem trocou de
 * tela para o meio dela; o foco de teclado caia no `body`; e nada do fluxo
 * podia ser recarregado nem compartilhado.
 *
 * O modulo e puro e mora fora do componente porque o mapa caminho <-> passo e
 * a peca que outra frente vai estender: o acompanhamento por token
 * (`/pedir/:slug/p/:token`) entra aqui como mais uma linha, e nao como um
 * segundo roteador ao lado deste. `token` ja existe no tipo por isso — o
 * caminho e reconhecido e devolvido HOJE, para que acrescentar a tela seja uma
 * mudanca de render e nao de roteamento.
 *
 * SEM biblioteca de router de proposito: `vite.config.ts` registra "sem router"
 * como decisao, e o que esta pagina precisa e um mapa de quatro linhas.
 */

import type { Fulfillment } from '../api';

export type Step = 'menu' | 'checkout' | 'address' | 'done' | 'product' | 'builder' | 'flavor' | 'cart' | 'card' | 'orders' | 'coupons' | 'account' | 'login';

export type Route = {
  step: Step;
  /**
   * O token do acompanhamento, quando o caminho e `/pedir/:slug/p/:token`.
   * Opaco: 32 bytes emitidos pelo servidor, nunca inspecionado aqui.
   */
  token?: string;
  /** A product id is opaque and preserves case. It never shares /p/:token. */
  param?: string;
};

/**
 * O segmento de cada passo. Em portugues porque o endereco e lido por quem
 * pede, e nao por quem programa — e ele aparece na barra e no historico.
 */
const SEGMENT: Record<Exclude<Step, 'menu'>, string> = {
  checkout: 'fechar',
  address: 'endereco',
  done: 'enviado',
  product: 'produto',
  builder: 'montar',
  flavor: 'sabor',
  cart: 'sacola',
  card: 'cartao',
  orders: 'pedidos',
  coupons: 'cupons',
  account: 'conta',
  login: 'entrar',
};

/**
 * O slug vem do caminho: `/pedir/:slug`. Uma expressao regular resolve, e ela
 * casa PREFIXO — o que vem depois e o passo, e por isso a classe de caracteres
 * nao inclui `/`.
 */
const SLUG = /^\/pedir\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])(\/.*)?$/;

/** O parametro do montador que carrega so o codigo do convite (`c.<CODIGO>`). */
export const INVITE_ROUTE_PREFIX = 'c.';
export const INVITE_ROUTE_CODE = /^c\.[2-9A-HJ-NP-Z]{8}$/;

/** O token do acompanhamento e opaco e hexadecimal; o resto nao e rota. */
const TOKEN = /^\/p\/([A-Za-z0-9_-]{16,128})\/?$/;

export function slugFromPath(pathname: string): string | null {
  return SLUG.exec(pathname.toLowerCase())?.[1] ?? null;
}

/**
 * Caminho -> passo. Qualquer sufixo desconhecido cai no cardapio, e nao numa
 * tela de erro: link velho compartilhado no WhatsApp tem de abrir a loja.
 */
export function routeFromPath(pathname: string): Route {
  const match = SLUG.exec(pathname.toLowerCase());
  if (!match) return { step: 'menu' };
  const rest = (match[2] ?? '').replace(/\/+$/, '') || '/';

  const tracked = TOKEN.exec(rest);
  // O token preserva a caixa original: `pathname.toLowerCase()` foi usado so
  // para casar o slug, que e minusculo por definicao.
  if (tracked) {
    const original = TOKEN.exec(pathname.slice(pathname.length - rest.length));
    return { step: 'done', token: original?.[1] ?? tracked[1] };
  }

  /*
   * O CONVITE DO "MEIO A MEIO A DOIS" (prototipo v7): `/pedir/:slug/m/:codigo`.
   * Curto de proposito — e o link que vai pelo WhatsApp. Ele abre o montador
   * com o parametro `c.<CODIGO>`; a pizza e a 1a metade vem do servidor.
   */
  const invited = /^\/m\/([2-9a-hj-np-z]{8})$/.exec(rest);
  if (invited) return { step: 'builder', param: `${INVITE_ROUTE_PREFIX}${invited[1].toUpperCase()}` };

  const parameterized = /^\/(produto|montar|sabor)\/([^/]+)$/.exec(rest);
  if (parameterized) {
    const original = pathname.replace(/\/+$/, '').split('/').at(-1)!;
    try {
      const param = decodeURIComponent(original);
      if (param.length > 0 && param.length <= 128 && !/[\s/#?\u0000-\u001f]/.test(param))
        return { step: parameterized[1] === 'produto' ? 'product' : parameterized[1] === 'sabor' ? 'flavor' : 'builder', param };
    } catch { /* Broken shared link falls back to the menu. */ }
    return { step: 'menu' };
  }

  for (const [step, segment] of Object.entries(SEGMENT)) {
    if (step === 'product' || step === 'builder' || step === 'flavor') continue;
    if (rest === `/${segment}`) return { step: step as Step };
  }
  return { step: 'menu' };
}

/** Passo -> caminho. O inverso exato de `routeFromPath`. */
export function pathFor(slug: string, route: Route): string {
  const base = `/pedir/${slug}`;
  if (route.token) return `${base}/p/${route.token}`;
  if (route.step === 'menu') return base;
  if (route.step === 'builder' && route.param && INVITE_ROUTE_CODE.test(route.param)) return `${base}/m/${route.param.slice(INVITE_ROUTE_PREFIX.length)}`;
  if (route.step === 'product' || route.step === 'builder' || route.step === 'flavor')
    return route.param ? `${base}/${SEGMENT[route.step]}/${encodeURIComponent(route.param)}` : base;
  return `${base}/${SEGMENT[route.step]}`;
}

/**
 * ONDE A PAGINA ABRE — a diferenca entre um comprovante e uma tela mentirosa.
 *
 * `/enviado` e `/p/:token` sao o MESMO passo com dois destinos diferentes, e a
 * distincao e a frente inteira do comprovante que sobrevive ao F5:
 *
 *   - `/enviado` depende de um pedido que vive em MEMORIA. Recarregar mostraria
 *     uma confirmacao sem pedido nenhum — a mentira mais cara que esta pagina
 *     pode contar. Por isso ele e rebaixado ao cardapio no boot.
 *   - `/p/:token` carrega o comprovante na propria URL. Ele reidrata do
 *     servidor e continua valendo depois de fechar a aba, trocar de aparelho ou
 *     mandar o link para quem esta esperando em casa.
 *
 * Funcao pura e fora do componente de proposito: e a decisao que o gate de
 * navegador NAO alcanca (ele sobe `apps/web`, nao esta loja), entao ela precisa
 * ser provavel por teste de unidade em vez de por clique.
 */
export function bootRoute(pathname: string): Route {
  const route = routeFromPath(pathname);
  if (route.step === 'done' && !route.token) return { step: 'menu' };
  return route;
}

/**
 * `/endereco` E UM PASSO QUE SO EXISTE NA ENTREGA.
 *
 * Um deep link (ou o Voltar/Avancar do navegador) pode abrir esse caminho com
 * a memoria em `PICKUP` — e ai a tela de endereco cotaria uma entrega que o
 * cliente nao escolheu. A modalidade e IMPOSTA pelo caminho: pisar em
 * `/endereco` vira entrega; qualquer outro passo restaura o que o historico
 * carimbou ou mantem o que esta.
 *
 * `historic` chega como `unknown` de proposito: `event.state` e o que alguem
 * gravou no historico do navegador, nao um tipo confiavel.
 */
export function restoredFulfillment(
  step: Step,
  historic: unknown,
  current: Fulfillment,
): Fulfillment {
  if (step === 'address') return 'DELIVERY';
  if (historic === 'PICKUP' || historic === 'DELIVERY') return historic;
  return current;
}

/**
 * O boot em `/endereco` contra as modalidades da LOJA.
 *
 * A imposicao acima assume que a entrega existe. Quando a loja nao entrega, o
 * passo degrada para o checkout — o cardapio continua a um Voltar de distancia
 * — em vez de abrir um formulario de CEP que so termina em recusa. `null` em
 * `fulfillment` significa "nao mexa": o padrao (retirada) ja esta certo.
 */
export function enforceAddressBoot(
  step: Step,
  deliveryAvailable: boolean,
): { step: Step; fulfillment: Fulfillment | null } {
  if (step !== 'address') return { step, fulfillment: null };
  return deliveryAvailable
    ? { step: 'address', fulfillment: 'DELIVERY' }
    : { step: 'checkout', fulfillment: null };
}
