'use strict';

/**
 * Transformador Jest dedicado ao kernel @restaurant-os/offline-sync.
 *
 * O pacote é ESM ("type": "module") e exporta o FONTE TypeScript. O ts-jest do
 * projeto compila sob `module: nodenext`, que preserva import/export para
 * arquivos ESM — e o runtime CommonJS do Jest quebra com "Unexpected token
 * 'export'". Registrar uma segunda entrada de ts-jest com opções diferentes
 * não resolve: as duas entradas apontam para o MESMO módulo transformador e a
 * instância/config-set acaba compartilhada — quem compila primeiro dita as
 * opções de todo mundo (comportamento observado empiricamente nesta suíte).
 *
 * Este arquivo transpila SÓ o kernel para CommonJS com a API do TypeScript,
 * sem ts-jest no meio. Sem type-check aqui de propósito: o pacote tem o
 * próprio `pnpm --filter @restaurant-os/offline-sync lint` (tsc --noEmit), e o
 * spec que o importa é type-checado pelo ts-jest normalmente.
 */

const { createHash } = require('node:crypto');
const ts = require('typescript');

const TRANSFORM_VERSION = 'offline-sync-cjs-v1';

module.exports = {
  process(sourceText, sourcePath) {
    const result = ts.transpileModule(sourceText, {
      fileName: sourcePath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        sourceMap: false,
      },
    });
    return { code: result.outputText };
  },
  getCacheKey(sourceText, sourcePath) {
    return createHash('sha256')
      .update(TRANSFORM_VERSION)
      .update('\0')
      .update(sourcePath)
      .update('\0')
      .update(sourceText)
      .digest('hex');
  },
};
