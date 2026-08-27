import { prefersReducedMotion } from './motion.ts';

/**
 * O VOO ATÉ A SACOLA — a resposta visual de que o toque em "+" fez alguma
 * coisa, sem abrir camada nenhuma.
 *
 * Um clone da foto do item (ou um ponto de 12px, quando o item não tem foto)
 * sai de onde o dedo tocou e voa num ARCO até a pill flutuante do celular — ou
 * até o painel do pedido, no desktop. Ao aterrissar, o badge de contagem dá um
 * pulso de mola. É puro adorno declarado como adorno: TUDO aqui é `try/catch`
 * e retorno cedo — nenhuma falha de animação pode custar um item que já foi
 * somado à sacola.
 *
 * AS LEIS DO MOVIMENTO valem inteiras:
 *   - duração `--store-dur-hero` e curvas lidas DOS TOKENS em runtime;
 *   - só transform e opacity — o arco é um keyframe intermediário 40px acima
 *     da reta, nunca top/left animados;
 *   - spring SÓ no pulso do badge (entrada, transform);
 *   - `prefersReducedMotion()` consultado NA HORA: sem voo e sem pulso — o
 *     número do badge trocar já é a confirmação.
 *
 * POR QUE O ALVO É MEDIDO EM DOIS TEMPOS: quem chama captura o RETÂNGULO DE
 * ORIGEM de forma síncrona (o card ainda existe debaixo do dedo), mas o alvo
 * só é resolvido dois quadros depois — na PRIMEIRA adição a pill ainda nem
 * está no DOM quando o clique roda, porque o React só a monta no commit
 * seguinte. E o pouso mira o TRILHO fixo da pill (`.shop-orderbar`), não o
 * botão: o botão entra em cena animado por transform, e medir um elemento no
 * meio da própria entrada devolveria um ponto que já não é verdade.
 */
export function flyToCart({
  from,
  imageUrl,
}: {
  /** Onde o voo começa — capturado pelo chamador ANTES de qualquer unmount. */
  from: DOMRect | null;
  imageUrl?: string | null;
}): void {
  try {
    if (!from || from.width <= 0) return;
    if (prefersReducedMotion()) return;
    if (typeof Element.prototype.animate !== 'function') return;
    // Dois rAF: o primeiro ainda pode rodar antes do commit do React que
    // monta a pill; o segundo garante o DOM do estado novo.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        try {
          launch(from, imageUrl ?? null);
        } catch {
          // Adorno: falhar em silêncio é o comportamento correto.
        }
      });
    });
  } catch {
    // Idem.
  }
}

function launch(from: DOMRect, imageUrl: string | null): void {
  const landing = findLanding();
  if (!landing) return;
  const styles = getComputedStyle(document.documentElement);
  const duration = Number.parseFloat(styles.getPropertyValue('--store-dur-hero'));
  const easing = styles.getPropertyValue('--store-ease-enter').trim();
  if (!Number.isFinite(duration) || duration <= 0 || !easing) return;

  const size = imageUrl ? 48 : 12;
  const node = document.createElement('div');
  node.setAttribute('aria-hidden', 'true');
  node.className = imageUrl ? 'shop-fly' : 'shop-fly shop-fly--dot';
  // `background-image` num nó SEM texto — a regra da loja proíbe imagem atrás
  // de texto, e é por isso que o clone não é um <img>: se a URL falhar, fica o
  // campo de cor do próprio clone em vez de um ícone de imagem quebrada.
  if (imageUrl) {
    node.style.backgroundImage = `url("${imageUrl.replace(/["\\]/g, '\\$&')}")`;
  }
  node.style.width = `${size}px`;
  node.style.height = `${size}px`;
  node.style.left = `${from.left + from.width / 2 - size / 2}px`;
  node.style.top = `${from.top + from.height / 2 - size / 2}px`;
  document.body.appendChild(node);

  const dx = landing.x - (from.left + from.width / 2);
  const dy = landing.y - (from.top + from.height / 2);
  const flight = node.animate(
    [
      { transform: 'translate(0px, 0px) scale(1)', opacity: 1, offset: 0 },
      {
        // O ARCO: no meio do caminho o clone está 40px ACIMA da reta — é o que
        // faz o movimento se ler como "jogado na sacola", não "arrastado".
        transform: `translate(${dx / 2}px, ${dy / 2 - 40}px) scale(0.6)`,
        opacity: 0.85,
        offset: 0.5,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(0.2)`,
        opacity: 0.6,
        offset: 1,
      },
    ],
    { duration, easing, fill: 'forwards' },
  );
  const done = () => {
    node.remove();
    bounceBadge();
  };
  flight.addEventListener('finish', done);
  flight.addEventListener('cancel', () => node.remove());
}

/**
 * Onde o voo TERMINA. A pill do celular quando ela existe e está pintada;
 * senão o badge (ou o título) do painel lateral do desktop. Medimos o TRILHO
 * `.shop-orderbar` — que não é animado — e não o botão, que pode estar no meio
 * da própria entrada por transform.
 */
function findLanding(): { x: number; y: number } | null {
  const bar = document.querySelector<HTMLElement>('.shop-orderbar');
  if (bar) {
    const rect = bar.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }
  for (const selector of ['.shop-aside__badge', '.shop-aside__title']) {
    const target = document.querySelector<HTMLElement>(selector);
    if (!target) continue;
    const rect = target.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }
  return null;
}

/**
 * O PULSO DO BADGE na aterrissagem: scale 1 → 1.25 → 1 com a curva de mola.
 * Spring em ENTRADA e em TRANSFORM, exatamente onde a lei permite. O alvo é
 * resolvido agora (e não no lançamento) porque na primeira adição o badge
 * nasce durante o voo.
 */
function bounceBadge(): void {
  try {
    if (prefersReducedMotion()) return;
    const badge =
      document.querySelector<HTMLElement>('.shop-orderbar__count') ??
      document.querySelector<HTMLElement>('.shop-aside__badge');
    if (!badge || badge.getBoundingClientRect().width <= 0) return;
    if (typeof badge.animate !== 'function') return;
    const styles = getComputedStyle(document.documentElement);
    const duration = Number.parseFloat(
      styles.getPropertyValue('--store-dur-standard'),
    );
    const easing = styles.getPropertyValue('--store-ease-spring').trim();
    if (!Number.isFinite(duration) || duration <= 0 || !easing) return;
    badge.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.25)', offset: 0.5 },
        { transform: 'scale(1)' },
      ],
      { duration, easing },
    );
  } catch {
    // Adorno.
  }
}
