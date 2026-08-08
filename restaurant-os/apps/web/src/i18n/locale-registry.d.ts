export type LocaleRegistryDependencies = {
  loadBundle: (locale: string, part: string | null) => Promise<unknown>;
  applyBundle: (locale: string, bundle: unknown, part: string | null) => void;
  activeLocale: () => string;
};

export type LocaleRegistry = {
  ensureCore: (locale: string) => Promise<void>;
  ensurePart: (part: string) => Promise<void>;
  prepareLocale: (locale: string) => Promise<void>;
  /** Chamado DEPOIS do changeLanguage — ver `locale-registry.js`. */
  commitLocale: (locale: string) => void;
  state: () => {
    loaded: string[];
    requestedParts: string[];
    inFlight: string[];
    targetLocale: string | null;
  };
};

export function createLocaleRegistry(
  dependencies: LocaleRegistryDependencies,
): LocaleRegistry;
