import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialModule } from '../commercial/commercial.module';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { MailModule } from '../mail/mail.module';
import { RealtimeService } from '../realtime/realtime.service';
import { UsersModule } from '../users/users.module';
import { PlatformController } from './platform.controller';
import { TenantLifecycleService } from './tenant-lifecycle.service';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';

// SEM `JwtModule.register({})` aqui — ver `jwt.constants.ts` e `users.module.ts`.
@Module({
  /*
   * `MailModule` entrou em 29/08/2026 pelo convite do provisionamento
   * ASSISTIDO. O funil publico de signup (`self-signup.module.ts`) ja o
   * importava e ja enviava `owner-invite` desde MAIL-001 — e o funil publico
   * esta desligado. O caminho que o dono da plataforma usa TODO DIA era o
   * unico sem correio: a conta nascia e o link ia embora dentro de uma
   * resposta HTTP, para ser repassado a mao, cliente por cliente.
   */
  imports: [UsersModule, CommercialModule, MailModule],
  controllers: [TenantsController, PlatformController],
  providers: [
    TenantsService,
    SuperAdminGuard,
    /*
     * `useFactory` E NAO A CLASSE DIRETO — a mesma armadilha ja documentada em
     * `retention.module.ts`, e ja medida uma vez em producao.
     *
     * `TenantLifecycleService` recebe o relogio no ultimo parametro com valor
     * padrao em TypeScript (`clock: () => Date = () => new Date()`). Valor
     * padrao NAO e dependencia opcional para o Nest: o container le os
     * metadados de tipo, ve `Function` naquele indice e recusa montar o grafo.
     * Sem provider chamado `Function`, o boot inteiro morre ANTES de existir
     * logger — `node dist/main` saindo com codigo 1, mudo, do jeito que ja
     * derrubou cinco servicos de uma vez com 5.334 testes verdes.
     *
     * A fabrica torna a escolha do relogio explicita, que e onde ela deve
     * estar: producao usa o relogio de parede e o spec constroi a classe a mao
     * com tempo fixo.
     */
    {
      provide: TenantLifecycleService,
      /*
       * `ConfigService` entra pela chave do pseudonimo da trilha
       * (`LOG_PSEUDONYM_KEY`): os quatro degraus registram QUEM mandou, e o
       * ator vai para `AuditLog` como `actorEmailRef`, nunca como e-mail. Vem
       * pelo `inject` — e nao pelo valor padrao do construtor — porque um
       * `new ConfigService()` acertaria por acidente (ele le `process.env`) e
       * deixaria a dependencia invisivel no unico caminho que importa. O
       * `ConfigModule` e global desde `app.module.ts`, entao o token resolve.
       */
      inject: [
        PrismaService,
        AuditLogService,
        TenantContextService,
        RealtimeService,
        ConfigService,
      ],
      useFactory: (
        prisma: PrismaService,
        auditLogService: AuditLogService,
        tenantContext: TenantContextService,
        realtime: RealtimeService,
        config: ConfigService,
      ) =>
        new TenantLifecycleService(
          prisma,
          auditLogService,
          tenantContext,
          realtime,
          () => new Date(),
          config,
        ),
    },
  ],
  // O funil publico de signup (ONB-SELF-001) faz handoff para o MESMO
  // provisionamento assistido — exportar e o que impede a logica duplicada.
  exports: [TenantsService],
})
export class TenantsModule {}
