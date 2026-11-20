import { useEffect, useRef } from 'react';
import { shortCategoryName, type MenuSection } from '../state/menu-view';
import { preferredScrollBehavior, prefersReducedMotion } from '../state/motion';

/**
 * Largura BASE do sublinhado, em px — o mesmo valor de `width` na regra
 * `.shop-cats__underline`. O elemento é um só e vai ao chip ativo por
 * `translateX + scaleX`; a escala é `largura do chip / esta base`. Px e não rem
 * de propósito: com texto a 200% o rem cresce e a conta erraria a largura.
 */
const UNDERLINE_BASE_PX = 16;

/**
 * NAVEGAÇÃO POR CATEGORIA.
 *
 * Um componente, dois papéis: rail vertical fixo no desktop e faixa horizontal
 * rolável no mobile. A diferença é CSS — duplicar em dois componentes faria as
 * duas versões divergirem na primeira correção, que é como a categoria ativa
 * fica certa num tamanho de tela e errada no outro.
 *
 * A categoria ativa acompanha a rolagem (o pai mede e passa `activeId`) e a
 * faixa se auto-rola para mantê-la visível: sem isso, no celular, a pessoa rola
 * até "Sobremesas" e a faixa continua mostrando "Entradas" lá no começo.
 *
 * O SUBLINHADO é UM elemento, movido por WAAPI em vez de nascer e morrer em
 * cada chip: assim a marca DESLIZA de uma categoria à outra — a continuidade é
 * o que diz "é o mesmo indicador, mudou de lugar". Ele vive DENTRO da faixa
 * rolável (coordenadas de conteúdo, via `offset` do chip medido por
 * `getBoundingClientRect`), então rola junto sem conta de sincronização.
 * Duração e curva vêm dos tokens (`--store-dur-standard` + `--store-ease-enter`)
 * lidos no momento da animação; `prefersReducedMotion()` também é consultado na
 * hora — quem pediu movimento reduzido vê o sublinhado TROCAR de lugar, não
 * viajar.
 */
export function CategoryNav({
  sections,
  activeId,
  onPick,
}: {
  sections: MenuSection[];
  activeId: string | null;
  onPick: (id: string) => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const underlineRef = useRef<HTMLElement | null>(null);
  /** O último destino do sublinhado — o "de onde" da próxima viagem. */
  const underlineFrom = useRef<string | null>(null);

  useEffect(() => {
    const list = listRef.current;
    const active = activeRef.current;
    if (!list || !active) return;
    // Só no eixo horizontal e só quando a faixa realmente rola: chamar
    // scrollIntoView no rail vertical do desktop arrastaria a PÁGINA inteira.
    if (list.scrollWidth <= list.clientWidth) return;
    const target =
      active.offsetLeft - list.clientWidth / 2 + active.clientWidth / 2;
    list.scrollTo({
      left: Math.max(0, target),
      behavior: preferredScrollBehavior(),
    });
  }, [activeId]);

  useEffect(() => {
    const list = listRef.current;
    const underline = underlineRef.current;
    const active = activeRef.current;
    if (!list || !underline) return;
    // No rail vertical do desktop o sublinhado é `display: none` — e sem chip
    // ativo não há onde estar. Nos dois casos ele some e esquece o "de onde":
    // reaparecer viajando desde uma posição de outro layout seria um risco
    // atravessando a tela.
    if (!active || underline.offsetParent === null) {
      underline.style.opacity = '0';
      underlineFrom.current = null;
      return;
    }
    const listRect = list.getBoundingClientRect();
    const chipRect = active.getBoundingClientRect();
    // rect é viewport; somar o scrollLeft devolve a coordenada DE CONTEÚDO,
    // estável mesmo com a faixa no meio de uma rolagem suave.
    const x = chipRect.left - listRect.left + list.scrollLeft;
    const next = `translateX(${x}px) scaleX(${chipRect.width / UNDERLINE_BASE_PX})`;
    const previous = underlineFrom.current;
    underline.style.opacity = '1';
    underline.style.transform = next;
    underlineFrom.current = next;
    if (!previous || previous === next || prefersReducedMotion()) return;
    const styles = getComputedStyle(list);
    const duration = Number.parseFloat(
      styles.getPropertyValue('--store-dur-standard'),
    );
    const easing = styles.getPropertyValue('--store-ease-enter').trim();
    // Sem token não há duração inventada aqui: o sublinhado apenas troca de
    // lugar, que é o mesmo estado final.
    if (!Number.isFinite(duration) || duration <= 0 || !easing) return;
    if (typeof underline.animate !== 'function') return;
    underline.animate([{ transform: previous }, { transform: next }], {
      duration,
      easing,
    });
  }, [activeId, sections]);

  if (sections.length <= 1) return null;

  return (
    <nav className="shop-cats" aria-label="Categorias do cardápio">
      <div className="shop-cats__list" ref={listRef}>
        {sections.map((section) => {
          const active = section.id === activeId;
          return (
            <button
              key={section.id}
              ref={active ? activeRef : undefined}
              type="button"
              className={active ? 'shop-cats__item is-active' : 'shop-cats__item'}
              onClick={() => onPick(section.id)}
              aria-current={active ? 'true' : undefined}
            >
              {/* Na aba vai o nome curto ("Salgadas"); o leitor de tela ouve o inteiro. */}
              <span aria-hidden={shortCategoryName(section.name) !== section.name ? true : undefined}>{shortCategoryName(section.name)}</span>
              {shortCategoryName(section.name) !== section.name ? <span className="shop-sr">{section.name}</span> : null}
              <em>{section.total}</em>
            </button>
          );
        })}
        {/* O estado ativo já está no chip (`aria-current`); o traço é só o
            movimento, e leitor de tela não precisa ouvi-lo. */}
        <i className="shop-cats__underline" aria-hidden="true" ref={underlineRef} />
      </div>
    </nav>
  );
}
