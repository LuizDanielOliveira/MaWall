/**
 * BARRA DE ABAS do rodape.
 *
 *   <TabBar
 *     label={t("abas")}
 *     tabs={[{ key: "agora", label: "Agora", icon: "bolt" },
 *            { key: "numeros", label: "Numeros", icon: "chart", badge: 2 }]}
 *     value={aba}
 *     onChange={setAba}
 *   />
 *
 * O REALCE MUDA NO MESMO QUADRO DO TOQUE: o clique escreve no DOM (posicao do
 * realce e `aria-selected`) antes de avisar quem usa, e o aviso (`onChange`)
 * vai dentro de `startTransition`, entao o navegador pinta o realce antes de o
 * conteudo da aba renderizar. O realce anda so por `transform`.
 * Respeita `--sab` (barra de gestos do iPhone). Setas esquerda/direita trocam
 * de aba pelo teclado.
 */
import { startTransition, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { Icon, type IconName } from "./Icon";
import { cx, enableActiveStates } from "./layers";
import { t } from "./t";

enableActiveStates();

export type TabBarTab = { key: string; label: string; icon: IconName; badge?: number };

export type TabBarProps = {
  tabs: TabBarTab[];
  value: string;
  onChange: (key: string) => void;
  /** Nome da lista de abas para o leitor de tela. */
  label?: string;
  className?: string;
};

function paint(bar: HTMLElement | null, key: string, index: number) {
  if (!bar) return;
  bar.style.setProperty("--dn-tab-i", String(Math.max(0, index)));
  for (const tab of Array.from(bar.querySelectorAll<HTMLElement>("[data-tab]"))) {
    const on = tab.dataset.tab === key;
    tab.setAttribute("aria-selected", on ? "true" : "false");
    tab.tabIndex = on ? 0 : -1;
  }
}

export function TabBar({ tabs, value, onChange, label, className }: TabBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const index = Math.max(
    0,
    tabs.findIndex((tab) => tab.key === value),
  );

  // Quem usa pode recusar a troca (nao muda `value`): a barra volta a mostrar
  // o que vale a cada render.
  useLayoutEffect(() => {
    paint(barRef.current, value, index);
  });

  const select = (key: string, next: number) => {
    paint(barRef.current, key, next);
    if (key !== value) startTransition(() => onChange(key));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const current = tabs.findIndex((tab) => tab.key === (document.activeElement as HTMLElement | null)?.dataset?.tab);
    const next = ((current < 0 ? index : current) + step + tabs.length) % tabs.length;
    const button = Array.from(barRef.current?.querySelectorAll<HTMLElement>("[data-tab]") ?? []).find(
      (element) => element.dataset.tab === tabs[next].key,
    );
    button?.focus();
    select(tabs[next].key, next);
  };

  return (
    <nav className={cx("dn-tabs", className)}>
      <div
        ref={barRef}
        className="dn-tabs__list"
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        style={{ "--dn-tabs": tabs.length, "--dn-tab-i": index } as CSSProperties}
      >
        <span className="dn-tabs__ind" aria-hidden="true" />
        {tabs.map((tab, position) => {
          const on = tab.key === value;
          const count = tab.badge && tab.badge > 0 ? tab.badge : 0;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              data-tab={tab.key}
              className="dn-press dn-tab"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              onClick={() => select(tab.key, position)}
            >
              <span className="dn-tab__icon">
                <Icon name={tab.icon} />
                {count > 0 ? (
                  <span className="dn-badge dn-tab__badge" aria-hidden="true">
                    {count > 99 ? "99+" : count}
                  </span>
                ) : null}
              </span>
              <span className="dn-tab__label">{tab.label}</span>
              {count > 0 ? (
                <span className="dn-sr">{count > 99 ? t("badgeMany") : t("badge", { count })}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
