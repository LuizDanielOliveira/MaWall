import { apelidoDoUsuario } from './mercadopago-oauth.service';

/**
 * O NOME DA CONTA QUE O PAINEL MOSTRA (varredura de 03/09/2026).
 *
 * A tela renderizava `displayName` e o servidor o expunha, mas nenhum caminho
 * o gravava: o campo era sempre nulo e a linha nunca aparecia. `completeLink`
 * passa a perguntar `GET /users/me` ao provedor com o token recem-trocado;
 * este spec prende o parser do corpo — a unica parte com regra propria.
 */
describe('apelidoDoUsuario: o nome da conta a partir de /users/me', () => {
  it('prefere o apelido, que e o que aparece no app do Mercado Pago', () => {
    expect(
      apelidoDoUsuario({
        nickname: 'CANTINA DA MARIA',
        first_name: 'Maria',
        last_name: 'Silva',
      }),
    ).toBe('CANTINA DA MARIA');
  });

  it('cai no nome e sobrenome quando nao ha apelido', () => {
    expect(apelidoDoUsuario({ first_name: 'Maria', last_name: 'Silva' })).toBe(
      'Maria Silva',
    );
    expect(apelidoDoUsuario({ nickname: '  ', first_name: 'Maria' })).toBe(
      'Maria',
    );
  });

  it('corpo do provedor fora do contrato vira nulo, nunca um objeto na tela', () => {
    expect(apelidoDoUsuario(null)).toBeNull();
    expect(apelidoDoUsuario('texto')).toBeNull();
    expect(apelidoDoUsuario({ nickname: 42, first_name: { x: 1 } })).toBeNull();
    expect(apelidoDoUsuario({})).toBeNull();
  });

  it('corta em 80 caracteres para caber na coluna do painel', () => {
    expect(apelidoDoUsuario({ nickname: 'a'.repeat(200) })).toHaveLength(80);
  });
});
