import { GUARDS_METADATA } from '@nestjs/common/constants';
import { BackgroundJobsAdminController } from '../background-jobs/background-jobs-admin.controller';
import { IdempotencyCommandsController } from '../domain-events/idempotency-commands.controller';
import { PartnerApplicationsController } from '../partner-api/partner-applications.controller';
import { RolesController } from '../roles/roles.controller';
import { PlatformController } from '../tenants/platform.controller';
import { UsersController } from '../users/users.controller';
import { WebhookEndpointsController } from '../webhooks/webhook-endpoints.controller';
import { AuthController } from './auth.controller';
import { StepUpGuard } from './guards/step-up.guard';

describe('privileged mutation step-up coverage', () => {
  function guards(target: object, method: string) {
    const handler = (target as Record<string, unknown>)[method];
    return (Reflect.getMetadata(GUARDS_METADATA, handler as object) ??
      []) as unknown[];
  }

  it.each([
    'create',
    'update',
    'activate',
    'deactivate',
    'resetPassword',
    'setRoles',
  ])('protects UsersController.%s, including create-with-roleIds', (method) => {
    expect(guards(UsersController.prototype, method)).toContain(StepUpGuard);
  });

  it.each(['create', 'update', 'setPermissions'])(
    'protects RolesController.%s',
    (method) => {
      expect(guards(RolesController.prototype, method)).toContain(StepUpGuard);
    },
  );

  // `setPassword` entrou em 29/08/2026 e e a mais forte das quatro: as outras
  // criam conta, OFERECEM um caminho ao titular ou trocam o login. Esta TROCA a
  // credencial de um usuario de outro tenant — sem step-up, um access token
  // roubado de super-admin viraria a conta de qualquer cliente.
  it.each(['provision', 'resetPasswordLink', 'setPassword', 'updateEmail'])(
    'protects privileged PlatformController.%s',
    (method) => {
      expect(guards(PlatformController.prototype, method)).toContain(
        StepUpGuard,
      );
    },
  );

  it('protects superadmin impersonation', () => {
    expect(guards(AuthController.prototype, 'impersonate')).toContain(
      StepUpGuard,
    );
  });

  // As rotas de LOTE nasceram depois das unitarias e herdaram o guard, mas nao
  // o pino: remover o StepUpGuard de redriveBatch/discardBatch nao derrubava
  // teste nenhum ate 29/08/2026 — e um lote descarta/reprocessa ate a fila
  // inteira numa unica requisicao.
  it.each(['redrive', 'discard', 'redriveBatch', 'discardBatch'])(
    'protects BackgroundJobsAdminController.%s',
    (method) => {
      expect(guards(BackgroundJobsAdminController.prototype, method)).toContain(
        StepUpGuard,
      );
    },
  );

  // Credenciais de parceiro sao chaves de API de terceiros: criar app, emitir
  // credencial e revogar sao mutacoes que dao (ou tiram) acesso permanente de
  // fora para dentro. O segredo aparece UMA vez na resposta — quem passa por
  // aqui sem segundo fator leva a chave embora.
  it.each(['create', 'createCredential', 'revokeCredential'])(
    'protects PartnerApplicationsController.%s',
    (method) => {
      expect(guards(PartnerApplicationsController.prototype, method)).toContain(
        StepUpGuard,
      );
    },
  );

  // Webhooks de saida apontam o fluxo de eventos do tenant para uma URL
  // externa. create/update mudam o destino, rotate troca o segredo de
  // assinatura (one-time na resposta) e replay reenvia payload real — todas
  // exigem step-up hoje, e este pino impede que qualquer uma perca o guard em
  // silencio.
  it.each(['create', 'update', 'rotateSigningSecret', 'replay'])(
    'protects WebhookEndpointsController.%s',
    (method) => {
      expect(guards(WebhookEndpointsController.prototype, method)).toContain(
        StepUpGuard,
      );
    },
  );

  it('protects ambiguous idempotency reconciliation', () => {
    expect(
      guards(IdempotencyCommandsController.prototype, 'reconcile'),
    ).toContain(StepUpGuard);
  });
});
