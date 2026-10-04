export type PowerMode = "full" | "lite";
export type PowerPreference = "auto" | PowerMode;

export declare const POWER_PREFERENCE_KEY: "ros-power";
export declare const POWER_ATTRIBUTE: "data-ros-power";

type PowerEnv = {
  localStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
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

export declare function startPowerMode(env?: PowerEnv): Promise<PowerMode>;

export declare function readPowerPreference(env?: PowerEnv): PowerPreference;

export declare function setPowerPreference(
  preference: PowerPreference,
  env?: PowerEnv,
): Promise<PowerMode>;
