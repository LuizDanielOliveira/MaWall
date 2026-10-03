/**
 * O REACT DA LOJA EM ESM, SO NO BUILD (onda R4, 03/10/2026).
 *
 * O React 19 publica so CommonJS. Importado de um modulo ESM, o bundler o
 * embrulha num objeto (`__toESM(require_react())`) e cada uso vira leitura de
 * propriedade desse objeto, chamada com `(0, X.useState)(...)` para nao passar
 * `this`. A loja tem ~750 chamadas assim (hooks) e ~2.560 do JSX (ver
 * `react-jsx-runtime-direct.mjs`): 9 a 20 caracteres por chamada, em todo
 * pedaco, so de cerimonia de interoperabilidade.
 *
 * Este modulo le as propriedades UMA vez e as reexporta como `const` ESM. O
 * bundler passa a ligar cada uso direto ao nome (`a(...)` depois do
 * minificador), e o comportamento e o mesmo: sao as MESMAS funcoes e os
 * MESMOS objetos do React (identidade preservada — `Suspense`, `Fragment` e
 * `Component` sao os do pacote), nenhuma delas usa `this`, e a leitura
 * acontece quando o React ja foi avaliado (o `import` abaixo).
 *
 * Quem usa: so os fontes de `src/` da loja, pelo plugin `menu-react-direct`
 * do `vite.config.ts`. O `react-dom` e o proprio React continuam lendo o
 * pacote original. Dev e testes nao passam por aqui.
 *
 * Um nome que a loja importar e nao estiver na lista abaixo REPROVA o build
 * ("is not exported"): faltar aqui e erro alto, nunca `undefined` calado.
 */
import {
  Component as reactComponent,
  Fragment as reactFragment,
  StrictMode as reactStrictMode,
  Suspense as reactSuspense,
  createContext as reactCreateContext,
  createElement as reactCreateElement,
  forwardRef as reactForwardRef,
  lazy as reactLazy,
  memo as reactMemo,
  useCallback as reactUseCallback,
  useContext as reactUseContext,
  useEffect as reactUseEffect,
  useId as reactUseId,
  useImperativeHandle as reactUseImperativeHandle,
  useLayoutEffect as reactUseLayoutEffect,
  useMemo as reactUseMemo,
  useRef as reactUseRef,
  useState as reactUseState,
  useSyncExternalStore as reactUseSyncExternalStore,
} from "react";

export const Component = reactComponent;
export const Fragment = reactFragment;
export const StrictMode = reactStrictMode;
export const Suspense = reactSuspense;
export const createContext = reactCreateContext;
export const createElement = reactCreateElement;
export const forwardRef = reactForwardRef;
export const lazy = reactLazy;
export const memo = reactMemo;
export const useCallback = reactUseCallback;
export const useContext = reactUseContext;
export const useEffect = reactUseEffect;
export const useId = reactUseId;
export const useImperativeHandle = reactUseImperativeHandle;
export const useLayoutEffect = reactUseLayoutEffect;
export const useMemo = reactUseMemo;
export const useRef = reactUseRef;
export const useState = reactUseState;
export const useSyncExternalStore = reactUseSyncExternalStore;
