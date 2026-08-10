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

export type Step = 'menu' | 'checkout' | 'address' | 'done';

export type Route = {
  step: Step;
  /**
   * O token do acompanhamento, quando o caminho e `/pedir/:slug/p/:token`.
   * Opaco: 32 bytes emitidos pelo servidor, nunca inspecionado aqui.
   */
  token?: string;
};

/**
 * O segmento de cada passo. Em portugues porque o endereco e lido por quem
 * pede, e nao por quem programa — e ele aparece na barra e no historico.
 */
const SEGMENT: Record<Exclude<Step, 'menu'>, string> = {
  checkout: 'fechar',
  address: 'endereco',
  done: 'enviado',
};

/**
 * O slug vem do caminho: `/pedir/:slug`. Uma expressao regular resolve, e ela
 * casa PREFIXO — o que vem depois e o passo, e por isso a classe de caracteres
 * nao inclui `/`.
 */
const SLUG = /^\/pedir\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])(\/.*)?$/;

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

  for (const [step, segment] of Object.entries(SEGMENT)) {
    if (rest === `/${segment}`) return { step: step as Step };
  }
  return { step: 'menu' };
}

/** Passo -> caminho. O inverso exato de `routeFromPath`. */
export function pathFor(slug: string, route: Route): string {
  const base = `/pedir/${slug}`;
  if (route.token) return `${base}/p/${route.token}`;
  if (route.step === 'menu') return base;
  return `${base}/${SEGMENT[route.step]}`;
}
