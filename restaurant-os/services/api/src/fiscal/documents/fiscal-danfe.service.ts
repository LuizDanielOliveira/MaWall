import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import type {
  DocumentBranchInfo,
  DocumentEnvelope,
} from '../../documents/documents.types';
import {
  emitterOf,
  FISCAL_XML_STORE,
} from '../emission/fiscal-emission.service';
import { decideFiscalSale, loadFiscalBillFacts } from '../emission/fiscal-sale';
import {
  buildNfceBody,
  NfceBuildError,
  type FocusNfceItem,
  type FocusNfcePayment,
} from '../emission/nfce-payload';
import { activeBranchRequired } from '../fiscal-errors';
import type { FiscalXmlStore } from './fiscal-xml-storage';

/**
 * O DANFE NFC-e (nota fiscal, passo F5): o documento que o cliente recebe,
 * impresso na termica do caixa ou mostrado na tela.
 *
 * O CONTEUDO E O QUE FOI PARA A SEFAZ, nao a conta interna: a conta fechada
 * nao muda, entao a mesma montagem da emissao (`decideFiscalSale` +
 * `buildNfceBody`) devolve as mesmas linhas, com o desconto rateado, as
 * outras despesas e as formas de pagamento como sairam. Se o total remontado
 * nao bater com o da nota autorizada, o DANFE NAO sai (um documento fiscal
 * errado e pior que nenhum) e a tela manda abrir a nota pela pagina da Focus.
 *
 * O que o leiaute pede (Manual do DANFE NFC-e) e o que ele mostra:
 *  - emitente (razao social, CNPJ, IE, endereco);
 *  - itens (codigo, descricao, quantidade, unidade, unitario, total);
 *  - quantidade de itens, valor total, descontos, acrescimos, valor a pagar,
 *    formas de pagamento e troco;
 *  - tributos aproximados (Lei 12.741/2012): o `vTotTrib` do XML autorizado,
 *    quando o XML esta guardado (`null` sem ele);
 *  - consulta pela chave (o portal da SEFAZ do estado) e a chave em blocos;
 *  - consumidor (CPF/CNPJ) ou "nao identificado";
 *  - numero, serie, emissao, protocolo e a hora da autorizacao;
 *  - o QR Code; e os avisos de HOMOLOGACAO (sem valor fiscal) e CONTINGENCIA.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type NfceDanfeItem = {
  code: string;
  description: string;
  quantity: string;
  unit: string;
  unitPriceCents: number;
  totalCents: number;
};

export type NfceDanfeData = {
  emitter: {
    legalName: string;
    tradeName: string | null;
    cnpj: string;
    stateRegistration: string | null;
    address: string;
    city: string;
  };
  items: NfceDanfeItem[];
  itemCount: number;
  grossCents: number;
  discountCents: number;
  otherCents: number;
  totalCents: number;
  payments: Array<{ code: string; label: string; amountCents: number }>;
  changeCents: number;
  consumer: { kind: 'CPF' | 'CNPJ'; value: string } | null;
  number: number | null;
  series: number | null;
  issuedAt: string;
  accessKey: string | null;
  accessKeyGroups: string;
  protocol: string | null;
  authorizedAt: string | null;
  consultUrl: string | null;
  qrCodeUrl: string | null;
  environment: 'HOMOLOGACAO' | 'PRODUCAO';
  contingency: boolean;
  approximateTaxesCents: number | null;
};

/** Formas de pagamento da NFC-e (tPag), com o nome que o leiaute imprime. */
export const NFCE_PAYMENT_LABELS: Readonly<Record<string, string>> = {
  '01': 'Dinheiro',
  '02': 'Cheque',
  '03': 'Cartao de Credito',
  '04': 'Cartao de Debito',
  '05': 'Credito Loja',
  '10': 'Vale Alimentacao',
  '11': 'Vale Refeicao',
  '12': 'Vale Presente',
  '13': 'Vale Combustivel',
  '15': 'Boleto Bancario',
  '16': 'Deposito Bancario',
  '17': 'PIX',
  '18': 'Transferencia',
  '19': 'Programa de Fidelidade',
  '20': 'PIX',
  '90': 'Sem Pagamento',
  '99': 'Outros',
};

/**
 * O portal de consulta pela chave, por estado e ambiente. So o que foi
 * conferido entra; estado fora da lista imprime o QR e a chave, e o leiaute
 * aceita a consulta pelo QR.
 */
const CONSULT_URLS: Readonly<
  Record<string, { PRODUCAO: string; HOMOLOGACAO: string }>
> = {
  SP: {
    PRODUCAO: 'https://www.nfce.fazenda.sp.gov.br/consulta',
    HOMOLOGACAO: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
  },
};

const PRINTABLE = new Set(['AUTHORIZED', 'CONTINGENCY']);

export class NfceDanfeUnavailable extends ConflictException {}

/** "25.00" (decimal da Focus) em centavos. */
export function decimalToCents(value: string | undefined | null): number {
  if (typeof value !== 'string' || !/^-?[0-9]+(\.[0-9]{1,10})?$/u.test(value)) {
    return 0;
  }
  const [whole, fraction = ''] = value.split('.');
  const cents =
    Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return value.startsWith('-') && Number(whole) === 0 ? -cents : cents;
}

export function groupAccessKey(key: string | null): string {
  return key ? (key.match(/.{1,4}/gu) ?? []).join(' ') : '';
}

export function formatCnpj(cnpj: string | null): string {
  if (!cnpj || !/^[0-9A-Z]{14}$/u.test(cnpj)) return cnpj ?? '';
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

export function formatCpf(cpf: string): string {
  return /^[0-9]{11}$/u.test(cpf)
    ? `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`
    : cpf;
}

/** O `vTotTrib` do total do XML autorizado (Lei 12.741/2012). */
export function approximateTaxesFromXml(
  xml: Buffer | Uint8Array,
): number | null {
  const text = Buffer.from(xml).toString('utf8');
  const total =
    /<ICMSTot>[\s\S]*?<vTotTrib>([0-9]+(?:\.[0-9]{1,2})?)<\/vTotTrib>/u.exec(
      text,
    );
  return total ? decimalToCents(total[1]) : null;
}

@Injectable()
export class FiscalDanfeService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(FISCAL_XML_STORE)
    private readonly xmlStore?: FiscalXmlStore,
  ) {}

  async danfe(
    user: JwtPayload,
    documentId: string,
  ): Promise<DocumentEnvelope<NfceDanfeData>> {
    if (!user.branchId) throw activeBranchRequired();
    const scope = { tenantId: user.tenantId, branchId: user.branchId };
    const document = await this.prisma.fiscalDocument.findFirst({
      where: {
        id: documentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
    });
    if (!document) {
      throw new NotFoundException({
        code: 'FISCAL_DOCUMENT_NOT_FOUND',
        message: 'Nota fiscal nao encontrada nesta filial.',
      });
    }
    if (!PRINTABLE.has(document.status)) {
      throw new NfceDanfeUnavailable({
        code: 'FISCAL_DANFE_NOT_PRINTABLE',
        message: 'So a nota autorizada (ou em contingencia) tem DANFE.',
        status: document.status,
      });
    }
    const [profile, branch, facts] = await Promise.all([
      this.prisma.branchFiscalProfile.findUnique({
        where: { tenantId_branchId: scope },
      }),
      this.prisma.branch.findFirst({
        where: { id: scope.branchId, tenantId: scope.tenantId },
        select: { name: true, timezone: true, currency: true, locale: true },
      }),
      loadFiscalBillFacts(this.prisma, scope, document.billId),
    ]);
    if (!profile || !branch || !facts) throw this.mismatch();
    const decision = decideFiscalSale(
      facts,
      emitterOf(profile),
      document.recipientTaxId,
    );
    if (decision.kind !== 'DUE') throw this.mismatch();
    const issuedAt = document.authorizedAt ?? document.createdAt;
    let built;
    try {
      built = buildNfceBody({
        ...decision.sale,
        ref: document.providerRef,
        issuedAt,
      });
    } catch (error) {
      if (error instanceof NfceBuildError) throw this.mismatch();
      throw error;
    }
    if (built.totalCents !== document.totalCents) throw this.mismatch();

    const body = built.body;
    const lines = (body.items as FocusNfceItem[] | undefined) ?? [];
    const items: NfceDanfeItem[] = lines.map((line) => {
      const quantity = String(line.quantidade_comercial ?? '1');
      return {
        code: String(line.codigo_produto ?? ''),
        description: String(line.descricao ?? ''),
        quantity: quantity.replace(/\.?0+$/u, '') || '0',
        unit: String(line.unidade_comercial ?? 'UN'),
        unitPriceCents: decimalToCents(line.valor_unitario_comercial),
        totalCents: decimalToCents(line.valor_bruto),
      };
    });
    const sum = (field: string) =>
      lines.reduce((total, line) => total + decimalToCents(line[field]), 0);
    const payments = (
      (body.formas_pagamento as FocusNfcePayment[] | undefined) ?? []
    ).map((payment) => ({
      code: payment.forma_pagamento,
      label: NFCE_PAYMENT_LABELS[payment.forma_pagamento] ?? 'Outros',
      amountCents: decimalToCents(payment.valor_pagamento),
    }));
    const recipient =
      typeof body.cpf_destinatario === 'string'
        ? { kind: 'CPF' as const, value: formatCpf(body.cpf_destinatario) }
        : typeof body.cnpj_destinatario === 'string'
          ? {
              kind: 'CNPJ' as const,
              value: formatCnpj(body.cnpj_destinatario),
            }
          : null;
    const environment =
      document.sefazEnvironment === 'PRODUCAO' ? 'PRODUCAO' : 'HOMOLOGACAO';

    const data: NfceDanfeData = {
      emitter: {
        legalName: profile.legalName ?? branch.name,
        tradeName: profile.tradeName,
        cnpj: formatCnpj(profile.cnpj),
        stateRegistration: profile.stateRegistration,
        address: [
          profile.addressStreet,
          profile.addressNumber,
          profile.addressComplement,
          profile.addressDistrict,
        ]
          .filter(Boolean)
          .join(', '),
        city: [profile.cityName, profile.state].filter(Boolean).join(' - '),
      },
      items,
      itemCount: items.length,
      grossCents: sum('valor_bruto'),
      discountCents: sum('valor_desconto'),
      otherCents: sum('valor_outras_despesas'),
      totalCents: document.totalCents,
      payments,
      changeCents: decimalToCents(body.valor_troco as string | undefined),
      consumer: recipient,
      number: document.number,
      series: document.series,
      issuedAt: issuedAt.toISOString(),
      accessKey: document.accessKey,
      accessKeyGroups: groupAccessKey(document.accessKey),
      protocol: document.authorizationProtocol,
      authorizedAt: document.authorizedAt?.toISOString() ?? null,
      consultUrl: profile.state
        ? (CONSULT_URLS[profile.state]?.[environment] ?? null)
        : null,
      qrCodeUrl: document.qrCodeUrl,
      environment,
      contingency: document.status === 'CONTINGENCY',
      approximateTaxesCents: await this.approximateTaxes(scope, document),
    };
    return {
      type: 'NFCE_DANFE',
      title: 'DANFE NFC-e',
      issuedAt: new Date().toISOString(),
      layout: 'thermal-80mm',
      branch: branch as DocumentBranchInfo,
      data,
      footer: [],
    };
  }

  private async approximateTaxes(
    scope: { tenantId: string; branchId: string },
    document: { xmlStorageKey: string | null; xmlSha256: string | null },
  ): Promise<number | null> {
    if (!this.xmlStore || !document.xmlStorageKey || !document.xmlSha256) {
      return null;
    }
    try {
      const xml = await this.xmlStore.get(
        scope,
        document.xmlStorageKey,
        document.xmlSha256,
      );
      return approximateTaxesFromXml(xml);
    } catch {
      return null;
    }
  }

  private mismatch() {
    return new NfceDanfeUnavailable({
      code: 'FISCAL_DANFE_UNAVAILABLE',
      message:
        'Nao deu para montar o DANFE desta nota. Abra a nota pela pagina da Focus.',
    });
  }
}
