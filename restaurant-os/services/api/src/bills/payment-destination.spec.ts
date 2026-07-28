import { resolvePaymentDestination } from './payment-destination';

/**
 * Esta é a regra que decidia se o operador conseguia ou não receber o cliente.
 *
 * Antes ela tinha só dois resultados — cobrar ou recusar — e recusar era um
 * beco: "abra o caixa ou desative a exigência nas Configurações", com o cliente
 * esperando. O terceiro resultado (carteira) é a razão desta função existir, e
 * os testes abaixo garantem que ele não vira uma porta lateral para fugir da
 * conferência de caixa quando ela é possível.
 */
describe('resolvePaymentDestination', () => {
  it('com caixa aberto, o pagamento pertence ao caixa', () => {
    expect(
      resolvePaymentDestination({
        hasOpenRegister: true,
        requireOpenRegister: true,
      }),
    ).toEqual({ kind: 'REGISTER' });
  });

  it('com caixa aberto, a carteira NAO pode ser usada como desvio', () => {
    // Deixar alguém mandar para a carteira com o caixa aberto abriria um buraco
    // na conferência de gaveta que ninguém pediu.
    expect(
      resolvePaymentDestination({
        hasOpenRegister: true,
        requireOpenRegister: true,
        walletReason: 'prefiro nao passar pelo caixa',
      }),
    ).toEqual({ kind: 'REGISTER' });
  });

  it('sem caixa e com exigencia, sem motivo: bloqueia (a tela vira pergunta)', () => {
    expect(
      resolvePaymentDestination({
        hasOpenRegister: false,
        requireOpenRegister: true,
      }),
    ).toEqual({ kind: 'BLOCKED' });
  });

  it('sem caixa e com exigencia, COM motivo: aceita na carteira', () => {
    expect(
      resolvePaymentDestination({
        hasOpenRegister: false,
        requireOpenRegister: true,
        walletReason: '  Entrega apos o fechamento  ',
      }),
    ).toEqual({ kind: 'WALLET', reason: 'Entrega apos o fechamento' });
  });

  it('motivo em branco nao conta como motivo', () => {
    expect(
      resolvePaymentDestination({
        hasOpenRegister: false,
        requireOpenRegister: true,
        walletReason: '   ',
      }),
    ).toEqual({ kind: 'BLOCKED' });
  });

  it('sem caixa e SEM exigencia, o comportamento historico continua', () => {
    // O pagamento entra sem vínculo e aparece em "pagamentos sem caixa", de
    // onde ainda pode ser vinculado, conferido, mandado para a carteira ou
    // ignorado. Mudar isto quebraria operações que já contam com ele.
    expect(
      resolvePaymentDestination({
        hasOpenRegister: false,
        requireOpenRegister: false,
      }),
    ).toEqual({ kind: 'REGISTER' });
  });

  it('sem caixa e sem exigencia, um motivo declarado ainda manda para a carteira', () => {
    expect(
      resolvePaymentDestination({
        hasOpenRegister: false,
        requireOpenRegister: false,
        walletReason: 'Evento fora de hora',
      }),
    ).toEqual({ kind: 'WALLET', reason: 'Evento fora de hora' });
  });
});
