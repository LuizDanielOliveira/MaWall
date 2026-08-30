import { MODULE_METADATA } from '@nestjs/common/constants';
import { AuthModule } from './auth.module';
import { MailModule } from '../mail/mail.module';
import { TenantsModule } from '../tenants/tenants.module';

/**
 * O DEFEITO QUE ESTE ARQUIVO IMPEDE DE VOLTAR, e ele nao era de codigo.
 *
 * Em 29/08/2026 o correio transacional estava PRONTO e LIGADO em producao
 * (`MAIL_ENABLED=true`, `MAIL_PROVIDER=resend`), com os templates
 * `owner-invite` e `password-recovery` escritos, versionados e testados desde a
 * campanha MAIL-001. O template de recuperacao nunca havia sido usado por
 * nenhum codigo de producao, e o convite so saia pelo funil publico de signup
 * — que esta desligado.
 *
 * A causa do repasse manual do link nao era uma decisao de seguranca nem uma
 * peca faltando: era UMA LINHA DE IMPORT ausente. `TenantsModule` (que
 * provisiona a conta e emite o link administrativo) e `AuthModule` (que emite e
 * consome os tokens de identidade) simplesmente nao conheciam o `MailModule`.
 *
 * Um defeito assim nao aparece em nenhum teste de servico: cada peca passa
 * sozinha, e o que falta e a costura. `MailModule` tambem nao e `@Global()`, o
 * que torna a omissao invisivel ate alguem tentar injetar o `MailService` em
 * tempo de execucao — e ai o processo nem sobe (ver a receita do grafo de
 * injecao nao testado). Este arquivo cobra a costura diretamente.
 */
describe('costura do correio nos fluxos de identidade', () => {
  function imports(target: object): unknown[] {
    return (Reflect.getMetadata(MODULE_METADATA.IMPORTS, target) ??
      []) as unknown[];
  }

  it('AuthModule conhece o MailModule (convite, aviso e recuperacao publica)', () => {
    expect(imports(AuthModule)).toContain(MailModule);
  });

  it('TenantsModule conhece o MailModule (convite do provisionamento assistido)', () => {
    expect(imports(TenantsModule)).toContain(MailModule);
  });
});
