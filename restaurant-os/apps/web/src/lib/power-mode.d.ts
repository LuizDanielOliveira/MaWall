export type PowerMode = "full" | "lite";

export declare const POWER_PREFERENCE_KEY: "ros-power";
export declare const POWER_ATTRIBUTE: "data-ros-power";

export declare function resolvePowerMode(
  stored: string | null | undefined,
  hints: { platform?: string; architecture?: string } | null | undefined,
): PowerMode;

export declare function startPowerMode(env?: {
  localStorage?: Pick<Storage, "getItem"> | null;
  navigator?: {
    userAgentData?: {
      platform?: string;
      getHighEntropyValues?: (
        hints: string[],
      ) => Promise<{ platform?: string; architecture?: string }>;
    };
  };
  document?: {
    documentElement: { setAttribute(name: string, value: string): void };
  };
}): Promise<PowerMode>;
