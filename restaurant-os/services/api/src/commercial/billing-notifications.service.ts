import { Injectable, Logger } from '@nestjs/common';
import { BillingInvoiceStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MailService } from '../mail/mail.service';
import type { MailRegionalization } from '../mail/templates/mail-templates';
import { safeErrorDescriptor } from '../observability/safe-log';

/**
 * O AVISO QUE NUNCA SAIA — o template `billing-invoice` sem remetente.
 *
 * O QUE FOI MEDIDO (auditoria de W1). `src/mail/templates/mail-templates.ts`
 * tem o template `billing-invoice` COMPLETO desde MAIL-001: assunto, texto,
 * HTML, escape, versao e journal. Nenhuma linha do sistema o chamava. O trilho
 * de e-mail esta PRODUCTION_PROVEN desde 25/08/2026 (dominio proprio, SPF e
 * DKIM verificados) e a regua de inadimplencia ganhou relogio no mesmo dia —
 * de modo que o estado real era: um restaurante atravessava D+1, D+15, D+25 e
 * chegava SUSPENSO em D+30 sem que uma unica mensagem saisse daqui. A regua
 * inteira estava escrita para ser previsivel e era, para o cliente,
 * indistinguivel de um corte sem aviso.
 *
 * OS TRES MOMENTOS, e por que sao tres e nao um:
 *
 *   1. `invoiceIssued`     — a fatura do ciclo nasceu e ha o que pagar;
 *   2. `chargeFailed`      — uma tentativa foi recusada (D+1 / D+3 / D+5);
 *   3. `suspensionScheduled` — D+25, quando a data passa a estar prometida.
 *
 * O TEMPLATE E UM SO, e isto e uma limitacao declarada, nao um descuido.
 * `billing-invoice` e o unico template de cobranca que existe, e `src/mail`
 * nao pertence a esta frente. O texto que ele renderiza ("fatura X, valor Y,
 * vencimento Z") e VERDADEIRO nos tres momentos, porque nos tres a fatura
 * continua aberta. O que ele ainda NAO diz e a data da suspensao com todas as
 * letras — e essa continua sendo parede: o aviso de D+25 merece template
 * proprio, e cria-lo e decisao de quem manda em `src/mail`.
 *
 * A IDEMPOTENCIA NAO E NOVA — ela ja mora no `MailService`, que deduplica por
 * `sha256(tenant, template, destinatario, referencia)`. O que esta classe faz
 * e escolher a REFERENCIA de modo que cada aviso seja exatamente um:
 *
 *   - fatura emitida        → `saas-billing:invoice-issued:{invoiceId}`
 *   - cobranca recusada     → `saas-billing:charge-failed:{invoiceId}:a{n}`
 *   - suspensao agendada    → `saas-billing:suspension-scheduled:{subId}:{ISO}`
 *
 * A tentativa entra na chave da recusa DE PROPOSITO: as tres tentativas da
 * regua sao tres avisos legitimos, e uma chave por fatura calaria D+3 e D+5.
 * A data entra na chave da suspensao pelo mesmo motivo invertido: o degrau de
 * D+25 e reentrante e um reagendamento para OUTRA data e outro aviso, mas dois
 * ticks sobre a MESMA data nao podem virar dois e-mails.
 *
 * NADA AQUI DERRUBA A REGUA. Todo caminho de falha e engolido com log: o e-mail
 * e um aviso sobre o dinheiro, nunca o dinheiro. Um provedor de e-mail fora do ar
 * nao pode impedir uma fatura de abrir nem uma suspensao de acontecer — e o
 * inverso (a regua parar porque o SMTP caiu) seria um defeito muito pior do que
 * o silencio que esta classe veio consertar.
 */
@Injectable()
export class BillingNotificationsService {
  private readonly logger = new Logger(BillingNotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** A fatura do ciclo nasceu: ha o que pagar e o prazo comeca a correr. */
  async notifyInvoiceIssued(input: { tenantId: string; invoiceId: string }) {
    await this.deliver({
      tenantId: input.tenantId,
      invoiceId: input.invoiceId,
      referenceId: `saas-billing:invoice-issued:${input.invoiceId}`,
      moment: 'invoice_issued',
    });
  }

  /**
   * Uma tentativa de cobranca foi recusada. `attempt` e o contador da FATURA
   * (o mesmo que cunha a chave idempotente do provedor), entao cada tentativa
   * gera no maximo um aviso e nenhuma tentativa fica muda.
   */
  async notifyChargeFailed(input: {
    tenantId: string;
    invoiceId: string;
    attempt: number;
  }) {
    await this.deliver({
      tenantId: input.tenantId,
      invoiceId: input.invoiceId,
      referenceId: `saas-billing:charge-failed:${input.invoiceId}:a${input.attempt}`,
      moment: 'charge_failed',
    });
  }

  /**
   * D+25: a suspensao ganhou data. O aviso viaja colado a fatura em aberto mais
   * ANTIGA da assinatura — que e a divida que originou o degrau. Sem fatura
   * aberta nao ha aviso: seria um e-mail de cobranca sem cobranca.
   */
  async notifySuspensionScheduled(input: {
    tenantId: string;
    subscriptionId: string;
    scheduledFor: Date;
  }) {
    const invoice = await this.prisma.billingInvoice.findFirst({
      where: {
        tenantId: input.tenantId,
        subscriptionId: input.subscriptionId,
        status: BillingInvoiceStatus.OPEN,
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!invoice) return;
    await this.deliver({
      tenantId: input.tenantId,
      invoiceId: invoice.id,
      referenceId: `saas-billing:suspension-scheduled:${input.subscriptionId}:${input.scheduledFor.toISOString()}`,
      moment: 'suspension_scheduled',
    });
  }

  /**
   * O caminho unico de entrega. Resolve destinatario e regionalizacao, monta o
   * `billing-invoice` e delega ao `MailService` — que decide sozinho se envia,
   * deduplica, suprime ou registra `SKIPPED_DISABLED` (o estado de hoje, com
   * MAIL_ENABLED=false).
   */
  private async deliver(input: {
    tenantId: string;
    invoiceId: string;
    referenceId: string;
    moment: 'invoice_issued' | 'charge_failed' | 'suspension_scheduled';
  }) {
    try {
      const invoice = await this.prisma.billingInvoice.findFirst({
        where: { id: input.invoiceId, tenantId: input.tenantId },
        select: {
          id: true,
          externalInvoiceId: true,
          amountCents: true,
          currency: true,
          dueAt: true,
          createdAt: true,
        },
      });
      if (!invoice) return;

      const destino = await this.resolveRecipient(input.tenantId);
      if (!destino) {
        /*
         * Tenant sem titular ATIVO com e-mail. Nao e caminho normal — e o
         * estado de uma conta cujo dono foi desativado sem sucessor. Registrar
         * e o certo: silencio aqui seria a repeticao exata do defeito que esta
         * classe veio consertar, so que um nivel abaixo.
         */
        this.logger.warn(
          JSON.stringify({
            event: 'saas_billing_notice_without_recipient',
            moment: input.moment,
            tenantId: input.tenantId,
          }),
        );
        return;
      }

      const outcome = await this.mail.send({
        tenantId: input.tenantId,
        recipient: destino.email,
        referenceId: input.referenceId,
        template: 'billing-invoice',
        data: {
          tenantName: destino.tenantName,
          // O numero que o cliente ve e o id EXTERNO da fatura — o mesmo que o
          // provedor conhece e o unico que sobrevive a uma conversa com o
          // suporte. O uuid interno nunca sai daqui.
          invoiceNumber: invoice.externalInvoiceId,
          amountDueCents: invoice.amountCents,
          currency: invoice.currency,
          dueDate: invoice.dueAt ?? invoice.createdAt,
        },
        regionalization: destino.regionalization,
      });
      this.logger.log(
        JSON.stringify({
          event: 'saas_billing_notice',
          moment: input.moment,
          tenantId: input.tenantId,
          invoiceId: invoice.id,
          outcome: outcome.status,
        }),
      );
    } catch (error) {
      // A regua nao pode parar por causa do aviso. Ver o cabecalho.
      this.logger.error(
        JSON.stringify({
          event: 'saas_billing_notice_failed',
          moment: input.moment,
          tenantId: input.tenantId,
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * QUEM RECEBE: o titular. O papel `owner` e o unico que carrega
   * `tenant.manage` no catalogo RBAC — a mesma autoridade que a rota de
   * cancelamento exige. Cobranca de assinatura e assunto da EMPRESA, e mandar
   * um aviso de suspensao para o gerente de uma filial seria contar a metade
   * errada da historia.
   *
   * Empate resolvido pelo mais ANTIGO: estavel entre chamadas, entao o mesmo
   * tenant nao troca de destinatario entre o aviso de D+1 e o de D+25 — o que
   * furaria a deduplicacao (a chave inclui o destinatario) e mandaria o mesmo
   * aviso duas vezes, para duas pessoas.
   */
  private async resolveRecipient(tenantId: string) {
    const [owner, branch, tenant] = await Promise.all([
      this.prisma.user.findFirst({
        where: {
          tenantId,
          status: 'ACTIVE',
          roles: { some: { role: { key: 'owner' } } },
        },
        orderBy: { createdAt: 'asc' },
        select: { email: true },
      }),
      // MONEY-01: locale e fuso saem da REGIONALIZACAO da filial principal,
      // nunca de constante. Sem filial nao ha como formatar dinheiro e data
      // honestamente, e o aviso e suprimido em vez de sair com um default.
      this.prisma.branch.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
        select: { locale: true, timezone: true },
      }),
      this.prisma.tenant.findFirst({
        where: { id: tenantId },
        select: { name: true },
      }),
    ]);
    if (!owner?.email || !branch || !tenant) return null;
    const regionalization: MailRegionalization = {
      locale: branch.locale,
      timeZone: branch.timezone,
    };
    return { email: owner.email, tenantName: tenant.name, regionalization };
  }
}
