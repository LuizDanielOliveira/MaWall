import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { MfaService } from '../mfa.service';
import { StepUpGuard } from './step-up.guard';

describe('StepUpGuard', () => {
  function context(user: Record<string, unknown>, authUser: unknown) {
    return {
      switchToHttp: () => ({
        getRequest: () => ({ user, authUser }),
      }),
    } as ExecutionContext;
  }

  function montar(temSegundoFator: boolean) {
    const isEnabled = jest.fn().mockResolvedValue(temSegundoFator);
    const guard = new StepUpGuard(
      { get: jest.fn((_key: string, fallback: number) => fallback) } as never,
      { isEnabled } as unknown as MfaService,
    );
    return { guard, isEnabled };
  }

  const agora = () => Math.floor(Date.now() / 1000);

  it('accepts a recent MFA proof without touching the database', async () => {
    const { guard, isEnabled } = montar(true);

    await expect(
      guard.canActivate(
        context(
          { sub: 'user-1', amr: ['pwd', 'mfa'], mfaVerifiedAt: agora() },
          { id: 'user-1' },
        ),
      ),
    ).resolves.toBe(true);

    // O caminho feliz continua sendo puro JWT: uma consulta por acao sensivel
    // seria custo permanente para responder a uma pergunta que so importa
    // quando a acao JA foi recusada.
    expect(isEnabled).not.toHaveBeenCalled();
  });

  it('rejects even a recent proof carried by an impersonated session', async () => {
    const { guard, isEnabled } = montar(true);

    await expect(
      guard.canActivate(
        context(
          {
            sub: 'target-1',
            act: { sub: 'support-1' },
            amr: ['pwd', 'mfa'],
            mfaVerifiedAt: agora(),
          },
          { id: 'target-1' },
        ),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN',
      }),
    });
    expect(isEnabled).not.toHaveBeenCalled();
  });

  it('rejects missing and expired proofs with a machine-readable response', async () => {
    const { guard } = montar(true);

    await expect(
      guard.canActivate(context({ sub: 'user-1', amr: ['pwd'] }, {})),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      guard.canActivate(
        context(
          { sub: 'user-1', amr: ['pwd', 'mfa'], mfaVerifiedAt: agora() - 301 },
          {},
        ),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  /*
   * A DISTINÇÃO QUE TIRA O DONO DO BECO.
   *
   * Sem segundo fator cadastrado, `amr` nunca conterá `mfa` — nenhuma repetição
   * da ação vai passar. A mensagem antiga mandava "confirmar o segundo fator",
   * o que descrevia um botão que não existia para aquela pessoa; o dono da
   * conta ficava trancado do lado de fora do próprio painel de usuários.
   */
  /** Lê o código da recusa sem passar por `any` — o orçamento de lint cobra. */
  async function codigoDaRecusa(promessa: Promise<unknown>): Promise<string> {
    try {
      await promessa;
    } catch (erro) {
      if (!(erro instanceof ForbiddenException)) throw erro;
      const corpo = erro.getResponse();
      // O `in` ja estreita o tipo aqui; um cast a mais e ruido que o lint cobra.
      if (typeof corpo === 'object' && corpo !== null && 'code' in corpo) {
        return String(corpo.code);
      }
      return '(sem code)';
    }
    return '(nao recusou)';
  }

  it('tells whoever never enrolled to enroll, instead of to confirm', async () => {
    const { guard, isEnabled } = montar(false);

    await expect(
      codigoDaRecusa(
        guard.canActivate(context({ sub: 'user-1', amr: ['pwd'] }, {})),
      ),
    ).resolves.toBe('MFA_ENROLLMENT_REQUIRED');
    expect(isEnabled).toHaveBeenCalledWith('user-1');
  });

  it('keeps asking for confirmation from whoever already enrolled', async () => {
    const { guard } = montar(true);

    await expect(
      codigoDaRecusa(
        guard.canActivate(context({ sub: 'user-1', amr: ['pwd'] }, {})),
      ),
    ).resolves.toBe('MFA_STEP_UP_REQUIRED');
  });

  it('refuses an unauthenticated request before reading anything', async () => {
    const { guard, isEnabled } = montar(false);

    await expect(guard.canActivate(context({}, undefined))).rejects.toThrow(
      UnauthorizedException,
    );
    expect(isEnabled).not.toHaveBeenCalled();
  });
});
