import "./tokens.css";
import "./foundations.css";
import "./theme-transition.css";

export * from "./motion";
export * from "./motion-config";
export * from "./motion-elements";
export * from "./BrandMark";
export * from "./theme";

export const ROS_UI_VERSION = "2" as const;
export const ROS_UI_SELECTOR = '[data-ui-version="2"]' as const;
export const rosUiRootProps = { "data-ui-version": ROS_UI_VERSION } as const;

export type RosDensity = "comfortable" | "compact";
