import { HELP_CENTER_FLAG } from "../../../../../packages/help-catalog/dist/index.js";

export function enabledHelpFlags(enabled: boolean): readonly string[] {
  return enabled ? [HELP_CENTER_FLAG] : [];
}
