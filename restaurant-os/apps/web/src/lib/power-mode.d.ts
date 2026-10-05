export type PowerMode = "full" | "lite";
export type PowerPreference = "auto" | PowerMode;

export declare const POWER_PREFERENCE_KEY: "ros-power";
export declare const POWER_ATTRIBUTE: "data-ros-power";

type PowerEnv = {
  localStorage?: Partial<Pick<Storage, "getItem" | "setItem" | "removeItem">> | null;
  navigator?: {
    platform?: string;
    userAgent?: string;
    maxTouchPoints?: number;
    userAgentData?: {
      platform?: string;
      getHighEntropyValues?: (
        hints: string[],
      ) => Promise<{ platform?: string; architecture?: string }>;
    };
  };
  document?: {
    documentElement: {
      setAttribute(name: string, value: string): void;
      removeAttribute(name: string): void;
    };
  };
};

export declare function resolvePowerMode(
  stored: string | null | undefined,
  hints: { platform?: string; architecture?: string } | null | undefined,
): PowerMode;

export declare function looksLikeMac(
  nav:
    | {
        platform?: string;
        userAgent?: string;
        userAgentData?: { platform?: string };
      }
    | null
    | undefined,
): boolean;

/** A dica mais nova decide; uma resposta superada devolve o modo atual. */
export declare function startPowerMode(env?: PowerEnv): Promise<PowerMode>;

/** A escolha desta aba vence a persistida, inclusive Automatico. */
export declare function readPowerPreference(env?: PowerEnv): PowerPreference;

/** Aplica antes de persistir; armazenamento recusado vale ate fechar a aba. */
export declare function setPowerPreference(
  preference: PowerPreference,
  env?: PowerEnv,
): Promise<PowerMode>;
