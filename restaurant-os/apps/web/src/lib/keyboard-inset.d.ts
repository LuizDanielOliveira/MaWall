export declare const KEYBOARD_INSET_PROPERTY: "--wt-keyboard-inset";

export declare const KEYBOARD_INSET_NOISE_PX: number;

export type ViewportSample = {
  /** `window.innerHeight` — a altura do layout viewport. */
  innerHeight: number;
  /** `visualViewport.height` — o que sobra depois do teclado. */
  visualHeight: number;
  /** `visualViewport.offsetTop` — o quanto o iOS ja rolou o viewport visual. */
  offsetTop: number;
};

export declare function keyboardInsetFrom(sample: ViewportSample): number;

export declare function watchKeyboardInset(): () => void;
