import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { displayRecipientTaxId } from '../fiscal/documents/fiscal-document.view';
import { isFiscalDocumentStatus } from '../fiscal/documents/fiscal-document.vocabulary';

type Scope = { tenantId: string; branchId: string };

export function publicFiscalUrl(
  value: string | null,
  allowHttp = false,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return !url.username &&
      !url.password &&
      (url.protocol === 'https:' || (allowHttp && url.protocol === 'http:'))
      ? url.href
      : null;
  } catch {
    return null;
  }
}

@Injectable()
export class PublicOrderFiscalService {
  constructor(private readonly prisma: PrismaService) {}

  async read(scope: Scope, trackingTokenHash: string) {
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        trackingTokenHash,
      },
      select: { orderId: true, channel: true, fiscalRecipientTaxId: true },
    });
    if (!ticket) throw new NotFoundException('Pedido não encontrado');
    // One table bill can contain other guests' orders. Its invoice is private
    // to the cashier; a single order token never grants the whole table bill.
    if (ticket.channel === 'DINE_IN')
      return { available: false, recipient: null, document: null };
    const profile = await this.prisma.branchFiscalProfile.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: { issuanceEnabledAt: true },
    });
    const recipient = displayRecipientTaxId(ticket.fiscalRecipientTaxId);
    const bill = ticket.orderId
      ? await this.prisma.bill.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            orderId: ticket.orderId,
          },
          select: { id: true },
        })
      : null;
    const document = bill
      ? await this.prisma.fiscalDocument.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            billId: bill.id,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            status: true,
            sefazEnvironment: true,
            series: true,
            number: true,
            recipientTaxId: true,
            danfeUrl: true,
            qrCodeUrl: true,
          },
        })
      : null;
    if (!document || !isFiscalDocumentStatus(document.status)) {
      return {
        available: Boolean(profile?.issuanceEnabledAt),
        recipient,
        document: null,
      };
    }
    const canOpen = ['AUTHORIZED', 'CONTINGENCY', 'CANCELLED'].includes(
      document.status,
    );
    return {
      available: true,
      recipient: displayRecipientTaxId(document.recipientTaxId) ?? recipient,
      document: {
        status: document.status,
        environment: document.sefazEnvironment,
        series: document.series,
        number: document.number,
        danfeUrl: canOpen ? publicFiscalUrl(document.danfeUrl) : null,
        consultationUrl: canOpen
          ? publicFiscalUrl(document.qrCodeUrl, true)
          : null,
      },
    };
  }
}
