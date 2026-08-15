/**
 * Quanto do rodape o TECLADO VIRTUAL esta comendo, em pixels.
 *
 * `position: fixed` se ancora no layout viewport, e o layout viewport NAO
 * encolhe quando o teclado sobe (`interactive-widget=resizes-visual`, o
 * padrao). Resultado no app do garcom: com o campo de valor em foco, o botao
 * "Registrar R$ X" ficava ATRAS do teclado, e ele precisava fechar o teclado
 * so para achar o botao — com o cliente esperando. Mesma coisa no
 * ModifierSheet: com a nota focada, o "Adicionar" do rodape sumia.
 *
 * Sao DUAS metades e nenhuma e opcional:
 *  - `interactive-widget=resizes-content` no viewport do index.html resolve
 *    Chrome/Android;
 *  - o Safari do iOS nao implementa `interactive-widget`, entao la a unica
 *    fonte de verdade e a `visualViewport`. Este modulo e essa metade: ele
 *    mede e escreve o resultado em `--wt-keyboard-inset`, que o CSS soma no
 *    `bottom` das barras fixas e no `padding-bottom` do conteudo.
 *
 * `env(keyboard-inset-height)` seria a resposta mais limpa da especificacao,
 * mas exige `navigator.virtualKeyboard.overlaysContent = true` — Chromium-only
 * E desliga qualquer redimensionamento automatico, ou seja, cobertura
 * estritamente pior do que as duas metades acima.
 *
 * ESTE ARQUIVO E `.js` COM `.d.ts` AO LADO de proposito, e nao `.ts`: a
 * aritmetica do recuo nao pode ser provada no navegador — o painel de preview
 * congela eventos de viewport e nao tem teclado de software para abrir. A
 * unica prova honesta e alimentar `keyboardInsetFrom` com triplas sinteticas
 * a partir de um teste `node --test`, e para isso o modulo precisa ser
 * importavel por `.mjs`. Mesmo padrao de `payment-error-code.js`.
 */

/** Nome da variavel CSS que as barras fixas consomem. */
export const KEYBOARD_INSET_PROPERTY = "--wt-keyboard-inset";

/**
 * Abaixo disto o recuo NAO e teclado.
 *
 * No iOS a barra de URL colapsa/expande ao rolar e produz uma diferenca de
 * ~20-40px entre `innerHeight` e a altura visual. Tratar isso como teclado
 * faria as barras fixas subirem e descerem durante a rolagem normal.
 */
export const KEYBOARD_INSET_NOISE_PX = 60;

/**
 * O recuo em pixels, arredondado, ja com o ruido descartado.
 *
 * Subtrair `offsetTop` e obrigatorio: o iOS tambem ROLA o viewport visual ao
 * focar um campo, e ignorar isso super-relata o recuo — a barra pula alto
 * demais e depois cai, que e pior do que nao mexer.
 *
 * @param {{ innerHeight: number, visualHeight: number, offsetTop: number }} amostra
 * @returns {number}
 */
export function keyboardInsetFrom(amostra) {
  const { innerHeight, visualHeight, offsetTop } = amostra ?? {};
  if (
    !Number.isFinite(innerHeight) ||
    !Number.isFinite(visualHeight) ||
    !Number.isFinite(offsetTop)
  ) {
    return 0;
  }
  const recuo = innerHeight - visualHeight - offsetTop;
  if (!(recuo > KEYBOARD_INSET_NOISE_PX)) return 0;
  return Math.round(recuo);
}

/**
 * Liga a medicao e devolve a funcao que desliga.
 *
 * Feature-detected: sem `visualViewport` (desktop antigo, jsdom, o container
 * do gate) nao ha o que medir e a variavel simplesmente nunca e escrita — o
 * CSS ja usa `var(--wt-keyboard-inset, 0px)`, entao o fallback e o
 * comportamento de hoje.
 *
 * @returns {() => void}
 */
export function watchKeyboardInset() {
  if (typeof window === "undefined") return () => {};
  const viewport = window.visualViewport;
  if (!viewport) return () => {};

  const root = document.documentElement;
  let frame = 0;
  let aplicado = -1;

  const escrever = () => {
    frame = 0;
    const proximo = keyboardInsetFrom({
      innerHeight: window.innerHeight,
      visualHeight: viewport.height,
      offsetTop: viewport.offsetTop,
    });
    // Sem esta comparacao a escrita acontece a cada evento — e `resize` e
    // `scroll` disparam em rajada durante a animacao do teclado, o que aparece
    // como tremor na barra.
    if (proximo === aplicado) return;
    aplicado = proximo;
    if (proximo === 0) root.style.removeProperty(KEYBOARD_INSET_PROPERTY);
    else root.style.setProperty(KEYBOARD_INSET_PROPERTY, `${proximo}px`);
  };

  const agendar = () => {
    if (frame !== 0) return;
    frame = window.requestAnimationFrame(escrever);
  };

  viewport.addEventListener("resize", agendar);
  viewport.addEventListener("scroll", agendar);
  agendar();

  return () => {
    if (frame !== 0) window.cancelAnimationFrame(frame);
    viewport.removeEventListener("resize", agendar);
    viewport.removeEventListener("scroll", agendar);
    root.style.removeProperty(KEYBOARD_INSET_PROPERTY);
  };
}
