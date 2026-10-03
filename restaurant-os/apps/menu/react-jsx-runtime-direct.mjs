/**
 * O RUNTIME DO JSX EM ESM, SO NO BUILD (onda R4, 03/10/2026).
 *
 * Cada elemento JSX da loja vira `jsx(...)`/`jsxs(...)` importado de
 * `react/jsx-runtime`, que e CommonJS: sem este modulo, o bundler escreve
 * `(0,X.jsx)(...)` em cada um dos ~2.560 elementos. Aqui as tres funcoes sao
 * lidas uma vez e reexportadas como `const` ESM — as MESMAS funcoes do pacote,
 * que nao usam `this` — e cada elemento passa a ser uma chamada direta. Ver o
 * cabecalho de `react-direct.mjs` e o plugin `menu-react-direct` do
 * `vite.config.ts`.
 */
import { Fragment as runtimeFragment, jsx as runtimeJsx, jsxs as runtimeJsxs } from "react/jsx-runtime";

export const Fragment = runtimeFragment;
export const jsx = runtimeJsx;
export const jsxs = runtimeJsxs;
