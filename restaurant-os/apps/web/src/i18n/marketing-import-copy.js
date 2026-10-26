import i18n from "i18next";
import pt from "./locales/parts/pt-BR.marketing-import.js";
import en from "./locales/parts/en-US.marketing-import.js";

// Imported only by the optional importer: neither language enters the shell.
export function marketingImportCopy(
  key,
  values = {},
  language = i18n.resolvedLanguage ?? i18n.language ?? "pt-BR",
) {
  const text = (language.startsWith("en") ? en : pt)[key] ?? pt[key];
  if (text === undefined)
    throw new Error(`Unknown menu import translation: ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name) =>
    String(values[name] ?? ""),
  );
}

export function subscribeImportLanguage(listener) {
  i18n.on("languageChanged", listener);
  return () => i18n.off("languageChanged", listener);
}
export function importLanguage() {
  return i18n.resolvedLanguage ?? i18n.language ?? "pt-BR";
}
