import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A SINAPSE CHEGADA NAO ALCANCA DINHEIRO, CANAL NEM PROMESSA (Entregas V3,
 * V3-AI09 "nenhuma automacao comercial/financeira ligada por acidente").
 *
 * Nenhum arquivo de `core-ai/arrival/` nem de `core-ai/routing/` importa
 * pagamentos, cobranca, caixa, contas, escritores de integracao ou a loja
 * publica (preco, cupom, promessa). Um import desses seria o caminho para o
 * modo ASSIST mexer em algo alem da sugestao. A prova e estatica: le os
 * `import` de verdade de cada arquivo de producao.
 */
describe('fronteira da Sinapse Chegada', () => {
  const FORBIDDEN = [
    /\/payments?\//,
    /\/billing\//,
    /\/bills\//,
    /\/cash-registers\//,
    /\/commercial\//,
    /\/integrations\//,
    /\/public-store\//,
    /\/channel-/,
    /\/refunds?\//,
  ];
  // Ja existia e so LE a politica de agendamento do canal (funcao pura),
  // sem escrita: e a mesma barreira que a comanda usa.
  const ALLOWED = new Set([
    "import { resolveScheduledPreparationStart } from '../../integrations/channel-order-materializer';",
  ]);

  const files = ['arrival', 'routing'].flatMap((dir) =>
    readdirSync(join(__dirname, '..', dir))
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
      .map((name) => join(__dirname, '..', dir, name)),
  );

  it('le arquivos de verdade', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files)('%s nao importa pagamento, canal ou loja publica', (file) => {
    const imports = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => /^import\b/.test(line) || /from '/.test(line));
    const offenders = imports.filter(
      (line) =>
        !ALLOWED.has(line.trim()) &&
        FORBIDDEN.some((pattern) => pattern.test(line)),
    );
    expect(offenders).toEqual([]);
  });
});
