import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MercadoPagoOAuthService,
  type MercadoPagoAccountStatus,
} from './mercadopago-oauth.service';
import { MercadoPagoLinkController } from './mercadopago-oauth.controller';
import type { JwtPayload } from '../auth/auth.types';

/**
 * A TELA DO VINCULO — o que ela precisa saber, e o que ela NUNCA pode receber.
 *
 * Tres travas em serie separavam producao de uma cobranca real, e a que faltava
 * nao era chave nenhuma: era esta tela. O servidor sabia vincular desde o dia
 * do OAuth; o dono nao tinha onde clicar. Estas provas cobrem a superficie que
 * fechou essa distancia, e a cobrem pelos casos em que ela mentiria.
 */

const CONFIG_COM_OAUTH = new ConfigService({
  MERCADOPAGO_CLIENT_ID: 'client-id',
  MERCADOPAGO_CLIENT_SECRET: 'client-secret',
  MERCADOPAGO_REDIRECT_URI:
    'https://exemplo.test/api/payments/accounts/mercadopago/callback',
});

const CONFIG_SEM_OAUTH = new ConfigService({});

const USUARIO: JwtPayload = {
  sub: 'u-1',
  tenantId: 't-1',
  branchId: 'b-1',
} as JwtPayload;

/** Sessao de escopo de CONTA: valida, autenticada, e sem filial escolhida. */
const USUARIO_SEM_FILIAL: JwtPayload = {
  sub: 'u-1',
  tenantId: 't-1',
  branchId: null,
} as unknown as JwtPayload;

function servico(config: ConfigService, linha: unknown) {
  const prisma = {
    paymentProviderAccount: {
      findFirst: jest.fn(async () => linha),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    // A regua da vitrine (Pix/cartao no link) entra no retrato desde 03/09;
    // sem linha de ajustes da filial ela resolve pelos padroes do release.
    branchSettings: {
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
  };
  const service = new MercadoPagoOAuthService(
    prisma as never,
    config,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma };
}

/** Passa direto: o segundo fator tem provas proprias em outro arquivo. */
const STEP_UP_QUE_ACEITA = { require: jest.fn(async () => undefined) };

describe('a tela do vinculo', () => {
  beforeEach(() => STEP_UP_QUE_ACEITA.require.mockClear());

  /*
   * O CAMPO QUE NAO PODE EXISTIR NA RESPOSTA.
   *
   * `credentialRef` e o par de tokens OAuth selado. Ele nao aparece no tipo, o
   * que ja impede o descuido em tempo de compilacao — mas um `select` mais
   * largo somado a um spread devolveria a coluna inteira em tempo de execucao,
   * e o TypeScript nao veria nada. Esta prova olha os BYTES da resposta.
   */
  it('nunca devolve credencial, nem por descuido de select', async () => {
    const { service } = servico(CONFIG_COM_OAUTH, {
      publicId: 'pub-1',
      status: 'ACTIVE',
      externalAccountRef: '1234567890',
      environment: 'production',
      displayName: 'Filial Centro',
      authorizedAt: new Date('2026-08-26T12:00:00.000Z'),
      credentialExpiresAt: new Date('2027-02-22T12:00:00.000Z'),
      revokedAt: null,
      lastErrorCode: null,
      // A coluna que jamais pode atravessar, plantada aqui de proposito.
      credentialRef: 'scoped:v1:digest:PAYLOAD-SECRETO',
    });

    const retrato = await service.status({ tenantId: 't-1', branchId: 'b-1' });

    const serializado = JSON.stringify(retrato);
    expect(serializado).not.toContain('PAYLOAD-SECRETO');
    expect(serializado).not.toContain('scoped:v1');
    expect(Object.keys(retrato)).not.toContain('credentialRef');
  });

  /*
   * PENDING NAO E VINCULADO.
   *
   * A linha nasce quando o lojista CLICA, nao quando ele autoriza. Se ele
   * fechar a aba do Mercado Pago no meio, a linha fica PENDING_AUTHORIZATION
   * para sempre. Chamar isso de vinculado mostraria "conta conectada" numa
   * filial que devolve NO_ACCOUNT_LINKED na primeira venda de sabado.
   */
  it('nao chama de vinculada a linha que o lojista abandonou no meio', async () => {
    const { service } = servico(CONFIG_COM_OAUTH, {
      publicId: 'pub-1',
      status: 'PENDING_AUTHORIZATION',
      externalAccountRef: null,
      environment: 'production',
      displayName: null,
      authorizedAt: null,
      credentialExpiresAt: null,
      revokedAt: null,
      lastErrorCode: null,
    });

    const retrato = await service.status({ tenantId: 't-1', branchId: 'b-1' });

    expect(retrato.linked).toBe(false);
    expect(retrato.state).toBe('PENDING_AUTHORIZATION');
  });

  /*
   * ATIVA SEM `externalAccountRef` TAMBEM NAO COBRA.
   *
   * O status sozinho e uma afirmacao sobre a linha; o accountRef e a prova de
   * que existe conta do outro lado. O registry exige os dois (`availableFor`),
   * e a tela precisa concordar com ele — senao mostra "recebendo" para uma
   * filial que o proprio caminho do dinheiro considera indisponivel.
   */
  it('concorda com o registry: ACTIVE sem conta do provedor nao e vinculo', async () => {
    const { service } = servico(CONFIG_COM_OAUTH, {
      publicId: 'pub-1',
      status: 'ACTIVE',
      externalAccountRef: null,
      environment: 'production',
      displayName: null,
      authorizedAt: new Date(),
      credentialExpiresAt: new Date(Date.now() + 86_400_000),
      revokedAt: null,
      lastErrorCode: null,
    });

    const retrato = await service.status({ tenantId: 't-1', branchId: 'b-1' });
    expect(retrato.linked).toBe(false);
  });

  /*
   * REVOGADO E DIFERENTE DE NUNCA VINCULADO.
   *
   * Sao duas telas distintas: uma explica o que fazer da primeira vez, a outra
   * diz que o vinculo caiu e que refazer e um clique. Colapsar as duas foi
   * exatamente o defeito de 180 dias descrito na auditoria — o lojista lia
   * "esta filial nunca vinculou uma conta" sobre um vinculo que ele fez.
   */
  it('distingue revogado de nunca vinculado', async () => {
    const { service: comLinha } = servico(CONFIG_COM_OAUTH, {
      publicId: 'pub-1',
      status: 'REVOKED',
      externalAccountRef: '1234567890',
      environment: 'production',
      displayName: null,
      authorizedAt: new Date('2026-01-01T00:00:00.000Z'),
      credentialExpiresAt: null,
      revokedAt: new Date('2026-08-01T00:00:00.000Z'),
      lastErrorCode: 'OPERATOR:conta errada',
    });
    const { service: semLinha } = servico(CONFIG_COM_OAUTH, null);

    const revogado = await comLinha.status({
      tenantId: 't-1',
      branchId: 'b-1',
    });
    const nunca = await semLinha.status({ tenantId: 't-1', branchId: 'b-1' });

    expect(revogado.state).toBe('REVOKED');
    expect(revogado.revokedAt).toBe('2026-08-01T00:00:00.000Z');
    expect(nunca.state).toBe('NEVER_LINKED');
    expect(nunca.revokedAt).toBeNull();
    expect(revogado.state).not.toBe(nunca.state);
  });

  /*
   * O AVISO DOS 180 DIAS.
   *
   * O token vence em ~180 dias e a renovacao e automatica, mas ela pode falhar
   * — provedor fora, refresh recusado. Sem contagem visivel, a primeira quebra
   * chega meio ano depois do vinculo, quando ninguem mais lembra que existe um
   * vinculo para quebrar.
   */
  it('conta os dias que faltam para o token vencer, e diz quando ja venceu', async () => {
    const daquiA30Dias = new Date(Date.now() + 30 * 86_400_000);
    const { service: futuro } = servico(CONFIG_COM_OAUTH, {
      publicId: 'p',
      status: 'ACTIVE',
      externalAccountRef: '1',
      environment: 'production',
      displayName: null,
      authorizedAt: new Date(),
      credentialExpiresAt: daquiA30Dias,
      revokedAt: null,
      lastErrorCode: null,
    });

    const vencidoOntem = new Date(Date.now() - 2 * 86_400_000);
    const { service: passado } = servico(CONFIG_COM_OAUTH, {
      publicId: 'p',
      status: 'ACTIVE',
      externalAccountRef: '1',
      environment: 'production',
      displayName: null,
      authorizedAt: new Date(),
      credentialExpiresAt: vencidoOntem,
      revokedAt: null,
      lastErrorCode: null,
    });

    const a = await futuro.status({ tenantId: 't-1', branchId: 'b-1' });
    const b = await passado.status({ tenantId: 't-1', branchId: 'b-1' });

    /*
     * Faixa, e nao igualdade: entre montar a data e ler o relogio passa um
     * numero desconhecido de milissegundos, e `floor` cai para 29 quando esse
     * numero cruza um limite. Cravar 30 produziria uma prova que falha uma vez
     * a cada muitas execucoes — o tipo de vermelho que se aprende a ignorar.
     */
    expect(a.renewalDueInDays).toBeGreaterThanOrEqual(29);
    expect(a.renewalDueInDays).toBeLessThanOrEqual(30);
    expect(b.renewalDueInDays).toBeLessThan(0);
  });

  /*
   * AMBIENTE SEM OAUTH: a tela nao pode oferecer um botao que so da erro.
   */
  /*
   * "VINCULADA" E "COBRA CARTAO" SAO PERGUNTAS DIFERENTES.
   *
   * O caso real: uma filial que autorizou antes de a chave publica passar a ser
   * gravada. A credencial dela e valida, a conta esta certa, o Pix emite QR
   * normalmente — e o cartao nao tem como ser tokenizado no navegador, porque
   * nao ha chave para isso.
   *
   * Sem um campo proprio, a tela mostraria "Recebendo" e o lojista concluiria
   * que esta tudo de pe. Quem descobriria a diferenca seria um cliente tentando
   * pagar com cartao no link — e o lojista nem saberia que havia o que
   * consertar, porque nada nesta tela estaria errado.
   */
  it('vinculada sem chave publica recebe por Pix e NAO por cartao', async () => {
    const { service } = servico(CONFIG_COM_OAUTH, {
      publicId: 'pub-1',
      status: 'ACTIVE',
      externalAccountRef: '516844801',
      environment: 'production',
      displayName: 'Loja',
      authorizedAt: new Date('2026-08-01T12:00:00Z'),
      credentialExpiresAt: new Date('2027-01-01T12:00:00Z'),
      revokedAt: null,
      lastErrorCode: null,
      publicKey: null,
    });

    const estado = await service.status({ tenantId: 't-1', branchId: 'b-1' });
    expect(estado.linked).toBe(true);
    expect(estado.cardReady).toBe(false);
  });

  it('vinculada COM chave publica cobra nas duas formas', async () => {
    const { service } = servico(CONFIG_COM_OAUTH, {
      publicId: 'pub-1',
      status: 'ACTIVE',
      externalAccountRef: '516844801',
      environment: 'production',
      displayName: 'Loja',
      authorizedAt: new Date('2026-08-01T12:00:00Z'),
      credentialExpiresAt: new Date('2027-01-01T12:00:00Z'),
      revokedAt: null,
      lastErrorCode: null,
      publicKey: 'APP_USR-chave-publica',
    });

    const estado = await service.status({ tenantId: 't-1', branchId: 'b-1' });
    expect(estado.cardReady).toBe(true);
  });

  it('conta REVOGADA nunca cobra cartao, mesmo com chave publica guardada', async () => {
    /*
     * A chave publica sobrevive a revogacao na linha — ela nao e apagada, e nao
     * deve ser: e um dado da conta, nao uma credencial. `cardReady` derivado so
     * dela diria que a filial cobra cartao enquanto o token dela ja nao vale.
     * Por isso ele exige `linked` PRIMEIRO.
     */
    const { service } = servico(CONFIG_COM_OAUTH, {
      publicId: 'pub-1',
      status: 'REVOKED',
      externalAccountRef: '516844801',
      environment: 'production',
      displayName: 'Loja',
      authorizedAt: new Date('2026-08-01T12:00:00Z'),
      credentialExpiresAt: null,
      revokedAt: new Date('2026-08-20T12:00:00Z'),
      lastErrorCode: 'OPERATOR:trocou de conta',
      publicKey: 'APP_USR-chave-publica',
    });

    const estado = await service.status({ tenantId: 't-1', branchId: 'b-1' });
    expect(estado.linked).toBe(false);
    expect(estado.cardReady).toBe(false);
  });

  it('avisa que o ambiente nao tem OAuth configurado, em vez de deixar o botao la', async () => {
    const { service } = servico(CONFIG_SEM_OAUTH, null);
    const retrato = await service.status({ tenantId: 't-1', branchId: 'b-1' });
    expect(retrato.configured).toBe(false);
  });

  describe('a rota de leitura', () => {
    function controller(status: MercadoPagoAccountStatus) {
      const oauth = {
        configured: jest.fn(() => true),
        status: jest.fn(async () => status),
        revoke: jest.fn(async () => undefined),
      };
      return {
        oauth,
        instancia: new MercadoPagoLinkController(
          oauth as never,
          STEP_UP_QUE_ACEITA as never,
        ),
      };
    }

    const RETRATO_VAZIO: MercadoPagoAccountStatus = {
      configured: true,
      linked: false,
      state: 'NEVER_LINKED',
      accountPublicId: null,
      accountRef: null,
      environment: null,
      displayName: null,
      authorizedAt: null,
      expiresAt: null,
      revokedAt: null,
      lastErrorCode: null,
      renewalDueInDays: null,
    };

    /*
     * SESSAO DE CONTA LE A TELA; SO NAO VINCULA.
     *
     * Recusar a LEITURA com 400 quebraria a tela de um super-admin que so
     * queria ver o estado. A recusa pertence a acao, nao ao retrato.
     */
    it('responde a sessao sem filial com um estado proprio, e nao com erro', async () => {
      const { instancia, oauth } = controller(RETRATO_VAZIO);
      const retrato = await instancia.status(USUARIO_SEM_FILIAL);

      expect(retrato.lastErrorCode).toBe('BRANCH_REQUIRED');
      expect(retrato.linked).toBe(false);
      // E, crucialmente, nao foi ao banco perguntar por uma filial que nao ha.
      expect(oauth.status).not.toHaveBeenCalled();
    });

    it('le o estado da filial em que o operador esta', async () => {
      const { instancia, oauth } = controller({
        ...RETRATO_VAZIO,
        linked: true,
        state: 'ACTIVE',
        accountRef: '1234567890',
      });

      const retrato = await instancia.status(USUARIO);

      expect(retrato.linked).toBe(true);
      expect(oauth.status).toHaveBeenCalledWith({
        tenantId: 't-1',
        branchId: 'b-1',
      });
    });
  });

  describe('desvincular', () => {
    function controller() {
      const oauth = {
        configured: jest.fn(() => true),
        status: jest.fn(async () => ({
          configured: true,
          linked: false,
          state: 'REVOKED' as const,
          accountPublicId: 'pub-1',
          accountRef: '1234567890',
          environment: 'production',
          displayName: null,
          authorizedAt: null,
          expiresAt: null,
          revokedAt: new Date().toISOString(),
          lastErrorCode: 'OPERATOR:conta errada',
          renewalDueInDays: null,
        })),
        revoke: jest.fn(async () => undefined),
      };
      return {
        oauth,
        instancia: new MercadoPagoLinkController(
          oauth as never,
          STEP_UP_QUE_ACEITA as never,
        ),
      };
    }

    /*
     * O SEGUNDO FATOR VEM ANTES DA ESCRITA.
     *
     * A ordem e a prova. Revogar e depois pedir MFA deixaria a filial sem
     * cobrar mesmo com o codigo recusado — a sessao sequestrada teria
     * conseguido o estrago sem passar pela pessoa.
     */
    it('exige o mesmo segundo fator de vincular, ANTES de tocar na linha', async () => {
      const { instancia, oauth } = controller();
      const ordem: string[] = [];
      STEP_UP_QUE_ACEITA.require.mockImplementation(async () => {
        ordem.push('step-up');
      });
      oauth.revoke.mockImplementation(async () => {
        ordem.push('revoke');
      });

      await instancia.unlink(USUARIO, { reason: 'conta errada' });

      expect(STEP_UP_QUE_ACEITA.require).toHaveBeenCalledWith(
        USUARIO,
        'payment.account.link',
      );
      expect(ordem).toEqual(['step-up', 'revoke']);
    });

    /*
     * O PREFIXO QUE SEPARA "ALGUEM DESLIGOU" DE "O PROVEDOR RECUSOU".
     *
     * `lastErrorCode` e uma coluna so para as duas coisas. Sem o prefixo, um
     * desligamento deliberado aparece para o proximo leitor como falha de
     * integracao, e alguem vai passar uma tarde investigando uma decisao.
     */
    it('marca o motivo como sendo do operador', async () => {
      const { instancia, oauth } = controller();
      await instancia.unlink(USUARIO, {
        reason: 'autorizei com a conta pessoal',
      });

      expect(oauth.revoke).toHaveBeenCalledWith({
        tenantId: 't-1',
        branchId: 'b-1',
        reason: 'OPERATOR:autorizei com a conta pessoal',
      });
    });

    it('aceita desvincular sem motivo, e ainda assim marca quem foi', async () => {
      const { instancia, oauth } = controller();
      await instancia.unlink(USUARIO, {});

      expect(oauth.revoke).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'OPERATOR:SEM_MOTIVO' }),
      );
    });

    /*
     * SEM FILIAL NAO DESVINCULA — aqui a recusa E o comportamento certo, ao
     * contrario da leitura: escolher uma filial por heuristica pararia a
     * cobranca da loja errada.
     */
    it('recusa desvincular a partir de uma sessao sem filial', async () => {
      const { instancia, oauth } = controller();

      await expect(
        instancia.unlink(USUARIO_SEM_FILIAL, {}),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(oauth.revoke).not.toHaveBeenCalled();
    });

    /** Quem desvinculou precisa VER que desvinculou, sem uma segunda chamada. */
    it('devolve o estado ja atualizado', async () => {
      const { instancia } = controller();
      const retrato = await instancia.unlink(USUARIO, {});
      expect(retrato.state).toBe('REVOKED');
      expect(retrato.linked).toBe(false);
    });
  });
});
