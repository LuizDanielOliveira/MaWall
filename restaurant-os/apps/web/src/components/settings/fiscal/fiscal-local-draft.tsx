import { createContext, useContext, useEffect } from "react";

/** Only dirty flags leave the fiscal editor. Credentials stay in component memory. */
export const FiscalLocalDraftContext = createContext<
  ((part: string, dirty: boolean) => void) | null
>(null);

export function useFiscalLocalDraft(part: string, dirty: boolean) {
  const report = useContext(FiscalLocalDraftContext);
  useEffect(() => {
    report?.(part, dirty);
  }, [report, part, dirty]);
  useEffect(() => () => report?.(part, false), [report, part]);
}
