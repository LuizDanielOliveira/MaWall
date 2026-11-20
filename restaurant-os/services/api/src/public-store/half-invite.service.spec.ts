import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import {
  HALF_INVITE_TTL_MS,
  HalfInviteService,
  halfInviteKey,
  isHalfInviteCode,
  type HalfInviteRedisClient,
} from './half-invite.service';

const STORE = { tenantId: 'tenant-a', branchId: 'branch-a' };
const PRODUCT = '0f9d4b8e-6a51-4d6e-9f0e-2b1f8f1c7a01';
const FIRST = '1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';
const SECOND = '2b3c4d5e-6f70-4b9c-8d1e-2f3a4b5c6d7e';
const OTHER = '3c4d5e6f-7081-4cad-9e2f-3a4b5c6d7e8f';

/**
 * Redis falso com a semantica que o convite usa: SET com PX/NX/XX/KEEPTTL e
 * GET, com o prazo no MESMO relogio do servico. Guarda a ordem dos comandos
 * para o teste conferir que a resposta nunca manda PX de novo.
 */
class FakeRedis implements HalfInviteRedisClient {
  readonly entries = new Map<string, { value: string; expiresAtMs: number }>();
  readonly commands: (string | number)[][] = [];

  constructor(private readonly clock: () => number) {}

  call(command: string, ...args: (string | number)[]): Promise<unknown> {
    return Promise.resolve(this.exec(command, args));
  }

  private exec(command: string, args: (string | number)[]) {
    this.commands.push([command, ...args]);
    const key = String(args[0]);
    const live = this.live(key);
    if (command === 'GET') return live?.value ?? null;
    if (command !== 'SET') throw new Error(`comando inesperado ${command}`);
    const flags = args.slice(2).map(String);
    if (flags.includes('NX') && live) return null;
    if (flags.includes('XX') && !live) return null;
    const pxIndex = flags.indexOf('PX');
    const expiresAtMs =
      pxIndex >= 0
        ? this.clock() + Number(flags[pxIndex + 1])
        : flags.includes('KEEPTTL') && live
          ? live.expiresAtMs
          : Number.POSITIVE_INFINITY;
    this.entries.set(key, { value: String(args[1]), expiresAtMs });
    return 'OK';
  }

  private live(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= this.clock()) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }
}

function makeClock(startMs = Date.parse('2026-11-19T20:00:00.000Z')) {
  let nowMs = startMs;
  return {
    now: () => nowMs,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe('HalfInviteService (meio a meio a dois)', () => {
  describe('com Redis', () => {
    function setup() {
      const clock = makeClock();
      const redis = new FakeRedis(clock.now);
      const service = new HalfInviteService(undefined, {
        redis,
        now: clock.now,
      });
      return { clock, redis, service };
    }

    it('cria, le, responde e le de novo', async () => {
      const { clock, service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });

      expect(isHalfInviteCode(created.code)).toBe(true);
      expect(created).toEqual({
        code: created.code,
        productId: PRODUCT,
        firstOptionId: FIRST,
        secondOptionId: null,
        expiresAt: new Date(clock.now() + HALF_INVITE_TTL_MS).toISOString(),
      });

      await expect(service.get(STORE, created.code)).resolves.toEqual(created);

      const answered = await service.answer(STORE, created.code, {
        secondOptionId: SECOND,
      });
      expect(answered).toEqual({ ...created, secondOptionId: SECOND });
      await expect(service.get(STORE, created.code)).resolves.toEqual(answered);
    });

    it('grava a chave com tenant, filial e codigo, PX 30 min e NX na criacao', async () => {
      const { redis, service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      const key = `half-invite:tenant-a:branch-a:${created.code}`;
      expect(halfInviteKey(STORE, created.code)).toBe(key);
      const set = redis.commands.find((command) => command[0] === 'SET');
      expect(set?.[1]).toBe(key);
      expect(set?.slice(3)).toEqual(['PX', HALF_INVITE_TTL_MS, 'NX']);
      expect(JSON.parse(String(set?.[2]))).toEqual({
        productId: PRODUCT,
        firstOptionId: FIRST,
        secondOptionId: null,
        expiresAtMs: Date.parse(created.expiresAt),
      });
    });

    it('a resposta nao estica o prazo (XX + KEEPTTL, nunca PX de novo)', async () => {
      const { clock, redis, service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      const key = halfInviteKey(STORE, created.code);
      const ttlAtCreation = redis.entries.get(key)!.expiresAtMs;

      clock.advance(20 * 60_000);
      const answered = await service.answer(STORE, created.code, {
        secondOptionId: SECOND,
      });
      // A ultima escolha vence, e o prazo continua o da criacao.
      clock.advance(60_000);
      const overwritten = await service.answer(STORE, created.code, {
        secondOptionId: OTHER,
      });

      expect(answered.expiresAt).toBe(created.expiresAt);
      expect(overwritten.expiresAt).toBe(created.expiresAt);
      expect(overwritten.secondOptionId).toBe(OTHER);
      expect(redis.entries.get(key)!.expiresAtMs).toBe(ttlAtCreation);
      const answers = redis.commands.filter(
        (command) => command[0] === 'SET' && command.includes('XX'),
      );
      expect(answers).toHaveLength(2);
      for (const command of answers) {
        expect(command.slice(3)).toEqual(['XX', 'KEEPTTL']);
        expect(command).not.toContain('PX');
      }

      // Passados os 30 minutos da CRIACAO (nao da resposta), acabou.
      clock.advance(9 * 60_000);
      await expect(service.get(STORE, created.code)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('vencido e 404 na leitura e na resposta, sem recriar o convite', async () => {
      const { clock, redis, service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      clock.advance(HALF_INVITE_TTL_MS);

      await expect(service.get(STORE, created.code)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.answer(STORE, created.code, { secondOptionId: SECOND }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(redis.entries.has(halfInviteKey(STORE, created.code))).toBe(false);
    });

    it('a chave sumida entre a leitura e a escrita vira 404 (XX), nunca recriacao', async () => {
      const { redis, service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      const key = halfInviteKey(STORE, created.code);
      const original = redis.call.bind(redis);
      jest.spyOn(redis, 'call').mockImplementation(async (command, ...args) => {
        const reply = await original(command, ...args);
        if (command === 'GET') redis.entries.delete(key);
        return reply;
      });

      await expect(
        service.answer(STORE, created.code, { secondOptionId: SECOND }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(redis.entries.has(key)).toBe(false);
    });

    it('codigo malformado e 404 sem tocar o armazenamento', async () => {
      const { redis, service } = setup();
      for (const code of [
        '',
        'ABC',
        'ABCDEFGH1',
        'ABCDEFG0',
        'ABCDEFGO',
        'ABCDEFGI',
        'ABCD EFG',
        'ABCD:EFG',
        '../../../',
      ]) {
        await expect(service.get(STORE, code)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        await expect(
          service.answer(STORE, code, { secondOptionId: SECOND }),
        ).rejects.toBeInstanceOf(NotFoundException);
      }
      expect(redis.commands).toEqual([]);
    });

    it('o 404 e o mesmo para inexistente, vencido e malformado', async () => {
      const { clock, service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      clock.advance(HALF_INVITE_TTL_MS + 1);
      const bodies = await Promise.all(
        [created.code, 'ZZZZZZZZ', 'nao-e-codigo'].map((code) =>
          service.get(STORE, code).then(
            () => null,
            (error: NotFoundException) => error.getResponse(),
          ),
        ),
      );
      expect(bodies[0]).not.toBeNull();
      expect(bodies[1]).toEqual(bodies[0]);
      expect(bodies[2]).toEqual(bodies[0]);
    });

    it('isola por tenant e por filial: o mesmo codigo noutra loja nao existe', async () => {
      const { service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      for (const other of [
        { tenantId: 'tenant-b', branchId: 'branch-a' },
        { tenantId: 'tenant-a', branchId: 'branch-b' },
      ]) {
        await expect(service.get(other, created.code)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        await expect(
          service.answer(other, created.code, { secondOptionId: SECOND }),
        ).rejects.toBeInstanceOf(NotFoundException);
      }
      await expect(service.get(STORE, created.code)).resolves.toMatchObject({
        secondOptionId: null,
      });
    });

    it('aceita o codigo digitado em minuscula', async () => {
      const { service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      await expect(
        service.get(STORE, created.code.toLowerCase()),
      ).resolves.toEqual(created);
    });

    it('na colisao tenta outro codigo, ate 3 vezes, e depois recusa com 503', async () => {
      const { redis, service } = setup();
      // Toda criacao bate em chave ocupada.
      const call = jest
        .spyOn(redis, 'call')
        .mockImplementation(() => Promise.resolve(null));
      await expect(
        service.create(STORE, { productId: PRODUCT, firstOptionId: FIRST }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(call).toHaveBeenCalledTimes(3);
    });

    it('Redis configurado e falhando: 503 na escrita e na leitura, nunca memoria', async () => {
      const clock = makeClock();
      const broken: HalfInviteRedisClient = {
        call: jest.fn(() => Promise.reject(new Error('ECONNREFUSED'))),
      };
      const service = new HalfInviteService(undefined, {
        redis: broken,
        now: clock.now,
      });

      await expect(
        service.create(STORE, { productId: PRODUCT, firstOptionId: FIRST }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(service.get(STORE, 'ABCDEFGH')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      await expect(
        service.answer(STORE, 'ABCDEFGH', { secondOptionId: SECOND }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('sem Redis (memoria, dev e teste)', () => {
    function setup() {
      const clock = makeClock();
      const service = new HalfInviteService(undefined, {
        redis: null,
        now: clock.now,
      });
      return { clock, service };
    }

    it('sem ConfigService o servico cai na memoria', async () => {
      const service = new HalfInviteService();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      await expect(service.get(STORE, created.code)).resolves.toEqual(created);
      await service.onModuleDestroy();
    });

    it('cria, le, responde, nao estica o prazo e vence', async () => {
      const { clock, service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      clock.advance(29 * 60_000);
      const answered = await service.answer(STORE, created.code, {
        secondOptionId: SECOND,
      });
      expect(answered.expiresAt).toBe(created.expiresAt);
      await expect(service.get(STORE, created.code)).resolves.toEqual(answered);

      clock.advance(60_000);
      await expect(service.get(STORE, created.code)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.answer(STORE, created.code, { secondOptionId: OTHER }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('isola por tenant e filial tambem na memoria', async () => {
      const { service } = setup();
      const created = await service.create(STORE, {
        productId: PRODUCT,
        firstOptionId: FIRST,
      });
      await expect(
        service.get(
          { tenantId: 'tenant-b', branchId: 'branch-a' },
          created.code,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.get(
          { tenantId: 'tenant-a', branchId: 'branch-b' },
          created.code,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
