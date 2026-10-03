import {
  accountRequirementOf,
  blocksTurningRequirementOn,
  customerLoginAvailable,
  requireAccountNeedsLoginMessage,
} from './store-account-requirement';

/**
 * X8/c6 (onda R1): a exigencia de conta so vale com login nas duas pontas, e
 * a loja nunca cai para zero pedidos.
 */
describe('a trava do "exigir conta" (X8)', () => {
  it.each([
    // required, filial, plataforma -> effective, motivo
    [true, true, true, true, null],
    [true, false, true, false, 'LOGIN_DISABLED'],
    [true, true, false, false, 'LOGIN_UNAVAILABLE'],
    // Plataforma sem login vence: ligar o login da filial nao resolve.
    [true, false, false, false, 'LOGIN_UNAVAILABLE'],
    // O motivo existe mesmo desligada: o painel desabilita o interruptor.
    [false, false, true, false, 'LOGIN_DISABLED'],
    [false, true, true, false, null],
  ] as const)(
    'required=%s filial=%s plataforma=%s -> vale=%s, motivo=%s',
    (
      required,
      branchLoginEnabled,
      loginAvailable,
      effective,
      blockedReason,
    ) => {
      expect(
        accountRequirementOf({ required, branchLoginEnabled, loginAvailable }),
      ).toEqual({ required, effective, blockedReason });
    },
  );

  it('M1: o teto de cadastro fechado suspende a exigencia para o cliente NOVO; os motivos de login vencem', () => {
    expect(
      accountRequirementOf({
        required: true,
        branchLoginEnabled: true,
        loginAvailable: true,
        registrationOpen: false,
      }),
    ).toEqual({
      required: true,
      effective: false,
      blockedReason: 'REGISTRATION_CAPPED',
    });
    // Nao lido (ausente) conta como aberto: quem nao pergunta nao paga a leitura.
    expect(
      accountRequirementOf({
        required: true,
        branchLoginEnabled: true,
        loginAvailable: true,
      }).effective,
    ).toBe(true);
    expect(
      accountRequirementOf({
        required: true,
        branchLoginEnabled: true,
        loginAvailable: false,
        registrationOpen: false,
      }).blockedReason,
    ).toBe('LOGIN_UNAVAILABLE');
    // O teto passa sozinho na virada da hora: nao impede LIGAR a exigencia.
    expect(blocksTurningRequirementOn('REGISTRATION_CAPPED')).toBe(false);
    expect(blocksTurningRequirementOn('LOGIN_DISABLED')).toBe(true);
    expect(blocksTurningRequirementOn('LOGIN_UNAVAILABLE')).toBe(true);
    expect(blocksTurningRequirementOn(null)).toBe(false);
  });

  it('login da plataforma: so a senha (a loja nao tem mais a porta do SMS)', () => {
    expect(customerLoginAvailable({})).toBe(false);
    expect(
      customerLoginAvailable({ PUBLIC_CUSTOMER_PASSWORD_LOGIN: true }),
    ).toBe(true);
    // D-R3-1: o codigo legado sozinho nao abre conta nenhuma na loja, entao a
    // exigencia nao pode valer com ele — o pedido entra como visitante.
    expect(customerLoginAvailable({ PUBLIC_CUSTOMER_LOGIN: true })).toBe(false);
    expect(
      accountRequirementOf({
        required: true,
        branchLoginEnabled: true,
        loginAvailable: customerLoginAvailable({ PUBLIC_CUSTOMER_LOGIN: true }),
      }),
    ).toEqual({
      required: true,
      effective: false,
      blockedReason: 'LOGIN_UNAVAILABLE',
    });
    expect(
      customerLoginAvailable({
        PUBLIC_CUSTOMER_LOGIN: false,
        PUBLIC_CUSTOMER_PASSWORD_LOGIN: false,
      }),
    ).toBe(false);
  });

  it('as frases do 409 falam com o dono, sem jargao', () => {
    expect(requireAccountNeedsLoginMessage('LOGIN_DISABLED')).toMatch(
      /ligue primeiro o login/,
    );
    expect(requireAccountNeedsLoginMessage('LOGIN_UNAVAILABLE')).toMatch(
      /continuam entrando/,
    );
  });
});
