import {
  composeNfce2026Payload,
  FiscalCompositionError,
  type FiscalBranchProfile,
  type FiscalSale,
} from './nfce-2026-payload';

type NfceTaxBlock = {
  ibs_cbs: {
    c_class_trib: string;
  };
  icms?: { csosn: string };
};

type NfcePayload = {
  infNFe: {
    itens: Array<{ tributacao: NfceTaxBlock }>;
    total: {
      valor_produtos: number;
      valor_desconto: number;
      valor_nf: number;
      ibs_cbs: {
        valor_ibs: number;
        valor_cbs: number;
      };
    };
    pagamentos: Array<Record<string, unknown>>;
  };
};

const branch: FiscalBranchProfile = {
  crt: 1,
  cnpj: '11222333000181',
  serie: 1,
  environment: 'sandbox',
  defaults: {
    ncm: '21069090',
    cfop: '5102',
    cClassTrib: '000001',
    cstIbsCbs: '000',
    csosn: '102',
  },
  rates: { ibs: 0.001, cbs: 0.009 },
};

function sale(overrides: Partial<FiscalSale> = {}): FiscalSale {
  return {
    reference: 'bill-1',
    issuedAtIso: '2026-07-18T20:00:00.000Z',
    items: [
      {
        productId: 'p1',
        description: 'X-Burger',
        quantity: 2,
        unitPriceCents: 2500,
        totalCents: 5000,
      },
      {
        productId: 'p2',
        description: 'Suco de laranja',
        quantity: 1,
        unitPriceCents: 900,
        totalCents: 900,
        cClassTrib: '000404',
      },
    ],
    payments: [
      { method: 'PIX', amountCents: 4900 },
      { method: 'CASH', amountCents: 1000 },
    ],
    ...overrides,
  };
}

describe('M1 — NFC-e pós-reforma (cClassTrib/IBS/CBS)', () => {
  it('todo item sai com cClassTrib (default da filial ou do produto)', () => {
    const payload = composeNfce2026Payload(
      branch,
      sale(),
    ) as unknown as NfcePayload;
    const [first, second] = payload.infNFe.itens;
    expect(first.tributacao.ibs_cbs.c_class_trib).toBe('000001');
    expect(second.tributacao.ibs_cbs.c_class_trib).toBe('000404');
    // Transição: Simples mantém o CSOSN legado junto do grupo novo.
    expect(first.tributacao.icms.csosn).toBe('102');
  });

  it('totais fecham: produtos, IBS/CBS somados por item e pagamentos', () => {
    const payload = composeNfce2026Payload(
      branch,
      sale(),
    ) as unknown as NfcePayload;
    expect(payload.infNFe.total.valor_produtos).toBe(59);
    expect(payload.infNFe.total.valor_nf).toBe(59);
    // IBS 0,1%: 5000→5; 900→1 (centavos, arredondado por item) = 0,06.
    expect(payload.infNFe.total.ibs_cbs.valor_ibs).toBe(0.06);
    // CBS 0,9%: 5000→45; 900→8 = 0,53.
    expect(payload.infNFe.total.ibs_cbs.valor_cbs).toBe(0.53);
    expect(payload.infNFe.pagamentos).toEqual([
      { forma: '17', valor: 49 },
      { forma: '01', valor: 10 },
    ]);
  });

  it('regime normal (CRT 3) omite o bloco CSOSN legado', () => {
    const payload = composeNfce2026Payload(
      { ...branch, crt: 3 },
      sale(),
    ) as unknown as NfcePayload;
    expect(payload.infNFe.itens[0].tributacao.icms).toBeUndefined();
    expect(payload.infNFe.itens[0].tributacao.ibs_cbs).toBeDefined();
  });

  it('pagamentos que não fecham com o total recusam a composição', () => {
    expect(() =>
      composeNfce2026Payload(
        branch,
        sale({ payments: [{ method: 'PIX', amountCents: 100 }] }),
      ),
    ).toThrow(FiscalCompositionError);
  });

  it('desconto entra no total e nos pagamentos exigidos', () => {
    const payload = composeNfce2026Payload(
      branch,
      sale({
        discountCents: 900,
        payments: [{ method: 'CREDIT', amountCents: 5000 }],
      }),
    ) as unknown as NfcePayload;
    expect(payload.infNFe.total.valor_desconto).toBe(9);
    expect(payload.infNFe.total.valor_nf).toBe(50);
  });

  it('venda vazia ou item inválido nunca compõe', () => {
    expect(() => composeNfce2026Payload(branch, sale({ items: [] }))).toThrow(
      FiscalCompositionError,
    );
    expect(() =>
      composeNfce2026Payload(
        branch,
        sale({
          items: [
            {
              productId: 'p1',
              description: 'x',
              quantity: 0,
              unitPriceCents: 0,
              totalCents: 0,
            },
          ],
          payments: [],
        }),
      ),
    ).toThrow(FiscalCompositionError);
  });

  it('sem cClassTrib em lugar nenhum, recusa — obrigatório pós-reforma', () => {
    const noDefault: FiscalBranchProfile = {
      ...branch,
      defaults: { ...branch.defaults, cClassTrib: '' },
    };
    expect(() => composeNfce2026Payload(noDefault, sale())).toThrow(
      'sem cClassTrib',
    );
  });
});
