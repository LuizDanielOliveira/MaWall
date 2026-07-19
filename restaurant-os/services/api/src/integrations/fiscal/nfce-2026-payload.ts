/**
 * M1 — compositor PURO da NFC-e pós-reforma tributária (vigência 2026).
 *
 * A reforma (EC 132/LC 214) introduz IBS/CBS com o campo obrigatório
 * `cClassTrib` (classificação tributária) por item, convivendo com o regime
 * legado (CSOSN para Simples Nacional) durante a transição. Este módulo
 * transforma uma conta fechada em corpo de emissão no formato Nuvem Fiscal,
 * com as regras declaradas e total-integridade verificada.
 *
 * DELIBERADO: só composição — o transporte (POST /nfce) depende de abrir o
 * modo de ESCRITA na camada de integrações (hoje SHADOW_READ_ONLY por
 * arquitetura) e de credenciais de sandbox para prova real.
 */

export interface FiscalBranchProfile {
  /** CRT: 1 = Simples Nacional, 3 = Regime normal. */
  crt: 1 | 3;
  cnpj: string;
  /** Série da NFC-e desta filial. */
  serie: number;
  /** Ambiente de emissão. */
  environment: 'sandbox' | 'production';
  /** Defaults aplicados quando o produto não define os próprios. */
  defaults: {
    ncm: string;
    cfop: string;
    /** Classificação tributária IBS/CBS (obrigatória pós-reforma). */
    cClassTrib: string;
    /** CST do IBS/CBS. */
    cstIbsCbs: string;
    /** CSOSN legado (Simples) durante a transição. */
    csosn: string;
  };
  /** Alíquotas de transição (frações, ex.: 0.009 = 0,9%). */
  rates: { ibs: number; cbs: number };
}

export interface FiscalSaleItem {
  productId: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  ncm?: string | null;
  cfop?: string | null;
  cClassTrib?: string | null;
  cstIbsCbs?: string | null;
  csosn?: string | null;
}

export type FiscalPaymentMethod =
  | 'CASH'
  | 'DEBIT'
  | 'CREDIT'
  | 'PIX'
  | 'VOUCHER'
  | 'OTHER';

export interface FiscalSalePayment {
  method: FiscalPaymentMethod;
  amountCents: number;
}

export interface FiscalSale {
  reference: string;
  issuedAtIso: string;
  items: FiscalSaleItem[];
  payments: FiscalSalePayment[];
  discountCents?: number;
}

/** Códigos de meio de pagamento da NFC-e (tabela tPag do layout). */
const PAYMENT_CODE: Record<FiscalPaymentMethod, string> = {
  CASH: '01',
  CREDIT: '03',
  DEBIT: '04',
  VOUCHER: '05',
  PIX: '17',
  OTHER: '99',
};

export class FiscalCompositionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'FiscalCompositionError';
  }
}

function centsToAmount(cents: number): number {
  return Math.round(cents) / 100;
}

function taxFromCents(cents: number, rate: number): number {
  // Tributo por item arredondado a centavo — mesmo critério do totalizador.
  return Math.round(cents * rate) / 100;
}

export function composeNfce2026Payload(
  branch: FiscalBranchProfile,
  sale: FiscalSale,
): Record<string, unknown> {
  if (sale.items.length === 0) {
    throw new FiscalCompositionError(
      'FISCAL_EMPTY_SALE',
      'Venda sem itens nao gera NFC-e.',
    );
  }

  const itemsTotal = sale.items.reduce(
    (total, item) => total + item.totalCents,
    0,
  );
  const discount = sale.discountCents ?? 0;
  const paymentsTotal = sale.payments.reduce(
    (total, payment) => total + payment.amountCents,
    0,
  );
  const dueTotal = itemsTotal - discount;
  if (dueTotal <= 0) {
    throw new FiscalCompositionError(
      'FISCAL_NON_POSITIVE_TOTAL',
      'Total da NFC-e deve ser positivo.',
    );
  }
  if (paymentsTotal !== dueTotal) {
    throw new FiscalCompositionError(
      'FISCAL_PAYMENT_MISMATCH',
      `Pagamentos (${paymentsTotal}) nao fecham com o total (${dueTotal}).`,
    );
  }

  let ibsTotalCents = 0;
  let cbsTotalCents = 0;

  const det = sale.items.map((item, index) => {
    if (item.quantity <= 0 || item.totalCents <= 0) {
      throw new FiscalCompositionError(
        'FISCAL_INVALID_ITEM',
        `Item ${index + 1} com quantidade/total invalido.`,
      );
    }
    const cClassTrib = item.cClassTrib ?? branch.defaults.cClassTrib;
    if (!cClassTrib) {
      throw new FiscalCompositionError(
        'FISCAL_MISSING_CCLASSTRIB',
        `Item ${index + 1} sem cClassTrib — obrigatorio pos-reforma.`,
      );
    }
    const ibsCents = Math.round(item.totalCents * branch.rates.ibs);
    const cbsCents = Math.round(item.totalCents * branch.rates.cbs);
    ibsTotalCents += ibsCents;
    cbsTotalCents += cbsCents;

    return {
      numero_item: index + 1,
      codigo_produto: item.productId,
      descricao: item.description,
      ncm: item.ncm ?? branch.defaults.ncm,
      cfop: item.cfop ?? branch.defaults.cfop,
      quantidade: item.quantity,
      valor_unitario: centsToAmount(item.unitPriceCents),
      valor_bruto: centsToAmount(item.totalCents),
      tributacao: {
        // Grupo pos-reforma: IBS/CBS com classificacao obrigatoria.
        ibs_cbs: {
          cst: item.cstIbsCbs ?? branch.defaults.cstIbsCbs,
          c_class_trib: cClassTrib,
          ibs: {
            aliquota: branch.rates.ibs,
            valor: taxFromCents(item.totalCents, branch.rates.ibs),
          },
          cbs: {
            aliquota: branch.rates.cbs,
            valor: taxFromCents(item.totalCents, branch.rates.cbs),
          },
        },
        // Transicao: regime legado convive ate a extincao programada.
        ...(branch.crt === 1
          ? { icms: { csosn: item.csosn ?? branch.defaults.csosn } }
          : {}),
      },
    };
  });

  return {
    ambiente: branch.environment === 'production' ? 'producao' : 'homologacao',
    referencia: sale.reference,
    infNFe: {
      ide: {
        modelo: 65,
        serie: branch.serie,
        data_emissao: sale.issuedAtIso,
      },
      emitente: { cnpj: branch.cnpj, crt: branch.crt },
      itens: det,
      total: {
        valor_produtos: centsToAmount(itemsTotal),
        valor_desconto: centsToAmount(discount),
        valor_nf: centsToAmount(dueTotal),
        ibs_cbs: {
          valor_ibs: centsToAmount(ibsTotalCents),
          valor_cbs: centsToAmount(cbsTotalCents),
        },
      },
      pagamentos: sale.payments.map((payment) => ({
        forma: PAYMENT_CODE[payment.method],
        valor: centsToAmount(payment.amountCents),
      })),
    },
  };
}
