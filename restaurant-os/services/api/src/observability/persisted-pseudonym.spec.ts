import { persistedIpPseudonym } from './persisted-pseudonym';
import { pseudonymousOperationalRef } from './safe-log';

/**
 * O PSEUDONIMO QUE VAI PARA O BANCO.
 *
 * Tres colunas guardavam endereco IP em texto claro — `AccountActionToken`,
 * `MfaLoginChallenge` e `SignupAttempt` — enquanto `PublicOrderTicket` ja
 * guardava hash com sal, na mesma base, com um comentario explicando por que.
 *
 * Estas provas cobrem a decisao mais facil de errar aqui: o que fazer quando
 * nao ha chave estavel. Reusar o pseudonimo de LOG parece a escolha economica e
 * e a errada, e o erro nao se parece com erro.
 */

const CHAVE = 'x'.repeat(32);

describe('pseudonimo persistido de endereco', () => {
  it('e estavel para o mesmo endereco e a mesma chave', () => {
    const a = persistedIpPseudonym('203.0.113.9', 'auth.mfa-challenge', CHAVE);
    const b = persistedIpPseudonym('203.0.113.9', 'auth.mfa-challenge', CHAVE);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{24}$/);
  });

  it('nunca devolve o endereco, nem parte dele', () => {
    const ref = persistedIpPseudonym('203.0.113.9', 'signup', CHAVE) ?? '';
    expect(ref).not.toContain('203');
    expect(ref).not.toContain('113');
  });

  /*
   * O DOMINIO SEPARA UNIVERSOS.
   *
   * Sem ele, uma tabela vazada permitiria cruzar `AccountActionToken` com
   * `SignupAttempt` e reconstituir o percurso de uma pessoa entre superficies
   * que nunca deveriam se falar — recuperacao de senha de uma conta existente e
   * criacao de uma conta nova.
   */
  it('separa universos por dominio', () => {
    const auth = persistedIpPseudonym(
      '203.0.113.9',
      'auth.account-action',
      CHAVE,
    );
    const signup = persistedIpPseudonym(
      '203.0.113.9',
      'onboarding.signup',
      CHAVE,
    );
    expect(auth).not.toBe(signup);
  });

  /*
   * A PROVA CENTRAL: fail-closed.
   *
   * Sem chave estavel, um pseudonimo gravado deixaria de casar com o proximo do
   * MESMO endereco — duas linhas do mesmo visitante, escritas antes e depois de
   * um deploy, viram duas pessoas diferentes. E isso NAO se parece com defeito:
   * a coluna tem valor, o formato esta certo, nada fica vermelho, e quem
   * investigar um abuso conclui que sao remetentes distintos.
   *
   * `null` diz honestamente "nao registrado".
   */
  it('devolve null quando nao ha chave estavel, em vez de um valor instavel', () => {
    expect(persistedIpPseudonym('203.0.113.9', 'signup', undefined)).toBeNull();
    expect(persistedIpPseudonym('203.0.113.9', 'signup', '')).toBeNull();
    // Chave curta e material de chave insuficiente, nao "quase suficiente".
    expect(persistedIpPseudonym('203.0.113.9', 'signup', 'curta')).toBeNull();
  });

  it('nao e o pseudonimo de log — e a diferenca e proposital', () => {
    /*
     * `pseudonymousOperationalRef` cai para uma chave aleatoria de PROCESSO
     * quando nao ha chave configurada, e para log isso e correto: a janela de
     * leitura e de minutos e o processo e o mesmo. Uma coluna vive anos.
     *
     * Esta prova existe para que ninguem "simplifique" um no outro: com a
     * mesma chave e o mesmo valor, os dois precisam continuar produzindo
     * referencias diferentes, senao um pseudonimo de log vazaria para o banco
     * carregando o comportamento efemero junto.
     */
    const log = pseudonymousOperationalRef('203.0.113.9', CHAVE);
    const banco = persistedIpPseudonym('203.0.113.9', 'signup', CHAVE);
    expect(banco).not.toBe(log);
  });

  it('trata ausencia de endereco como ausencia, e nao como valor', () => {
    expect(persistedIpPseudonym(null, 'signup', CHAVE)).toBeNull();
    expect(persistedIpPseudonym(undefined, 'signup', CHAVE)).toBeNull();
    expect(persistedIpPseudonym('   ', 'signup', CHAVE)).toBeNull();
  });

  it('normaliza caixa e espaco, para o mesmo endereco nao virar duas pessoas', () => {
    // IPv6 chega em caixas diferentes conforme a origem (proxy, runtime, log).
    const a = persistedIpPseudonym('2001:DB8::1', 'signup', CHAVE);
    const b = persistedIpPseudonym('  2001:db8::1  ', 'signup', CHAVE);
    expect(a).toBe(b);
  });
});
