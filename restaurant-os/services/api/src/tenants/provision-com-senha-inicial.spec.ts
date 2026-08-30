import { BadRequestException } from '@nestjs/common';
import { TenantsService } from './tenants.service';

/**
 * A CONTA QUE NASCE COM A SENHA JA DEFINIDA.
 *
 * O PEDIDO, nas palavras do dono (29/08/2026): "eu crio uma conta, não crio com
 * senha, e nem posso trocar na hora". O contrato de provisionamento aceitava
 * nome, nome do dono, e-mail e filial — nada mais. A conta nascia com uma senha
 * SENTINELA aleatoria e desconhecida por todos, e a unica saida era o convite.
 *
 * O que estas provas fixam nao e o campo novo: e o que ele NAO pode afrouxar.
 * O dono de restaurante e conta privilegiada, e uma senha entregue por terceiro
 * nao pode passar por uma politica mais frouxa do que a que o convite ja cobra
 * do proprio titular — seria o caminho conveniente virando o caminho fraco.
 */
describe('senha inicial no provisionamento assistido', () => {
  /**
   * O teste para ANTES do banco de proposito: a decisao de credencial acontece
   * inteira em `provisionWithinSystemScope`, antes da primeira escrita. Um
   * `prisma` que so sabe dizer "nao existe tenant com este slug" e suficiente
   * para exercitar essa decisao, e evita transformar uma prova de politica de
   * senha numa prova de Postgres.
   */
  function service(overrides: Record<string, unknown> = {}) {
    const prisma = {
      tenant: { findUnique: jest.fn().mockResolvedValue(null) },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      provisionAttempt: { findUnique: jest.fn().mockResolvedValue(null) },
      role: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(() => {
        throw new Error('a prova nao deveria chegar ao banco');
      }),
      ...overrides,
    };
    return new TenantsService(
      prisma as never,
      { create: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        runWithSystemScope: (_scope: unknown, run: () => unknown) => run(),
      } as never,
      null,
    );
  }

  const base = {
    name: 'Restaurante do Cliente',
    ownerName: 'Dono do Restaurante',
    ownerEmail: 'dono@restaurante.com.br',
  };

  it('RECUSA senha fraca para o dono, com os requisitos nomeados', async () => {
    await expect(
      service().provision(
        { ...base, ownerPassword: 'senha123' },
        'dono@mawall.com.br',
      ),
    ).rejects.toThrow(BadRequestException);

    // O CODIGO importa tanto quanto a recusa: a tela de provisionamento liga a
    // lista de requisitos por ele, e nao pelo texto da mensagem.
    const rejection: unknown = await service()
      .provision({ ...base, ownerPassword: 'senha123' }, 'dono@mawall.com.br')
      .then(
        () => null,
        (error: unknown) => error,
      );
    const body =
      rejection instanceof BadRequestException ? rejection.getResponse() : null;
    const payload =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>)
        : {};
    expect(payload.code).toBe('PRIVILEGED_PASSWORD_WEAK');
    expect(Array.isArray(payload.requirements)).toBe(true);
  });

  it('RECUSA senha derivada do proprio e-mail do dono', async () => {
    // A politica recebe e-mail, nome do dono e nome da conta como `userInputs`
    // do estimador. Sem isso, "dono@restaurante" pareceria forte por entropia e
    // seria a primeira coisa que qualquer pessoa apressada digitaria.
    await expect(
      service().provision(
        { ...base, ownerPassword: 'dono@restaurante.com.br' },
        'dono@mawall.com.br',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a politica so entra em cena quando ha senha: sem ela, o fluxo de convite segue', async () => {
    // Sem `ownerPassword` a decisao de credencial passa direto e a execucao
    // segue para o resto do provisionamento — onde o dublê de banco falha por
    // falta de metodo, e NAO por politica de senha. O que se prova aqui e a
    // ausencia de uma recusa nova no caminho de sempre.
    await expect(
      service().provision(base, 'dono@mawall.com.br'),
    ).rejects.not.toBeInstanceOf(BadRequestException);
  });
});
