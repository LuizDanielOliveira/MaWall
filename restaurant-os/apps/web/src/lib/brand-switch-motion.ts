import { isLowPowerMode } from "../design-system/v2/theme";

/*
 * A animacao de "entrar em outra marca". Roda so quando a marca muda: trocar de
 * tela nao passa por aqui. Web Animations de proposito: nada de `key` para
 * reiniciar CSS, porque `key` desmontaria a tela e perderia o que esta aberto.
 * So `transform` e `opacity`, que o compositor faz sem refazer layout.
 */
const SWITCHING_CLASS = "ros-brand-switching";
const WASH_SCALE = 70;

function reducedMotion() {
  return Boolean(
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
}

export function playBrandSwitch() {
  if (typeof document === "undefined" || reducedMotion()) return;
  const root = document.documentElement;
  root.classList.add(SWITCHING_CLASS);
  window.setTimeout(() => root.classList.remove(SWITCHING_CLASS), 340);

  const content = document.querySelector<HTMLElement>(".app-content");
  if (isLowPowerMode()) {
    content?.animate([{ opacity: 0.4 }, { opacity: 1 }], {
      duration: 160,
      easing: "ease-out",
    });
    return;
  }

  content?.animate(
    [
      { opacity: 0, transform: "translateY(8px)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 320, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
  );
  document
    .querySelector<HTMLElement>("[data-brand-tile]")
    ?.animate(
      [
        { opacity: 0.2, transform: "scale(0.62) rotate(-10deg)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 420, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.3)" },
    );

  const origin = document
    .querySelector<HTMLElement>("[data-brand-origin]")
    ?.getBoundingClientRect();
  const wash = document.querySelector<HTMLElement>("[data-brand-wash]");
  if (!wash || !origin || origin.width === 0) return;
  wash.style.left = `${origin.left + origin.width / 2 - 20}px`;
  wash.style.top = `${origin.top + origin.height / 2 - 20}px`;
  wash.animate(
    [
      { opacity: 0.26, transform: "scale(0)" },
      { opacity: 0, transform: `scale(${WASH_SCALE})` },
    ],
    { duration: 620, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
  );
}
