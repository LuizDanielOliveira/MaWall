/**
 * MAIL-001 — prova de entrega REAL pelo caminho do sistema.
 *
 * Nao chama a API do Resend por fora: isso provaria que a credencial existe,
 * nao que o SISTEMA entrega. Aqui rodam as classes de producao — MailService,
 * ResendMailerAdapter, MailProviderCredentialsService, SecretResolverService —
 * com o mesmo template versionado, o mesmo diario duravel e a MESMA
 * referencia selada, aberta pela chave mestra de producao.
 *
 * Por que montado a mao e nao pelo container do Nest: `tsx` usa esbuild, que
 * nao emite `emitDecoratorMetadata`. Sem esses metadados a injecao por tipo
 * enxerga `undefined` e o container nem sobe. Mesma razao pela qual o CLI de
 * drenagem da DLQ monta a infraestrutura manualmente. As classes sao as
 * mesmas; o que muda e quem as instancia.
 *
 * Uso (com as variaveis de PRODUCAO):
 *   railway run --service intelligent-charm -- npx tsx prova-mail-001.ts <destinatario>
 *
 * Arquivo de prova operada, fora de src/: nao entra no build nem no gate.
 */
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';
import { MailProviderCredentialsService } from '../src/mail/mail-provider.factory';
import { MailSuppressionService } from '../src/mail/mail-suppression.service';
import { MailService } from '../src/mail/mail.service';
import { ResendMailerAdapter } from '../src/mail/resend.mailer';
import { SecretResolverService } from '../src/secrets/secret-resolver.service';

async function main(): Promise<void> {
  const destinatario = process.argv[2];
  if (!destinatario) throw new Error('uso: prova-mail-001.ts <destinatario>');

  const config = new ConfigService(process.env);
  const tenantContext = new TenantContextService(config);
  const prisma = new PrismaService(config, tenantContext);
  await prisma.onModuleInit();

  try {
    const secrets = new SecretResolverService(config);
    const credentials = new MailProviderCredentialsService(config, secrets);
    const mailer = new ResendMailerAdapter(config, credentials);
    const suppression = new MailSuppressionService(prisma);
    const mail = new MailService(prisma, config, mailer, suppression);

    console.log(
      JSON.stringify({
        provedor: config.get('MAIL_PROVIDER'),
        envioLigado: config.get('MAIL_ENABLED'),
        remetente: config.get('MAIL_FROM_ADDRESS'),
        // Truncada de proposito: e o cofre fechado, mas nao ha razao para
        // despejar a referencia inteira num log.
        credencial:
          String(config.get('MAIL_PROVIDER_SECRET_REF') ?? '').slice(0, 14) +
          '...',
        habilitado: mail.isEnabled(),
      }),
    );

    /*
     * ESCOPO DE TENANT, e nao de sistema. A primeira versao desta prova abriu
     * um SystemScope inventado e o guard recusou na hora
     * (SYSTEM_SCOPE_NOT_ALLOWLISTED) — a mesma protecao que barrou a campanha
     * da DLQ. Alem de ser a unica que passa, esta e a forma HONESTA: um envio
     * real acontece dentro do tenant dono da mensagem, e o diario de e-mail e
     * tenant-scoped por isso.
     */
    const tenantId = process.env.PROOF_TENANT_ID;
    const branchId = process.env.PROOF_BRANCH_ID;
    if (!tenantId || !branchId) {
      throw new Error('defina PROOF_TENANT_ID e PROOF_BRANCH_ID');
    }
    const resultado = await tenantContext.runWithTenantScope(
      { tenantId, branchId, source: 'internal' },
      () =>
        mail.send({
          tenantId,
          recipient: destinatario,
          referenceId: `mail-001-prova-${Date.now()}`,
          template: 'operational-alert',
          data: {
            tenantName: 'MaWall',
            branchName: 'Luiz D',
            alertTitle: 'Canal de e-mail no dominio proprio',
            severity: 'INFO',
            summary:
              'Esta mensagem saiu do MaWall pelo caminho de producao, assinada pelo dominio mawall.com.br.',
            occurredAt: new Date(),
          },
          regionalization: { locale: 'pt-BR', timeZone: 'America/Sao_Paulo' },
        }),
    );
    console.log('RESULTADO: ' + JSON.stringify(resultado));
  } finally {
    await prisma.onModuleDestroy();
  }
}

main().catch((error: unknown) => {
  console.error(
    'FALHOU: ' + (error instanceof Error ? error.message : String(error)),
  );
  process.exitCode = 1;
});
