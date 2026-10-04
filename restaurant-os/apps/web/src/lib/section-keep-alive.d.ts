export type KeptSections = {
  /** Ordem no DOM: a de entrada, nunca reordenada. */
  readonly order: readonly string[];
  /** Recencia: a ativa primeiro, a que sai por ultimo. */
  readonly recency: readonly string[];
};

export declare const KEEP_ALIVE_SECTIONS: readonly string[];
export declare const KEEP_ALIVE_LIMIT: number;
export declare const EMPTY_KEPT_SECTIONS: KeptSections;

export declare function isKeepAliveSection(section: string): boolean;

export declare const SHELL_LAYER_SELECTOR: string;

export declare function hasOpenSectionLayer(doc?: Document): boolean;

export declare function visitKeptSection(
  state: KeptSections,
  next: string,
  options?: { limit?: number; drop?: readonly string[] },
): KeptSections;

export declare function renderedKeptSections(
  state: KeptSections,
  active: string,
  allowed: (section: string) => boolean,
): string[];
