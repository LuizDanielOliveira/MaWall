import { DeliveryService } from './delivery.service';

/**
 * SALVAR AS FAIXAS DE ENTREGA NAO PODE APAGAR A CIDADE ATENDIDA.
 *
 * ESTE ARQUIVO NASCEU DE UM DEFEITO MEU, mesclado em producao no PR #284 e
 * encontrado quinze minutos depois. A area atendida passou a morar dentro do
 * mesmo JSON de `deliveryConfig`, e `setConfig` gravava o objeto INTEIRO por
 * cima. Como `DeliveryConfigDto` tem so `maxKm` e `zones`, e a tela manda o
 * literal `{ maxKm, zones }`, o campo ausente virava `{ cities: [] }` na
 * normalizacao.
 *
 * O ESTRAGO, na ordem em que o dono o viveria: ele marca o endereco da loja, a
 * cidade nasce sozinha, a busca passa a ser de Sorocaba. Ele abre
 * Configuracoes > Entrega para ajustar uma faixa, salva — e a busca volta a ser
 * do Brasil inteiro. Sem mensagem, sem erro, sem nada na tela.
 *
 * E O TYPESCRIPT NAO TERIA COMO AVISAR: o campo nao existe no DTO nem no tipo
 * do cliente, entao nao havia o que checar. Por isso a defesa e na ESCRITA, e
 * o teste tambem.
 */

/**
 * O que a escrita do Prisma carrega, TIPADO.
 *
 * Ler `escritas[0].data.deliveryConfig.serviceArea` a partir de `any` conta
 * como divida no orcamento de lint da API — e dizer a forma custa cinco
 * linhas e ainda faz o teste falhar na compilacao se alguem mudar o que e
 * gravado.
 */
interface EscritaDoBranch {
  data: {
    deliveryConfig: {
      maxKm: number;
      zones: Array<{ maxKm: number; feeCents: number }>;
      serviceArea: { cities: Array<{ name: string; state: string }> };
    };
  };
}

function montar(deliveryConfigAtual: unknown) {
  const escritas: EscritaDoBranch[] = [];
  const prisma = {
    branch: {
      findFirst: () => Promise.resolve({ deliveryConfig: deliveryConfigAtual }),
      update: (args: unknown) => {
        escritas.push(args as EscritaDoBranch);
        return Promise.resolve({});
      },
    },
  };
  const service = new DeliveryService(
    prisma as never,
    ...(Array(20).fill(undefined) as never[]),
  );
  return { service, escritas };
}

const SOROCABA = { cities: [{ name: 'Sorocaba', state: 'SP' }] };

describe('a cidade atendida sobrevive a salvar as faixas', () => {
  it('o payload da tela (so maxKm e zones) NAO apaga a area', async () => {
    const { service, escritas } = montar({
      maxKm: 10,
      zones: [{ maxKm: 10, feeCents: 1200 }],
      serviceArea: SOROCABA,
    });

    // Exatamente o que DeliveryLocationCard manda: o literal de dois campos.
    const cfg = await service.setConfig('t', 'b', {
      maxKm: 8,
      zones: [{ maxKm: 8, feeCents: 900 }],
    });

    expect(cfg.serviceArea).toEqual(SOROCABA);
    expect(escritas[0].data.deliveryConfig.serviceArea).toEqual(SOROCABA);
    // E o que ele MANDOU continua valendo: preservar nao e ignorar.
    expect(cfg.maxKm).toBe(8);
    expect(cfg.zones).toEqual([{ maxKm: 8, feeCents: 900 }]);
  });

  it('quem MANDA uma area de proposito troca a que existia', async () => {
    const { service } = montar({
      maxKm: 10,
      zones: [{ maxKm: 10, feeCents: 1200 }],
      serviceArea: SOROCABA,
    });

    const cfg = await service.setConfig('t', 'b', {
      maxKm: 10,
      zones: [{ maxKm: 10, feeCents: 1200 }],
      serviceArea: { cities: [{ name: 'Campinas', state: 'SP' }] },
    });

    // O que chega manda. Preservar vale para o campo AUSENTE, nao para o
    // campo que alguem decidiu mudar.
    expect(cfg.serviceArea.cities).toEqual([{ name: 'Campinas', state: 'SP' }]);
  });

  it('loja que ainda nao tem area continua sem area, e nao inventa uma', async () => {
    const { service } = montar({ maxKm: 10, zones: [] });
    const cfg = await service.setConfig('t', 'b', {
      maxKm: 10,
      zones: [{ maxKm: 10, feeCents: 1200 }],
    });
    expect(cfg.serviceArea.cities).toEqual([]);
  });
});
