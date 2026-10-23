import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import type { DocumentEnvelope } from '../../documents/documents.types';
import { FISCAL_XML_STORE } from '../emission/fiscal-emission.service';
import { validateStoredAuthorization } from './fiscal-xml-recovery';
import { activeBranchRequired } from '../fiscal-errors';
import type { FiscalXmlStore } from './fiscal-xml-storage';

/**
 * O DANFE NFC-e (nota fiscal, passo F5): o documento que o cliente recebe,
 * impresso na termica do caixa ou mostrado na tela.
 *
 * Conteudo historico extraido exclusivamente do XML autorizado, com hash e
 * identidade conferidos. Mudancas no perfil, catalogo ou tributacao nao
 * remontam uma venda antiga. Sem XML valido, a pagina da Focus continua
 * disponivel enquanto a recuperacao automatica tenta arquivar o documento.
 * A contingencia ainda sem autorizacao usa o DANFE original do provedor.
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

const PRINTABLE = new Set(['AUTHORIZED']);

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
        message:
          'O DANFE local exige a nota autorizada. Na contingencia, use o documento original da Focus.',
        status: document.status,
      });
    }
    if (!this.xmlStore || !document.xmlStorageKey || !document.xmlSha256) {
      throw this.mismatch();
    }
    let authorized;
    try {
      authorized = await validateStoredAuthorization(
        this.prisma,
        this.xmlStore,
        scope,
        document,
      );
      if (!authorized) throw this.mismatch();
    } catch {
      throw this.mismatch();
    }
    const { items, consumer, ...historical } = authorized;
    const data: NfceDanfeData = {
      ...historical,
      emitter: {
        ...historical.emitter,
        cnpj: formatCnpj(historical.emitter.cnpj),
      },
      items: items.map(({ unitPrice, ...item }) => ({
        ...item,
        unitPriceCents: decimalToCents(unitPrice),
      })),
      itemCount: items.length,
      payments: authorized.payments.map((payment) => ({
        ...payment,
        label: NFCE_PAYMENT_LABELS[payment.code] ?? 'Outros',
      })),
      consumer: consumer
        ? {
            ...consumer,
            value:
              consumer.kind === 'CPF'
                ? formatCpf(consumer.value)
                : formatCnpj(consumer.value),
          }
        : null,
      accessKeyGroups: groupAccessKey(authorized.accessKey),
      contingency: false,
    };
    // NFC-e is denominated in BRL. Preserve the offset printed in the original
    // XML; even the branch's current timezone must not change old receipts.
    const offset = /([+-])(\d\d):00$/.exec(authorized.issuedAt);
    const timezone = offset
      ? `Etc/GMT${offset[1] === '-' ? '+' : '-'}${Number(offset[2])}`
      : 'UTC';
    return {
      type: 'NFCE_DANFE',
      title: 'DANFE NFC-e',
      issuedAt: new Date().toISOString(),
      layout: 'thermal-80mm',
      branch: {
        name: authorized.emitter.legalName,
        timezone,
        currency: 'BRL',
        locale: 'pt-BR',
      },
      data,
      footer: [],
    };
  }

  private mismatch() {
    return new NfceDanfeUnavailable({
      code: 'FISCAL_DANFE_UNAVAILABLE',
      message:
        'Nao deu para montar o DANFE desta nota. Abra a nota pela pagina da Focus.',
    });
  }
}
