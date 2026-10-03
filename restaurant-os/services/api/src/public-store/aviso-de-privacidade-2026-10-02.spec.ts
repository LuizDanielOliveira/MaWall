import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { CustomerPasswordRegisterDto } from './customer/dto/store-customer-password.dto';
import { OtpVerifyDto } from './customer/dto/store-customer.dto';

/**
 * O AVISO DE PRIVACIDADE 2026-10-02 (onda R1, achado X12) — o servidor ja
 * aceita a versao nova SEM deploy: o formato e fechado (`AAAA-MM-DD` mais um
 * sufixo curto opcional) nas TRES portas que gravam o aceite (pedido,
 * cadastro por senha, codigo) e no CHECK do banco. A loja so troca a
 * constante. Este spec prova as quatro coisas, para a troca de versao nunca
 * virar 400 no meio do cadastro.
 */
const VERSAO = '2026-10-02';

describe('aviso de privacidade 2026-10-02: aceito nas tres portas e no banco', () => {
  it('o envio do pedido aceita a versao nova (aceite e "apresentado")', async () => {
    for (const campo of [
      'privacyNoticeVersion',
      'privacyNoticePresentedVersion',
    ] as const) {
      const dto = plainToInstance(CreatePublicOrderDto, { [campo]: VERSAO });
      const erros = await validate(dto, { skipMissingProperties: true });
      expect(erros.filter((erro) => erro.property === campo)).toEqual([]);
    }
  });

  it('o cadastro por senha aceita a versao nova', async () => {
    for (const notice of [
      { privacyNoticeVersion: VERSAO },
      { privacyNoticePresentedVersion: VERSAO },
    ]) {
      const dto = Object.assign(new CustomerPasswordRegisterDto(), {
        phone: '11999990000',
        password: 'pizza de domingo',
        ...notice,
      });
      expect(await validate(dto)).toEqual([]);
    }
  });

  it('a verificacao do codigo aceita a versao nova', async () => {
    const dto = plainToInstance(OtpVerifyDto, {
      challengeId: '11111111-1111-4111-8111-111111111111',
      code: '123456',
      privacyNoticeVersion: VERSAO,
    });
    expect(await validate(dto)).toEqual([]);
  });

  it('o CHECK do banco aceita o formato (o mesmo regex nas duas tabelas)', () => {
    const migrations = join(__dirname, '..', '..', 'prisma', 'migrations');
    const checks = readdirSync(migrations)
      .map((dir) => {
        try {
          return readFileSync(join(migrations, dir, 'migration.sql'), 'utf8');
        } catch {
          return '';
        }
      })
      .join('\n')
      .match(/"privacyNoticePresentedVersion" ~ '([^']+)'/g);
    expect(checks?.length).toBeGreaterThanOrEqual(2);
    for (const check of checks ?? []) {
      const pattern = /~ '([^']+)'/.exec(check)?.[1] ?? '';
      expect(new RegExp(pattern).test(VERSAO)).toBe(true);
    }
  });
});
