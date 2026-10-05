import type { ReactNode } from "react";
import { useTheme } from "../../design-system/v2/theme";

type ThemeControlsState = Pick<
  ReturnType<typeof useTheme>,
  "preference" | "resolved"
>;

/** Only the controls subscribe; the operational shell keeps its own state. */
export function ThemeControlsScope({
  children,
}: {
  children: (theme: ThemeControlsState) => ReactNode;
}) {
  const theme = useTheme();
  return <>{children(theme)}</>;
}
