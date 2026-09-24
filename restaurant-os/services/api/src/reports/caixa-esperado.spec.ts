import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { caixaEsperadoCents, dinheiroEmEspecie } from './caixa-esperado';

/**
 * A GAVETA FECHA CONSIGO MESMA — e os três laudos falam a mesma língua.
 *
 * Ver o cabeçalho de `caixa-esperado.ts` para o defeito que isto fecha: duas
 * cópias da fórmula do esperado divergiam do escritor da coluna em dois pontos
 * (dinheiro bruto em vez de líquido, e `ADJUSTMENT` ausente), e cada divergência
 * acendia um alarme permanente sobre um caixa que tinha fechado certo.
 */

const semEstorno = (method: string, amountCents: number) => ({
  method,
  amountCents,
  reversals: [],
});

describe('dinheiroEmEspecie', () => {
  it('freezes a closed drawer at the inclusive closure instant, leaving later refunds to their own period', () => {
    const closedAt = new Date('2026-09-23T20:00:00Z');
    const records = [
      {
        method: 'CASH',
        amountCents: 10000,
        reversals: [
          { amountCents: 1500, createdAt: closedAt },
          { amountCents: 2500, createdAt: new Date('2026-09-24T10:00:00Z') },
        ],
      },
    ];
    expect(dinheiroEmEspecie(records)).toBe(6000);
    expect(dinheiroEmEspecie(records, closedAt)).toBe(8500);
    expect(
      caixaEsperadoCents({
        openingAmountCents: 1000,
        closedAt,
        paymentRecords: records,
        movements: [],
      }),
    ).toBe(9500);
  });

  it('requires reversal timestamps to certify a closed snapshot', () => {
    expect(() =>
      dinheiroEmEspecie(
        [
          {
            method: 'CASH',
            amountCents: 1000,
            reversals: [{ amountCents: 100 }],
          },
        ],
        new Date('2026-09-23T20:00:00Z'),
      ),
    ).toThrow('CASH_REFUND_TIMESTAMP_REQUIRED');
  });
  it('só CASH entra: cartão e Pix não passam pela gaveta', () => {
    expect(
      dinheiroEmEspecie([
        semEstorno('CASH', 10_000),
        semEstorno('CREDIT_MACHINE', 50_000),
        semEstorno('PIX_ONLINE', 30_000),
      ]),
    ).toBe(10_000);
  });

  it('desconta o estorno: devolver em espécie TIRA nota da gaveta', () => {
    /*
     * O CONTRAPESO desta suíte. A devolução em espécie não gera `CashMovement`
     * nenhum — `reversePayment` grava um `PaymentReversal` e mais nada —, então
     * se ela não for descontada AQUI, não é descontada em lugar nenhum, e o
     * esperado da gaveta passa a cobrar do operador um dinheiro que ele
     * devolveu ao cliente na frente dele.
     */
    expect(
      dinheiroEmEspecie([
        {
          method: 'CASH',
          amountCents: 10_000,
          reversals: [{ amountCents: 4_000 }],
        },
      ]),
    ).toBe(6_000);
  });

  it('estorno parcial em várias parcelas soma antes de descontar', () => {
    expect(
      dinheiroEmEspecie([
        {
          method: 'CASH',
          amountCents: 10_000,
          reversals: [{ amountCents: 1_500 }, { amountCents: 2_500 }],
        },
      ]),
    ).toBe(6_000);
  });
});

describe('caixaEsperadoCents', () => {
  it('abertura + espécie + entradas − saídas − sangrias + ajustes', () => {
    const esperado = caixaEsperadoCents({
      openingAmountCents: 20_000,
      paymentRecords: [semEstorno('CASH', 50_000)],
      movements: [
        { type: 'IN', amountCents: 5_000 },
        { type: 'OUT', amountCents: 3_000 },
        { type: 'WITHDRAWAL', amountCents: 10_000 },
        { type: 'ADJUSTMENT', amountCents: 1_000 },
      ],
    });
    expect(esperado).toBe(20_000 + 50_000 + 5_000 - 3_000 - 10_000 + 1_000);
  });

  it('ADJUSTMENT negativo REDUZ o esperado: o sinal já vem na linha', () => {
    // A parcela entra com o próprio sinal. Um `-` aplicado aqui inverteria
    // metade dos ajustes do sistema sem nada ficar vermelho.
    const esperado = caixaEsperadoCents({
      openingAmountCents: 0,
      paymentRecords: [],
      movements: [{ type: 'ADJUSTMENT', amountCents: -2_500 }],
    });
    expect(esperado).toBe(-2_500);
  });

  it('um caixa com ajuste E estorno fecha exatamente — era o falso positivo', () => {
    /*
     * O CASO QUE ACENDIA OS DOIS LAUDOS. Antes desta função, a reconciliação e o
     * laudo de consistência recalculavam o esperado somando o dinheiro BRUTO e
     * pulando `ADJUSTMENT`; a coluna gravada pelo escritor tinha os dois. Este
     * caixa — que fechou certo — aparecia como divergente nos dois relatórios,
     * e o operador não tinha gesto capaz de apagar o alarme.
     */
    const gaveta = {
      openingAmountCents: 20_000,
      paymentRecords: [
        {
          method: 'CASH',
          amountCents: 50_000,
          reversals: [{ amountCents: 7_000 }],
        },
      ],
      movements: [{ type: 'ADJUSTMENT', amountCents: -1_200 }],
    };
    // O que o ESCRITOR grava na coluna e o que os LAUDOS recalculam são, agora,
    // literalmente a mesma chamada.
    expect(caixaEsperadoCents(gaveta)).toBe(20_000 + 43_000 - 1_200);

    // A fórmula defeituosa, escrita à mão como estava nos dois laudos, para
    // deixar a diferença explícita em vez de implícita.
    const comoEra =
      20_000 + 50_000; /* bruto, sem estorno */ /* e sem ADJUSTMENT */
    expect(comoEra).not.toBe(caixaEsperadoCents(gaveta));
  });
});

/**
 * A COSTURA COM O ESCRITOR, medida em vez de prometida.
 *
 * `CashRegistersService.recomputeClosedRegister` continua com a fórmula escrita
 * à mão (aquele arquivo não é desta frente). Enquanto as duas existirem
 * separadas, é este teste que impede a divergência de voltar: ele lê o texto do
 * escritor e exige que TODAS as parcelas do esperado estejam lá.
 *
 * Ler o texto de outro arquivo é grosseiro de propósito. A alternativa era
 * confiar, e confiar é exatamente o que produziu duas cópias divergentes.
 */
describe('o escritor da coluna e esta função somam as mesmas parcelas', () => {
  const fonte = readFileSync(
    join(__dirname, '..', 'cash-registers', 'cash-registers.service.ts'),
    'utf8',
  );
  const recompute = fonte.slice(
    fonte.indexOf('private async recomputeClosedRegister'),
  );
  const corpo = recompute.slice(0, recompute.indexOf('\n  }'));

  it.each([
    ['openingAmountCents', 'a abertura'],
    ["sum('IN')", 'os suprimentos'],
    ["sum('OUT')", 'as saidas'],
    ["sum('WITHDRAWAL')", 'as sangrias'],
    ["sum('ADJUSTMENT')", 'os ajustes'],
  ])('o escritor ainda soma %s (%s)', (parcela) => {
    expect(corpo).toContain(parcela);
  });

  it('o escritor ainda desconta o estorno do dinheiro em espécie', () => {
    expect(corpo).toContain('reversals');
    expect(corpo).toContain("p.method === 'CASH'");
  });
});
