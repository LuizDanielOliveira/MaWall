import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import i18next from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { loadCompiledFixture } from './compiled-fixture.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const studioRoot = new URL('../../components/floor-map/', import.meta.url);
const resources = {};
for (const locale of ['pt-BR', 'en-US']) {
  const core = (await import(`../../i18n/locales/${locale}.ts`)).default;
  const salonStudio = {};
  for (const section of ['editor', 'model', 'operation', 'shell']) {
    salonStudio[section] = (await import(`../../i18n/locales/studio/${locale}.${section}.ts`)).default;
  }
  resources[locale] = { translation: { ...core, salonStudio } };
}

/** Use the real dictionaries and translator with both Node module formats. */
export async function initializeStudioTranslations() {
  const instances = [...new Set([i18next, require('i18next')])];
  for (const instance of instances) {
    if (!instance.isInitialized) {
      instance.use(instance === i18next ? initReactI18next : require('react-i18next').initReactI18next);
      await instance.init({ lng: 'pt-BR', fallbackLng: 'pt-BR', resources, interpolation: { escapeValue: false } });
    } else {
      for (const locale of Object.keys(resources)) instance.addResourceBundle(locale, 'translation', resources[locale].translation, true, true);
      await instance.changeLanguage('pt-BR');
    }
  }
  return i18next;
}
export const studioTestI18n = await initializeStudioTranslations();
const translatorSource = readFileSync(new URL('../../i18n/studio-copy.ts', import.meta.url), 'utf8')
  .replace("from 'i18next'", `from ${JSON.stringify(import.meta.resolve('i18next'))}`);
const translatorUrl = 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(translatorSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText).toString('base64');
const fixtureKey = '__mawallStudioLocaleFixture';
globalThis[fixtureKey] = {
  ...await import(translatorUrl), useTranslation,
  dialogPresence: await loadCompiledFixture(new URL('../../ui/dialog-presence.tsx', import.meta.url)),
};

/** Mirror Vite's JSON imports while retaining the existing instrumented source. */
export function prepareStudioFixtureSource(source) {
  return source
    .replace(/import\s*\{\s*(DialogPresence(?:\s*,\s*DialogSurface)?)\s*\}\s*from\s*['"](?:\.\.\/)+ui\/dialog-presence['"];?/g,
      (_, bindings) => `const { ${bindings} } = globalThis[${JSON.stringify(fixtureKey)}].dialogPresence;`)
    .replace(/import\s*\{\s*useTranslation\s*\}\s*from\s*['"]react-i18next['"];?/g,
      () => `const { useTranslation } = globalThis[${JSON.stringify(fixtureKey)}];`)
    .replace(/import\s+([\w$]+)\s+from\s+['"]\.\/studio-materials\/([^'"]+\.json)['"];?/g,
      (_, binding, file) => `const ${binding} = ${JSON.stringify(JSON.parse(readFileSync(new URL(`studio-materials/${file}`, studioRoot), 'utf8')))};`)
    .replace(/import\s*\{\s*studioT\s*\}\s*from\s*['"](?:\.\.\/)+i18n\/studio-copy['"];?/g,
      () => `const { studioT } = globalThis[${JSON.stringify(fixtureKey)}];`);
}
