import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CourierPayModel } from '@prisma/client';
import {
  courierPayConfigured,
  courierPayForDelivery,
  courierPayTotal,
  type CourierPayConfig,
  type CourierPayResult,
  type DeliveryPayInput,
} from './courier-pay';
import type { DeliveryConfig } from './delivery-zones';

const semPagamento: CourierPayConfig = {
  payModel: CourierPayModel.UNSET,
  payFixedCents: null,
  payPerKmCents: null,
  payPercentBps: null,
  payZoneCents: [],
};

const config = (patch: Partial<CourierPayConfig>): CourierPayConfig => ({
  ...semPagamento,
  ...patch,
});

/** Três faixas: até 3 km, até 6 km, até 10 km. */
const FAIXAS: DeliveryConfig = {
  maxKm: 10,
  zones: [
    { maxKm: 3, feeCents: 500 },
    { maxKm: 6, feeCents: 800 },
    { maxKm: 10, feeCents: 1200 },
  ],
};

/* Tipo explicito em vez de `Parameters<...>`: o utilitario devolvia algo que o
   lint tratava como `any` no spread, e teste com `any` dentro nao prova tipo. */
const entrega = (patch: Partial<DeliveryPayInput>): DeliveryPayInput => ({
  totalTravelMeters: null,
  outboundMeters: null,
  deliveryFeeCents: null,
  ...patch,
});

/** Le o motivo sem passar por  —  devolve
     e estoura o orcamento de lint da API. */
function motivoDe(resultado: CourierPayResult): string {
  if (resultado.calculado) throw new Error('esperava recusa, veio calculo');
  return resultado.motivo;
}

describe('pagamento do entregador', () => {
  /*
   * O CASO QUE MAIS IMPORTA NAO E NENHUMA DAS QUATRO FORMULAS — e o que
   * acontece quando falta configuracao. Devolver zero ali seria o mesmo defeito
   * da loja sem coordenada que entregava de graca: parece um valor, ninguem
   * questiona, e a diferenca vira discussao com uma pessoa que trabalhou.
   */
  describe('nunca devolve zero quando nao sabe calcular', () => {
    it('entregador sem modelo definido', () => {
      const resultado = courierPayForDelivery(semPagamento, entrega({}));
      expect(motivoDe(resultado)).toContain('não definida');
    });

    it('modelo escolhido mas valor em branco — o motivo diz QUAL falta', () => {
      const casos = [
        [CourierPayModel.FIXED_PER_DELIVERY, 'valor fixo'],
        [CourierPayModel.PER_KM, 'por quilômetro'],
        [CourierPayModel.PERCENT_OF_FEE, 'percentual'],
        [CourierPayModel.PER_ZONE, 'cada faixa'],
      ] as const;

      for (const [payModel, trecho] of casos) {
        const resultado = courierPayForDelivery(
          config({ payModel }),
          entrega({}),
        );
        expect(resultado.calculado).toBe(false);
        if (resultado.calculado) throw new Error('inalcancavel');
        expect(resultado.motivo).toContain(trecho);
      }
    });

    it('entrega ainda sem distancia medida', () => {
      const resultado = courierPayForDelivery(
        config({ payModel: CourierPayModel.PER_KM, payPerKmCents: 150 }),
        entrega({}),
      );
      expect(motivoDe(resultado)).toContain('ainda não foi medida');
    });

    it('percentual sobre entrega sem taxa registrada', () => {
      const resultado = courierPayForDelivery(
        config({
          payModel: CourierPayModel.PERCENT_OF_FEE,
          payPercentBps: 5000,
        }),
        entrega({ totalTravelMeters: 4000 }),
      );
      expect(resultado).toMatchObject({ calculado: false });
    });
  });

  it('fixo por entrega ignora distancia e taxa', () => {
    const resultado = courierPayForDelivery(
      config({
        payModel: CourierPayModel.FIXED_PER_DELIVERY,
        payFixedCents: 700,
      }),
      entrega({ totalTravelMeters: 24_000, deliveryFeeCents: 2000 }),
    );
    expect(resultado).toMatchObject({ calculado: true, cents: 700 });
  });

  describe('por km', () => {
    it('paga sobre a distancia RODADA, ida e volta', () => {
      const resultado = courierPayForDelivery(
        config({ payModel: CourierPayModel.PER_KM, payPerKmCents: 150 }),
        // 8 km rodados; a ida sozinha seriam 4 km.
        entrega({ totalTravelMeters: 8000, outboundMeters: 4000 }),
      );
      // 8,0 km x R$ 1,50 = R$ 12,00
      expect(resultado).toMatchObject({ calculado: true, cents: 1200 });
    });

    it('cai para a ida enquanto o retorno nao foi confirmado, e subestima', () => {
      const resultado = courierPayForDelivery(
        config({ payModel: CourierPayModel.PER_KM, payPerKmCents: 150 }),
        entrega({ totalTravelMeters: null, outboundMeters: 4000 }),
      );
      // Subestimar e o lado seguro: o acerto final vem depois do retorno.
      expect(resultado).toMatchObject({ calculado: true, cents: 600 });
    });

    it('arredonda para centavo inteiro, sem fracao sobrando', () => {
      const resultado = courierPayForDelivery(
        config({ payModel: CourierPayModel.PER_KM, payPerKmCents: 137 }),
        entrega({ totalTravelMeters: 3300 }),
      );
      if (!resultado.calculado) throw new Error('deveria calcular');
      // 3,3 x 137 = 452,1 -> 452
      expect(resultado.cents).toBe(452);
      expect(Number.isInteger(resultado.cents)).toBe(true);
    });
  });

  describe('por faixa', () => {
    it('usa a MESMA faixa que cobra do cliente', () => {
      const porFaixa = config({
        payModel: CourierPayModel.PER_ZONE,
        payZoneCents: [400, 600, 900],
      });

      // 2 km -> faixa 1; 5 km -> faixa 2; 9 km -> faixa 3.
      expect(
        courierPayForDelivery(
          porFaixa,
          entrega({ totalTravelMeters: 2000 }),
          FAIXAS,
        ),
      ).toMatchObject({ calculado: true, cents: 400 });
      expect(
        courierPayForDelivery(
          porFaixa,
          entrega({ totalTravelMeters: 5000 }),
          FAIXAS,
        ),
      ).toMatchObject({ calculado: true, cents: 600 });
      expect(
        courierPayForDelivery(
          porFaixa,
          entrega({ totalTravelMeters: 9000 }),
          FAIXAS,
        ),
      ).toMatchObject({ calculado: true, cents: 900 });
    });

    it('fora do raio usa a ultima faixa e DIZ que foi fora', () => {
      const resultado = courierPayForDelivery(
        config({
          payModel: CourierPayModel.PER_ZONE,
          payZoneCents: [400, 600, 900],
        }),
        entrega({ totalTravelMeters: 15_000 }),
        FAIXAS,
      );
      expect(resultado).toMatchObject({ calculado: true, cents: 900 });
      if (!resultado.calculado) throw new Error('inalcancavel');
      expect(resultado.base).toContain('fora do raio');
    });

    it('faixa sem valor definido nao vira zero', () => {
      const resultado = courierPayForDelivery(
        // So duas faixas preenchidas para uma filial com tres.
        config({
          payModel: CourierPayModel.PER_ZONE,
          payZoneCents: [400, 600],
        }),
        entrega({ totalTravelMeters: 9000 }),
        FAIXAS,
      );
      expect(motivoDe(resultado)).toContain('faixa 3');
    });

    it('sem faixas da filial, nao inventa', () => {
      const resultado = courierPayForDelivery(
        config({ payModel: CourierPayModel.PER_ZONE, payZoneCents: [400] }),
        entrega({ totalTravelMeters: 2000 }),
        null,
      );
      expect(resultado).toMatchObject({ calculado: false });
    });
  });

  describe('percentual da taxa', () => {
    it('calcula em pontos-base, sem ponto flutuante', () => {
      const resultado = courierPayForDelivery(
        // 12,5% — o caso que `0.125 * 890` erra em float.
        config({
          payModel: CourierPayModel.PERCENT_OF_FEE,
          payPercentBps: 1250,
        }),
        entrega({ deliveryFeeCents: 890 }),
      );
      // 890 x 1250 / 10000 = 111,25 -> 111
      expect(resultado).toMatchObject({ calculado: true, cents: 111 });
    });

    it('100% devolve a taxa inteira', () => {
      expect(
        courierPayForDelivery(
          config({
            payModel: CourierPayModel.PERCENT_OF_FEE,
            payPercentBps: 10_000,
          }),
          entrega({ deliveryFeeCents: 1234 }),
        ),
      ).toMatchObject({ calculado: true, cents: 1234 });
    });

    /*
     * DECISAO DO DONO (11/11/2026): "o motoboy ganha a taxa inteira, sai de
     * graca so para o restaurante". Taxa trocada no painel: o % e sobre a
     * COTADA; a cortesia e custo da casa.
     */
    const metade = config({
      payModel: CourierPayModel.PERCENT_OF_FEE,
      payPercentBps: 5_000,
    });
    it('taxa Gratis: o entregador recebe sobre a cotada, nao zero', () => {
      expect(
        courierPayForDelivery(
          metade,
          entrega({ deliveryFeeCents: 0, quotedFeeCents: 800 }),
        ),
      ).toMatchObject({
        calculado: true,
        cents: 400,
        base: '5000 pontos-base de 800 centavos',
      });
    });

    it('taxa pela Metade: o entregador recebe sobre a cotada inteira', () => {
      expect(
        courierPayForDelivery(
          metade,
          entrega({ deliveryFeeCents: 400, quotedFeeCents: 800 }),
        ),
      ).toMatchObject({ calculado: true, cents: 400 });
    });

    it('sem cotada guardada (pedido antigo, canal): vale a cobrada', () => {
      expect(
        courierPayForDelivery(
          metade,
          entrega({ deliveryFeeCents: 600, quotedFeeCents: null }),
        ),
      ).toMatchObject({ calculado: true, cents: 300 });
    });

    it('fixo, por km e por faixa nao mudam com a taxa trocada', () => {
      const fixo = config({
        payModel: CourierPayModel.FIXED_PER_DELIVERY,
        payFixedCents: 700,
      });
      expect(
        courierPayForDelivery(
          fixo,
          entrega({ deliveryFeeCents: 0, quotedFeeCents: 800 }),
        ),
      ).toMatchObject({ calculado: true, cents: 700 });
    });

    it('apresenta a base na moeda e no locale explícitos da filial', () => {
      const resultado = courierPayForDelivery(
        config({
          payModel: CourierPayModel.PERCENT_OF_FEE,
          payPercentBps: 1250,
        }),
        entrega({ deliveryFeeCents: 123_456 }),
        null,
        { locale: 'en-US', currency: 'USD' },
      );
      expect(resultado).toMatchObject({
        calculado: true,
        base: '12.5% de $1,234.56',
      });
    });
  });

  /*
   * O TOTAL DO TURNO E DISCRIMINADO, e estes testes existem porque a versao
   * anterior deles AFIRMAVA O DEFEITO: `expect(total.cents).toBe(0)` junto com
   * `expect(total.calculadas).toBe(0)` codificava como esperado exatamente o
   * "R$ 0,00" que o dono viu no painel e o motoboy viu no portal. O teste
   * protegia o defeito em vez de pega-lo; a assercao foi reescrita para a forma
   * nova, nao removida.
   */
  describe('total do turno', () => {
    const fixo = config({
      payModel: CourierPayModel.FIXED_PER_DELIVERY,
      payFixedCents: 700,
    });

    it('parcial: separa o que calculou do que ficou pendente, e NAO se chama cents', () => {
      const total = courierPayTotal([
        courierPayForDelivery(fixo, entrega({})),
        courierPayForDelivery(fixo, entrega({})),
        courierPayForDelivery(semPagamento, entrega({})),
      ]);

      expect(total).toMatchObject({
        estado: 'parcial',
        centsCalculados: 1400,
        calculadas: 2,
        pendentes: 1,
      });
      // O nome do campo e a guarda: um total parcial apresentado como total do
      // periodo seria o mesmo defeito em escala maior.
      expect(total).not.toHaveProperty('cents');
      // O motivo viaja junto: um total sozinho esconderia a decisao humana.
      expect(total.motivos).toHaveLength(1);
    });

    it('nada calculado NAO tem centavos para ler — nem zero', () => {
      const total = courierPayTotal([
        courierPayForDelivery(semPagamento, entrega({})),
        courierPayForDelivery(semPagamento, entrega({})),
      ]);

      expect(total.motivos).toHaveLength(1);
      expect(total).toMatchObject({
        estado: 'nada',
        calculadas: 0,
        pendentes: 2,
      });
      /*
       * AS DUAS ASSERCOES QUE ERAM `toBe(0)`. Nao ha campo de centavos neste
       * estado, e e isso que impede a tela de imprimir "R$ 0,00" em cima de
       * duas entregas que ninguem sabe quanto valem.
       */
      expect(total).not.toHaveProperty('cents');
      expect(total).not.toHaveProperty('centsCalculados');
      expect(total.motivos[0].codigo).toBe('PAY_MODEL_UNSET');
    });

    it('completo: so quando nada ficou pendente existe total do periodo', () => {
      const total = courierPayTotal([
        courierPayForDelivery(fixo, entrega({})),
        courierPayForDelivery(fixo, entrega({})),
      ]);

      expect(total).toMatchObject({
        estado: 'completo',
        cents: 1400,
        calculadas: 2,
        pendentes: 0,
      });
      expect(total.motivos).toHaveLength(0);
    });

    it('turno sem entrega nenhuma fecha em zero, porque zero e a verdade', () => {
      // Zero ENTREGA vale zero de verdade; o sistema sabe esse numero. E o
      // caso diferente de "nao sei quanto vale", que e o estado `nada`.
      expect(courierPayTotal([])).toMatchObject({
        estado: 'completo',
        cents: 0,
        calculadas: 0,
        pendentes: 0,
      });
    });

    it('o motivo carrega CODIGO e numero, alem da frase pt-BR', () => {
      const total = courierPayTotal([
        courierPayForDelivery(
          config({
            payModel: CourierPayModel.PER_ZONE,
            payZoneCents: [400, 600],
          }),
          entrega({ totalTravelMeters: 9000 }),
          FAIXAS,
        ),
      ]);

      // O codigo e o numero sao o que o painel traduz; a frase pt-BR e o que o
      // portal do motoboy, que nao tem catalogo, mostra sem traduzir.
      expect(total.motivos[0]).toMatchObject({
        codigo: 'ZONE_WITHOUT_AMOUNT',
        faixa: 3,
      });
      expect(total.motivos[0].motivo).toContain('faixa 3');
    });

    it('dedup e por codigo e faixa, nao por frase', () => {
      const porFaixa = config({
        payModel: CourierPayModel.PER_ZONE,
        payZoneCents: [400],
      });
      const total = courierPayTotal([
        // Faixa 2 e faixa 3 sem valor: duas pendencias DIFERENTES.
        courierPayForDelivery(
          porFaixa,
          entrega({ totalTravelMeters: 5000 }),
          FAIXAS,
        ),
        courierPayForDelivery(
          porFaixa,
          entrega({ totalTravelMeters: 9000 }),
          FAIXAS,
        ),
        courierPayForDelivery(
          porFaixa,
          entrega({ totalTravelMeters: 9500 }),
          FAIXAS,
        ),
      ]);
      expect(total.motivos.map((m) => m.faixa)).toEqual([2, 3]);
    });
  });

  /*
   * O BOOLEANO QUE A TELA DE DESPACHO LE. Ele responde "da para pagar esta
   * pessoa?" sem entregar a configuracao de dinheiro para uma tela que so
   * precisa marcar quem esta sem regua.
   */
  describe('tem regua de pagamento', () => {
    it('sem modelo definido, nao tem', () => {
      expect(courierPayConfigured(semPagamento)).toBe(false);
    });

    it('modelo escolhido com o valor em branco TAMBEM nao tem', () => {
      const emBranco = [
        CourierPayModel.FIXED_PER_DELIVERY,
        CourierPayModel.PER_KM,
        CourierPayModel.PERCENT_OF_FEE,
        CourierPayModel.PER_ZONE,
      ] as const;
      for (const payModel of emBranco) {
        expect(courierPayConfigured(config({ payModel }))).toBe(false);
      }
    });

    it('modelo escolhido com valor preenchido tem', () => {
      expect(
        courierPayConfigured(
          config({
            payModel: CourierPayModel.PER_KM,
            payPerKmCents: 150,
          }),
        ),
      ).toBe(true);
      expect(
        courierPayConfigured(
          config({
            payModel: CourierPayModel.PER_ZONE,
            payZoneCents: [400],
          }),
        ),
      ).toBe(true);
    });
  });
});

/**
 * A lista que o DTO valida tem de ser a MESMA do banco.
 *
 * `@IsIn` precisa de um array em tempo de execução, e o enum do Prisma é tipo —
 * então a lista foi escrita à mão em `delivery.dto.ts`. Listas escritas à mão
 * envelhecem: alguém acrescenta um modelo no schema, a API continua recusando o
 * valor novo, e o erro que chega na tela é "valor inválido" sobre uma opção que
 * o próprio sistema oferece.
 */
describe('a lista de modelos do DTO acompanha o enum do banco', () => {
  it('mesmos valores, sem sobra nem falta', () => {
    const noDto = readFileSync(
      join(__dirname, 'delivery.dto.ts'),
      'utf8',
    ).match(/const COURIER_PAY_MODELS = \[([\s\S]*?)\] as const;/);

    expect(noDto).not.toBeNull();
    const declarados = [...(noDto?.[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map(
      (m) => m[1],
    );

    expect(declarados.sort()).toEqual(Object.keys(CourierPayModel).sort());
  });
});
