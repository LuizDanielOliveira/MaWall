import { useEffect, useRef } from 'react';
import type { MenuSection } from '../state/menu-view';
import { preferredScrollBehavior } from '../state/motion';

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
              <span>{section.name}</span>
              <em>{section.total}</em>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
