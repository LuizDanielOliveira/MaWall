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

  /*
   * O ROTEIRIZADOR DA SINAPSE NAO ESTA NO CAMINHO DO DESPACHO (8.6). O
   * adaptador da matriz paga (`arrival-matrix-provider`) so e lido pelo
   * retrato e pela configuracao da Sinapse; o despacho manual, a atribuicao e
   * a aplicacao usam o roteirizador de sempre (Directions, com a linha reta
   * rotulada). Provedor fora, cota esgotada ou circuito aberto nunca param
   * uma entrega.
   */
  it('nenhum arquivo de entrega importa o adaptador da matriz da Sinapse', () => {
    const deliveryDir = join(__dirname, '..', '..', 'delivery');
    const offenders = readdirSync(deliveryDir, { recursive: true })
      .map(String)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
      .filter((name) =>
        /arrival-matrix-provider/.test(
          readFileSync(join(deliveryDir, name), 'utf8'),
        ),
      );
    expect(offenders).toEqual([]);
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
