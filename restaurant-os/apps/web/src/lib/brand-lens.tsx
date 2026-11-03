import { createContext, useContext } from "react";
import type { StorefrontBrand } from "./api";

/*
 * A MARCA ATIVA DO PAINEL.
 *
 * E uma lente, nao uma conta: o login, o token e a filial continuam os mesmos, e
 * nada do que esta fora da lente deixa de acontecer. Por isso mora no aparelho
 * (cada tablet da cozinha segue vendo tudo) e so aparece para quem administra a
 * filial e tem duas marcas ou mais. Esconder aqui nao e seguranca: a API continua
 * sendo a autoridade do que cada um pode ver.
 */
export const NO_BRANDS: StorefrontBrand[] = [];

/*
 * A LOJA PRINCIPAL ENTRA NO SELETOR COMO A MARCA No 1.
 *
 * A loja da filial nao tem linha em `Brand`: os pedidos dela sao os sem marca.
 * Este id e o mesmo `none` que Pedidos e Relatorios mandam para o servidor.
 */
export const MAIN_STORE_ID = "none";

/** O id para gravar: a loja principal nao tem marca. */
export function realBrandId(brandId: string | null) {
  return brandId === MAIN_STORE_ID ? null : brandId;
}

export type BrandLens = {
  token: string | null;
  /** Quem pode criar marca, mesmo antes de existir a segunda. */
  canManage: boolean;
  canViewReports: boolean;
  /** Duas marcas ou mais: o seletor aparece e as telas podem recortar. */
  enabled: boolean;
  brands: StorefrontBrand[];
  activeBrandId: string | null;
  activeBrand: StorefrontBrand | null;
  selectBrand: (brandId: string | null) => void;
  menuOpen: boolean;
  /** Sobe a cada troca feita pela pessoa; e so isso que anima. */
  switchCount: number;
  toggleMenu: (anchor: HTMLElement) => void;
  closeMenu: () => void;
  openNewBrand: () => void;
};

const OUTSIDE_PROVIDER: BrandLens = {
  token: null,
  canManage: false,
  canViewReports: false,
  enabled: false,
  brands: NO_BRANDS,
  activeBrandId: null,
  activeBrand: null,
  selectBrand: () => undefined,
  menuOpen: false,
  switchCount: 0,
  toggleMenu: () => undefined,
  closeMenu: () => undefined,
  openNewBrand: () => undefined,
};

export const BrandLensContext = createContext<BrandLens>(OUTSIDE_PROVIDER);

export function useBrandLens() {
  return useContext(BrandLensContext);
}
