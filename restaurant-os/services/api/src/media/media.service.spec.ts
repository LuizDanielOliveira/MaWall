import {
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { DisabledStorageAdapter } from './disabled-storage.adapter';
import {
  MEDIA_ERROR,
  pendingMediaKey,
  type StorageAdapter,
} from './media-storage';
import {
  createMediaStorageAdapter,
  resolveMediaStorage,
} from './media-storage.factory';
import { MediaService } from './media.service';
import { Prisma } from '@prisma/client';

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-aaa',
  branchId: 'branch-1',
  email: 'dono@exemplo.com',
} as JwtPayload;

const SILENT_LOGGER = { log: () => undefined, warn: () => undefined };

/** Prisma falso: registra o que foi gravado e devolve a linha. */
function fakePrisma(logoBytes = 1000) {
  const created: Record<string, unknown>[] = [];
  // Explicit upload intents precede confirmation. Transaction/locking behavior
  // is covered by the PostgreSQL suite, not this single-process fixture.
  const intents: Record<string, unknown>[] = [
    {
      kind: 'STORE_LOGO',
      contentType: 'image/png',
      byteSize: logoBytes,
      storageKey: `tenants/tenant-aaa/branches/branch-1/store_logo/${'a'.repeat(32)}.png`,
    },
    {
      kind: 'PRODUCT_VIDEO',
      contentType: 'video/mp4',
      byteSize: 1000,
      storageKey: `tenants/tenant-aaa/branches/branch-1/product_video/${'a'.repeat(32)}.mp4`,
    },
  ].map((row, index) => ({
    ...row,
    id: `intent-${index}`,
    tenantId: USER.tenantId,
    branchId: USER.branchId,
    expiresAt: new Date(Date.now() + 60_000),
    rejectedAt: null,
    cleanedAt: null,
  }));
  const prisma = {
    $transaction: (run: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
      run(prisma),
    $queryRaw: (sql: Prisma.Sql) =>
      Promise.resolve(
        sql.text.includes('FOR UPDATE')
          ? intents.filter((intent) => sql.values.includes(intent.storageKey))
          : [],
      ),
    mediaUploadIntent: {
      findFirst: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          intents.find((intent) =>
            Object.entries(where).every(
              ([key, value]) => intent[key] === value,
            ),
          ) ?? null,
        ),
      aggregate: () => Promise.resolve({ _sum: { byteSize: 0 }, _count: 0 }),
      create: ({ data }: { data: Record<string, unknown> }) => {
        intents.push(data);
        return Promise.resolve(data);
      },
      updateMany: () => Promise.resolve({ count: 1 }),
    },
    mediaAsset: {
      create: ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return Promise.resolve({
          id: 'asset-1',
          ...data,
          createdAt: new Date(),
        });
      },
      findFirst: () => Promise.resolve(null),
    },
  };
  return { prisma: prisma as unknown as PrismaService, created };
}

/** Armazenamento falso que aceita tudo e relata o que "gravou". */
function fakeStorage(
  facts: {
    contentType?: string | null;
    byteSize?: number | null;
    checksum?: string | null;
  } | null = { contentType: 'image/png', byteSize: 1_000, checksum: 'abc' },
  header: Uint8Array = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
) {
  const deleted: string[] = [];
  const adapter: StorageAdapter = {
    driver: 'r2',
    createUploadUrl: ({ storageKey, contentType }) =>
      Promise.resolve({
        storageKey,
        uploadUrl: `https://conta.r2.cloudflarestorage.com/${storageKey}?assinatura`,
        publicUrl: `https://cdn.exemplo/${storageKey}`,
        expiresInSeconds: 300,
        requiredHeaders: { 'Content-Type': contentType },
      }),
    headObject: () =>
      Promise.resolve(
        facts === null
          ? null
          : {
              contentType: facts.contentType ?? null,
              byteSize: facts.byteSize ?? null,
              checksum: facts.checksum ?? null,
            },
      ),
    readObjectHeader: () => Promise.resolve(header),
    promoteObject: () => Promise.resolve(),
    deleteObject: (key: string) => {
      deleted.push(key);
      return Promise.resolve();
    },
    publicUrlFor: (key: string) => `https://cdn.exemplo/${key}`,
  };
  return { adapter, deleted };
}

async function corpoDoErro(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error: unknown) {
    return {
      error,
      body: (error as { getResponse?: () => unknown }).getResponse?.(),
    };
  }
  throw new Error('esperava uma excecao, a chamada retornou normalmente');
}

/**
 * A credencial do R2 ainda NAO existe: o dono vai adiciona-la depois. Estes
 * testes fixam o comportamento nesse meio-tempo — que e a maior parte da vida
 * util deste codigo — e o que muda quando ela chegar.
 */
describe('armazenamento de midia sem credencial', () => {
  it('resolve DESLIGADO quando a env nao existe', () => {
    expect(resolveMediaStorage(() => undefined)).toEqual({
      driver: 'disabled',
      missing: [],
    });
  });

  it('resolve DESLIGADO com driver desconhecido, nunca ligado por engano', () => {
    // Mesma disciplina de release-capabilities: valor invalido cai no estado
    // seguro, jamais no arriscado.
    expect(
      resolveMediaStorage((key) =>
        key === 'MEDIA_STORAGE_DRIVER' ? 's3-classico' : undefined,
      ).driver,
    ).toBe('disabled');
  });

  it('cai para desligado nomeando a variavel que falta, sem vazar valor', () => {
    const env: Record<string, string> = {
      MEDIA_STORAGE_DRIVER: 'r2',
      MEDIA_R2_ACCOUNT_ID: 'conta',
      MEDIA_R2_BUCKET: 'imagens',
      MEDIA_R2_ACCESS_KEY_ID: 'chave-publica',
      // MEDIA_R2_SECRET_ACCESS_KEY ausente de proposito.
      MEDIA_PUBLIC_BASE_URL: 'https://cdn.exemplo',
    };
    const resolucao = resolveMediaStorage((key) => env[key]);

    expect(resolucao).toEqual({
      driver: 'disabled',
      missing: ['MEDIA_R2_SECRET_ACCESS_KEY'],
    });
    // O diagnostico carrega o NOME da variavel, nunca o valor de nenhuma outra.
    expect(JSON.stringify(resolucao)).not.toContain('chave-publica');
  });

  it('responde 503 com codigo de maquina, nao 500 e nao sucesso silencioso', async () => {
    const { prisma, created } = fakePrisma();
    const service = new MediaService(prisma, new DisabledStorageAdapter());

    const { error, body } = await corpoDoErro(() =>
      service.requestUpload(USER, {
        kind: 'STORE_LOGO',
        contentType: 'image/png',
        byteSize: 1_000,
      }),
    );

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getStatus()).toBe(503);
    expect(body).toMatchObject({ code: MEDIA_ERROR.STORAGE_NOT_CONFIGURED });
    // E o mais importante: nada foi gravado. Sem isto, a tela mostraria
    // "imagem enviada" apontando para um endereco que nao existe.
    expect(created).toHaveLength(0);
  });

  it('a fabrica entrega o adapter desligado, e ele nao finge estar ligado', () => {
    const adapter = createMediaStorageAdapter(() => undefined, SILENT_LOGGER);

    expect(adapter.driver).toBe('disabled');
    expect(() => adapter.publicUrlFor()).toThrow(/nao foi configurado/i);
  });

  it('recusa base publica em http mesmo com as cinco variaveis preenchidas', () => {
    // Configuracao completa porem insegura nao pode virar um adapter que
    // devolve URL bloqueada pelo navegador. Cai para desligado, com aviso.
    const env: Record<string, string> = {
      MEDIA_STORAGE_DRIVER: 'r2',
      MEDIA_R2_ACCOUNT_ID: 'conta',
      MEDIA_R2_BUCKET: 'imagens',
      MEDIA_R2_ACCESS_KEY_ID: 'chave',
      MEDIA_R2_SECRET_ACCESS_KEY: 'segredo',
      MEDIA_PUBLIC_BASE_URL: 'http://cdn.exemplo',
    };

    expect(
      createMediaStorageAdapter((key) => env[key], SILENT_LOGGER).driver,
    ).toBe('disabled');
  });
});

describe('product upload confirmation', () => {
  const key = `tenants/tenant-aaa/branches/branch-1/product_video/${'a'.repeat(32)}.mp4`;
  const mp4 = Buffer.from([
    0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 109, 112,
    52, 50,
  ]);

  it('confirms a video using actual provider size and header, then returns the same asset on retry', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter } = fakeStorage(
      { contentType: 'video/mp4', byteSize: 1000, checksum: 'abc' },
      mp4,
    );
    const header = jest.spyOn(adapter, 'readObjectHeader');
    const service = new MediaService(prisma, adapter);
    const result = await service.confirmProductUpload(USER, {
      kind: 'PRODUCT_VIDEO',
      storageKey: key,
    });
    expect(result).toMatchObject({
      kind: 'PRODUCT_VIDEO',
      byteSize: 1000,
      contentType: 'video/mp4',
    });
    expect(header).toHaveBeenCalledWith(pendingMediaKey(key), {
      checksum: 'abc',
      byteSize: 1000,
    });
    jest
      .spyOn(prisma.mediaAsset, 'findFirst')
      .mockResolvedValue(result as never);
    expect(
      await service.confirmProductUpload(USER, {
        kind: 'PRODUCT_VIDEO',
        storageKey: key,
      }),
    ).toBe(result);
    expect(created).toHaveLength(1);
    expect(header).toHaveBeenCalledTimes(1);
  });

  it('does not let the product endpoint request or confirm store identity media', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter } = fakeStorage();
    const sign = jest.spyOn(adapter, 'createUploadUrl');
    const head = jest.spyOn(adapter, 'headObject');
    const service = new MediaService(prisma, adapter);
    expect(() =>
      service.requestProductUpload(USER, {
        kind: 'STORE_LOGO',
        contentType: 'image/png',
        byteSize: 1000,
      }),
    ).toThrow(UnprocessableEntityException);
    await expect(
      service.confirmProductUpload(USER, {
        kind: 'PRODUCT_PHOTO',
        storageKey: key.replace('/product_video/', '/store_logo/'),
      }),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(() =>
      service.confirmProductUpload(USER, {
        kind: 'STORE_COVER',
        storageKey: key,
      }),
    ).toThrow(UnprocessableEntityException);
    expect(sign).not.toHaveBeenCalled();
    expect(head).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
  });

  it('rejects forged MP4 content and never creates an asset', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter, deleted } = fakeStorage(
      { contentType: 'video/mp4', byteSize: 1000, checksum: 'abc' },
      Buffer.from('<html>not a video</html>'),
    );
    const service = new MediaService(prisma, adapter);
    const { body } = await corpoDoErro(() =>
      service.confirmProductUpload(USER, {
        kind: 'PRODUCT_VIDEO',
        storageKey: key,
      }),
    );
    expect(body).toMatchObject({ code: MEDIA_ERROR.OBJECT_MISMATCH });
    expect(created).toHaveLength(0);
    expect(deleted).toEqual([pendingMediaKey(key)]);
  });

  it('does not discard an object when reading its header fails', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter, deleted } = fakeStorage(
      { contentType: 'video/mp4', byteSize: 1000, checksum: 'abc' },
      mp4,
    );
    jest
      .spyOn(adapter, 'readObjectHeader')
      .mockRejectedValue(new Error('request timeout'));
    const service = new MediaService(prisma, adapter);
    await expect(
      service.confirmProductUpload(USER, {
        kind: 'PRODUCT_VIDEO',
        storageKey: key,
      }),
    ).rejects.toThrow('request timeout');
    expect(created).toHaveLength(0);
    expect(deleted).toEqual([]);
  });

  it('never confirms a video above50MiB or a HEAD type inconsistent with its key', async () => {
    for (const facts of [
      {
        contentType: 'video/mp4',
        byteSize: 50 * 1024 * 1024 + 1,
        checksum: 'abc',
      },
      { contentType: 'video/webm', byteSize: 1000, checksum: 'abc' },
    ]) {
      const { prisma, created } = fakePrisma();
      const { adapter, deleted } = fakeStorage(facts, mp4);
      const header = jest.spyOn(adapter, 'readObjectHeader');
      await expect(
        new MediaService(prisma, adapter).confirmProductUpload(USER, {
          kind: 'PRODUCT_VIDEO',
          storageKey: key,
        }),
      ).rejects.toThrow(UnprocessableEntityException);
      expect(created).toHaveLength(0);
      expect(header).not.toHaveBeenCalled();
      expect(deleted).toEqual([pendingMediaKey(key)]);
    }
  });

  it('keeps a conflicting existing asset rather than deleting or reclassifying it', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter, deleted } = fakeStorage();
    jest
      .spyOn(prisma.mediaAsset, 'findFirst')
      .mockResolvedValue({ kind: 'PRODUCT_PHOTO' } as never);
    await expect(
      new MediaService(prisma, adapter).confirmProductUpload(USER, {
        kind: 'PRODUCT_VIDEO',
        storageKey: key,
      }),
    ).rejects.toThrow(ConflictException);
    expect(created).toHaveLength(0);
    expect(deleted).toEqual([]);
  });

  it('returns an existing scoped asset if concurrent confirmation hits the unique constraint', async () => {
    const { prisma } = fakePrisma();
    const { adapter } = fakeStorage(
      { contentType: 'video/mp4', byteSize: 1000, checksum: 'abc' },
      mp4,
    );
    const existing = {
      kind: 'PRODUCT_VIDEO',
      publicUrl: 'https://cdn.example/video.mp4',
    };
    const find = jest
      .spyOn(prisma.mediaAsset, 'findFirst')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existing as never);
    jest.spyOn(prisma.mediaAsset, 'create').mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );
    expect(
      await new MediaService(prisma, adapter).confirmProductUpload(USER, {
        kind: 'PRODUCT_VIDEO',
        storageKey: key,
      }),
    ).toBe(existing);
    expect(find).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          tenantId: USER.tenantId,
          branchId: USER.branchId,
          storageKey: key,
        },
      }),
    );
  });
});

describe('pedido de URL de envio', () => {
  it('assina uma chave namespaced e devolve https nas duas pontas', async () => {
    const { prisma } = fakePrisma();
    const { adapter } = fakeStorage();
    const service = new MediaService(prisma, adapter);

    const resultado = await service.requestUpload(USER, {
      kind: 'PRODUCT_PHOTO',
      contentType: 'image/webp',
      byteSize: 200_000,
    });

    expect(resultado.storageKey).toMatch(
      /^tenants\/tenant-aaa\/branches\/branch-1\/product_photo\/[a-f0-9]{32}\.webp$/,
    );
    expect(resultado.uploadUrl.startsWith('https://')).toBe(true);
    expect(resultado.publicUrl.startsWith('https://')).toBe(true);
    expect(resultado.requiredHeaders['Content-Type']).toBe('image/webp');
    expect(resultado.maxBytes).toBe(4 * 1024 * 1024);
  });

  it('recusa tipo fora da allowlist antes de gastar assinatura', async () => {
    const { prisma } = fakePrisma();
    const { adapter } = fakeStorage();
    const service = new MediaService(prisma, adapter);

    const { error, body } = await corpoDoErro(() =>
      service.requestUpload(USER, {
        kind: 'PRODUCT_PHOTO',
        contentType: 'image/svg+xml' as never,
        byteSize: 1_000,
      }),
    );

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(body).toMatchObject({ code: MEDIA_ERROR.CONTENT_TYPE_REJECTED });
  });

  it('recusa arquivo acima do teto do uso', async () => {
    const { prisma } = fakePrisma();
    const { adapter } = fakeStorage();
    const service = new MediaService(prisma, adapter);

    const { body } = await corpoDoErro(() =>
      service.requestUpload(USER, {
        kind: 'STORE_LOGO',
        contentType: 'image/png',
        byteSize: 5 * 1024 * 1024,
      }),
    );

    expect(body).toMatchObject({ code: MEDIA_ERROR.TOO_LARGE });
  });

  it('recusa sessao sem filial em vez de criar um deposito compartilhado', async () => {
    const { prisma } = fakePrisma();
    const { adapter } = fakeStorage();
    const service = new MediaService(prisma, adapter);

    const { body } = await corpoDoErro(() =>
      service.requestUpload(
        { ...USER, branchId: null },
        {
          kind: 'STORE_LOGO',
          contentType: 'image/png',
          byteSize: 1_000,
        },
      ),
    );

    expect(body).toMatchObject({ code: MEDIA_ERROR.SCOPE_INVALID });
  });
});

describe('confirmacao do envio', () => {
  const CHAVE =
    'tenants/tenant-aaa/branches/branch-1/store_logo/' +
    'a'.repeat(32) +
    '.png';

  it('grava a linha com o tipo e o tamanho REAIS do objeto', async () => {
    const { prisma, created } = fakePrisma(123_456);
    const { adapter } = fakeStorage({
      contentType: 'image/png',
      byteSize: 123_456,
      checksum: 'etag-real',
    });
    const service = new MediaService(prisma, adapter);

    const asset = await service.confirmUpload(USER, {
      storageKey: CHAVE,
      kind: 'STORE_LOGO',
      width: 512,
      height: 512,
    });

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      tenantId: 'tenant-aaa',
      branchId: 'branch-1',
      kind: 'STORE_LOGO',
      contentType: 'image/png',
      byteSize: 123_456,
      checksum: 'etag-real',
      // Foco default no centro quando o cliente nao informa.
      focalX: 0.5,
      focalY: 0.5,
      uploadedBy: 'user-1',
    });
    expect(asset.publicUrl.startsWith('https://')).toBe(true);
  });

  it('nao confia no tamanho declarado: quem decide e o objeto gravado', async () => {
    // O cliente pediu URL para uma logo de 1 KB e subiu 40 MB. A recusa
    // acontece aqui, lendo o armazenamento — e o orfao e apagado, senao o
    // bucket pagaria para sempre por um arquivo que nenhuma linha referencia.
    const { prisma, created } = fakePrisma();
    const { adapter, deleted } = fakeStorage({
      contentType: 'image/png',
      byteSize: 40 * 1024 * 1024,
    });
    const service = new MediaService(prisma, adapter);

    const { body } = await corpoDoErro(() =>
      service.confirmUpload(USER, { storageKey: CHAVE, kind: 'STORE_LOGO' }),
    );

    expect(body).toMatchObject({ code: MEDIA_ERROR.TOO_LARGE });
    expect(created).toHaveLength(0);
    expect(deleted).toEqual([pendingMediaKey(CHAVE)]);
  });

  it('recusa e apaga objeto gravado com tipo fora da allowlist', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter, deleted } = fakeStorage({
      contentType: 'text/html',
      byteSize: 1_000,
    });
    const service = new MediaService(prisma, adapter);

    const { body } = await corpoDoErro(() =>
      service.confirmUpload(USER, { storageKey: CHAVE, kind: 'STORE_LOGO' }),
    );

    expect(body).toMatchObject({ code: MEDIA_ERROR.CONTENT_TYPE_REJECTED });
    expect(created).toHaveLength(0);
    expect(deleted).toEqual([pendingMediaKey(CHAVE)]);
  });

  it('recusa confirmar chave de outra filial', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter } = fakeStorage();
    const service = new MediaService(prisma, adapter);

    const { body } = await corpoDoErro(() =>
      service.confirmUpload(USER, {
        storageKey:
          'tenants/tenant-bbb/branches/branch-1/store_logo/' +
          'a'.repeat(32) +
          '.png',
        kind: 'STORE_LOGO',
      }),
    );

    expect(body).toMatchObject({ code: MEDIA_ERROR.SCOPE_INVALID });
    expect(created).toHaveLength(0);
  });

  it('recusa quando nada foi gravado no endereco', async () => {
    const { prisma, created } = fakePrisma();
    const { adapter } = fakeStorage(null);
    const service = new MediaService(prisma, adapter);

    const { error, body } = await corpoDoErro(() =>
      service.confirmUpload(USER, { storageKey: CHAVE, kind: 'STORE_LOGO' }),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect(body).toMatchObject({ code: MEDIA_ERROR.OBJECT_NOT_FOUND });
    expect(created).toHaveLength(0);
  });

  it('responde 503 nomeado tambem na confirmacao sem credencial', async () => {
    const { prisma } = fakePrisma();
    const service = new MediaService(prisma, new DisabledStorageAdapter());

    const { error, body } = await corpoDoErro(() =>
      service.confirmUpload(USER, { storageKey: CHAVE, kind: 'STORE_LOGO' }),
    );

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(body).toMatchObject({ code: MEDIA_ERROR.STORAGE_NOT_CONFIGURED });
  });
});
