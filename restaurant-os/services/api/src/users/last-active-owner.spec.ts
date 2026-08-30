import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import {
  OWNER_ROLE_KEYS,
  assertNotLastActiveOwnerWithin,
  lockLastActiveOwnerInvariantWithin,
} from './last-active-owner';

/**
 * A INVARIANTE DO ULTIMO DONO, PROVADA NO LUGAR ONDE ELA PASSOU A MORAR.
 *
 * ELA GANHOU UM SEGUNDO CHAMADOR em 30/08/2026 — a anonimizacao de um
 * funcionario a pedido do titular — e mudou de arquivo por causa disso. Este
 * spec existe para que a mudanca de endereco nao seja um ato de fe:
 *
 *  1. A CONSULTA continua sendo a mesma pergunta ("sobra dono ATIVO depois
 *     desta escrita?"), com a conta no escopo e o proprio alvo excluido.
 *  2. A TRAVA continua sendo por CONTA, e contas diferentes nao se serializam
 *     entre si.
 *  3. EXISTE UMA SO IMPLEMENTACAO. Este e o ponto que nenhum teste de
 *     comportamento pega: se a consulta tivesse sido COPIADA para o servico
 *     novo em vez de compartilhada, os dois caminhos passariam nos testes
 *     de hoje e divergiriam no dia em que `OWNER_ROLE_KEYS` mudasse — em
 *     silencio, e so no caminho irreversivel.
 *
 * O caminho de banco de verdade (`users-last-owner.integration.spec.ts`)
 * continua sendo a prova sobre Postgres; este e o irmao dirigido que roda sem
 * banco e cobre a forma da consulta e a unicidade da implementacao.
 */

type Chamada = { op: string; args: unknown };

function txFalso(owners: number) {
  const chamadas: Chamada[] = [];
  const tx = {
    user: {
      count: (args: unknown) => {
        chamadas.push({ op: 'user.count', args });
        return Promise.resolve(owners);
      },
    },
    $queryRaw: (...args: unknown[]) => {
      chamadas.push({ op: '$queryRaw', args });
      return Promise.resolve([{ locked: true }]);
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, chamadas };
}

describe('a pergunta que a invariante faz', () => {
  it('recusa quando nao sobra nenhum dono ativo alem do alvo', async () => {
    const { tx, chamadas } = txFalso(0);

    await expect(
      assertNotLastActiveOwnerWithin(tx, 'tenant-1', 'usuario-alvo'),
    ).rejects.toBeInstanceOf(BadRequestException);

    const where = (chamadas[0].args as { where: Record<string, unknown> })
      .where;
    // A conta no escopo: a pergunta e sobre ESTE restaurante, e nunca sobre a
    // base inteira.
    expect(where.tenantId).toBe('tenant-1');
    // ATIVO, e nao "existe": um dono desativado nao destranca nada.
    expect(where.status).toBe(UserStatus.ACTIVE);
    // O proprio alvo sai da contagem — a pergunta e "sobra dono DEPOIS desta
    // escrita?", nao "ha donos?".
    expect(where.id).toEqual({ not: 'usuario-alvo' });
    expect(JSON.stringify(where)).toContain(OWNER_ROLE_KEYS[0]);
    expect(JSON.stringify(where)).toContain(OWNER_ROLE_KEYS[1]);
  });

  it('deixa passar quando outro dono ativo permanece', async () => {
    const { tx } = txFalso(1);

    await expect(
      assertNotLastActiveOwnerWithin(tx, 'tenant-1', 'usuario-alvo'),
    ).resolves.toBeUndefined();
  });

  it('a mensagem nomeia o que esta sendo protegido', async () => {
    const { tx } = txFalso(0);

    await expect(
      assertNotLastActiveOwnerWithin(tx, 'tenant-1', 'usuario-alvo'),
    ).rejects.toThrow('último administrador ativo');
  });
});

describe('a trava que serializa quem mexe em quem e dono', () => {
  it('e por CONTA: contas diferentes nao se bloqueiam entre si', async () => {
    const a = txFalso(1);
    const b = txFalso(1);

    await lockLastActiveOwnerInvariantWithin(a.tx, 'tenant-1');
    await lockLastActiveOwnerInvariantWithin(b.tx, 'tenant-2');

    const chave = (chamadas: Chamada[]) =>
      JSON.stringify((chamadas[0].args as unknown[])[0]);
    expect(chave(a.chamadas)).toContain('tenant-1');
    expect(chave(b.chamadas)).toContain('tenant-2');
    expect(chave(a.chamadas)).not.toEqual(chave(b.chamadas));
    // Advisory lock DE TRANSACAO: solta no commit ou no rollback, sem depender
    // de ninguem lembrar de um `finally`.
    expect(chave(a.chamadas)).toContain('pg_advisory_xact_lock');
  });
});

describe('uma invariante, uma implementacao', () => {
  it('`users.service.ts` nao guarda uma segunda copia da consulta', () => {
    const fonte = readFileSync(join(__dirname, 'users.service.ts'), 'utf8');

    /*
     * O DEFEITO QUE ESTE BLOCO IMPEDE nao tem sintoma: uma copia da consulta
     * passa em todos os testes de comportamento no dia em que e escrita. Ela so
     * aparece meses depois, quando alguem acrescenta um terceiro cargo de dono
     * e uma das duas copias continua protegendo dois — justamente no caminho
     * que nao tem volta.
     */
    expect(fonte).toContain("from './last-active-owner'");
    expect(fonte).not.toContain('pg_advisory_xact_lock');
    expect(fonte).not.toMatch(/roles:\s*\{\s*some:\s*\{\s*role:\s*\{\s*key:/u);
    expect(fonte).not.toContain('último administrador ativo');
  });

  it('o servico de direitos do titular usa a MESMA peca', () => {
    const fonte = readFileSync(
      join(__dirname, 'user-data-subject.service.ts'),
      'utf8',
    );

    expect(fonte).toContain("from './last-active-owner'");
    expect(fonte).toContain('assertNotLastActiveOwnerWithin');
    expect(fonte).toContain('lockLastActiveOwnerInvariantWithin');
    expect(fonte).not.toContain('pg_advisory_xact_lock');
  });
});
