import { Readable } from 'node:stream';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  assertFiscalXmlKeyBelongsTo,
  assertFiscalXmlPayload,
  buildFiscalXmlKey,
  createFiscalXmlStore,
  DisabledFiscalXmlStore,
  FISCAL_XML_ERROR,
  FISCAL_XML_MAX_BYTES,
  fiscalXmlSha256,
  FiscalXmlStorageError,
  InMemoryFiscalXmlStore,
  R2PrivateFiscalXmlStore,
  resolveFiscalXmlStorage,
  type FiscalXmlStore,
} from './fiscal-xml-storage';

const escopo = { tenantId: 'tenant-a', branchId: 'filial-1' };
const outroTenant = { tenantId: 'tenant-b', branchId: 'filial-1' };
// UF 35, emitida em 10/2026, CNPJ, modelo 65, serie 001, numero 123.
const CHAVE = '35261011222333000181650010000001231123456789';
const XML = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?><nfeProc><NFe/></nfeProc>',
  'utf8',
);

async function codigoDoErro(promessa: Promise<unknown>): Promise<string> {
  try {
    await promessa;
  } catch (error) {
    if (error instanceof FiscalXmlStorageError) return error.code;
    throw error;
  }
  throw new Error('A promessa deveria ter falhado.');
}

function codigoSincrono(acao: () => unknown): string {
  try {
    acao();
  } catch (error) {
    if (error instanceof FiscalXmlStorageError) return error.code;
    throw error;
  }
  throw new Error('A acao deveria ter falhado.');
}

describe('XML fiscal em armazenamento privado (F2)', () => {
  describe('a chave do objeto', () => {
    it('mora sob fiscal-xml/<tenant>/<filial>/<ano>/<mes>, com o mes da propria chave de acesso', () => {
      expect(
        buildFiscalXmlKey({
          scope: escopo,
          accessKey: CHAVE,
          kind: 'AUTHORIZATION',
        }),
      ).toBe(`fiscal-xml/tenant-a/filial-1/2026/10/${CHAVE}-nfce.xml`);
      expect(
        buildFiscalXmlKey({
          scope: escopo,
          accessKey: CHAVE,
          kind: 'CANCELLATION',
        }),
      ).toBe(`fiscal-xml/tenant-a/filial-1/2026/10/${CHAVE}-cancelamento.xml`);
    });

    it('recusa escopo que escaparia do prefixo e chave de acesso fora do formato', () => {
      for (const scope of [
        { tenantId: '../tenant-b', branchId: 'filial-1' },
        { tenantId: 'tenant-a', branchId: 'filial/2' },
        { tenantId: '', branchId: 'filial-1' },
      ]) {
        expect(
          codigoSincrono(() =>
            buildFiscalXmlKey({
              scope,
              accessKey: CHAVE,
              kind: 'AUTHORIZATION',
            }),
          ),
        ).toBe(FISCAL_XML_ERROR.SCOPE_INVALID);
      }
      for (const accessKey of [
        CHAVE.slice(1),
        // modelo 55 (NF-e), nao 65
        `${CHAVE.slice(0, 20)}55${CHAVE.slice(22)}`,
        // mes 13
        `352613${CHAVE.slice(6)}`,
      ]) {
        expect(
          codigoSincrono(() =>
            buildFiscalXmlKey({
              scope: escopo,
              accessKey,
              kind: 'AUTHORIZATION',
            }),
          ),
        ).toBe(FISCAL_XML_ERROR.KEY_INVALID);
      }
    });

    it('a chave de outro tenant ou de outra filial nao e lida por esta', () => {
      const chave = buildFiscalXmlKey({
        scope: escopo,
        accessKey: CHAVE,
        kind: 'AUTHORIZATION',
      });
      expect(assertFiscalXmlKeyBelongsTo(chave, escopo)).toBe(chave);
      for (const scope of [
        outroTenant,
        { tenantId: 'tenant-a', branchId: 'filial-2' },
      ]) {
        expect(
          codigoSincrono(() => assertFiscalXmlKeyBelongsTo(chave, scope)),
        ).toBe(FISCAL_XML_ERROR.KEY_INVALID);
      }
      // Nem um caminho do bucket de midia, nem um `..` no meio.
      for (const estranha of [
        `tenants/tenant-a/branches/filial-1/store_logo/x.png`,
        `fiscal-xml/tenant-a/filial-1/2026/10/../${CHAVE}-nfce.xml`,
        `fiscal-xml/tenant-a/filial-1/2026/10/${CHAVE}-nfce.html`,
      ]) {
        expect(
          codigoSincrono(() => assertFiscalXmlKeyBelongsTo(estranha, escopo)),
        ).toBe(FISCAL_XML_ERROR.KEY_INVALID);
      }
    });
  });

  describe('o conteudo', () => {
    it('aceita XML em UTF-8, com ou sem BOM e espaco antes', () => {
      expect(assertFiscalXmlPayload(XML).equals(XML)).toBe(true);
      const comBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), XML]);
      expect(assertFiscalXmlPayload(comBom).byteLength).toBe(comBom.byteLength);
      expect(() =>
        assertFiscalXmlPayload(Buffer.from('\n  <a/>')),
      ).not.toThrow();
    });

    it('recusa vazio, grande demais, nao-XML e UTF-8 invalido', () => {
      for (const ruim of [
        Buffer.alloc(0),
        Buffer.alloc(FISCAL_XML_MAX_BYTES + 1, 0x3c),
        Buffer.from('{"json":true}'),
        Buffer.from('%PDF-1.7'),
        Buffer.from([0x3c, 0x61, 0xff, 0xfe, 0x3e]),
      ]) {
        expect(codigoSincrono(() => assertFiscalXmlPayload(ruim))).toBe(
          FISCAL_XML_ERROR.PAYLOAD_INVALID,
        );
      }
    });
  });

  describe('a porta, nas duas implementacoes com regra', () => {
    const chave = buildFiscalXmlKey({
      scope: escopo,
      accessKey: CHAVE,
      kind: 'AUTHORIZATION',
    });

    it('a porta nao tem URL publica', () => {
      const lojas: FiscalXmlStore[] = [
        new InMemoryFiscalXmlStore(),
        new DisabledFiscalXmlStore(),
        new R2PrivateFiscalXmlStore(
          {
            accountId: 'conta',
            bucket: 'mawall-fiscal',
            accessKeyId: 'id',
            secretAccessKey: 'segredo',
          },
          { send: jest.fn() },
        ),
      ];
      for (const loja of lojas) {
        expect('publicUrlFor' in loja).toBe(false);
      }
    });

    it('em memoria: escrita unica, repeticao idempotente, conflito e adulteracao recusados', async () => {
      const loja = new InMemoryFiscalXmlStore();
      const primeira = await loja.put(escopo, chave, XML);
      expect(primeira).toEqual({
        key: chave,
        sha256: fiscalXmlSha256(XML),
        byteSize: XML.byteLength,
        created: true,
      });
      expect((await loja.put(escopo, chave, XML)).created).toBe(false);
      expect(
        await codigoDoErro(loja.put(escopo, chave, Buffer.from('<outro/>'))),
      ).toBe(FISCAL_XML_ERROR.CONFLICT);
      expect((await loja.get(escopo, chave, primeira.sha256)).equals(XML)).toBe(
        true,
      );

      // Outro tenant nao le, nem sabendo a chave e o hash.
      expect(
        await codigoDoErro(loja.get(outroTenant, chave, primeira.sha256)),
      ).toBe(FISCAL_XML_ERROR.KEY_INVALID);

      loja.tamperForTest(chave, Buffer.from('<trocado/>'));
      expect(await codigoDoErro(loja.get(escopo, chave, primeira.sha256))).toBe(
        FISCAL_XML_ERROR.INTEGRITY,
      );
      expect(
        await codigoDoErro(
          loja.get(
            escopo,
            buildFiscalXmlKey({
              scope: escopo,
              accessKey: CHAVE,
              kind: 'CANCELLATION',
            }),
            primeira.sha256,
          ),
        ),
      ).toBe(FISCAL_XML_ERROR.NOT_FOUND);
    });

    it('desligada: toda chamada falha com codigo nomeado', async () => {
      const loja = new DisabledFiscalXmlStore();
      expect(await codigoDoErro(loja.put())).toBe(
        FISCAL_XML_ERROR.NOT_CONFIGURED,
      );
      expect(await codigoDoErro(loja.get())).toBe(
        FISCAL_XML_ERROR.NOT_CONFIGURED,
      );
    });
  });

  describe('o R2 privado', () => {
    const config = {
      accountId: 'conta',
      bucket: 'mawall-fiscal',
      accessKeyId: 'id',
      secretAccessKey: 'segredo',
    };
    const chave = buildFiscalXmlKey({
      scope: escopo,
      accessKey: CHAVE,
      kind: 'AUTHORIZATION',
    });
    const corpo = (bytes: Buffer) => ({
      Body: {
        transformToByteArray: () => Promise.resolve(new Uint8Array(bytes)),
      },
    });
    const falhaHttp = (status: number, name = 'Erro') =>
      Object.assign(new Error(name), {
        name,
        $metadata: { httpStatusCode: status },
      });

    it('grava com If-None-Match:* no bucket privado, com o SHA-256 calculado aqui', async () => {
      const send = jest.fn().mockResolvedValue({});
      const loja = new R2PrivateFiscalXmlStore(config, { send });
      const gravado = await loja.put(escopo, chave, XML);

      expect(gravado).toEqual({
        key: chave,
        sha256: fiscalXmlSha256(XML),
        byteSize: XML.byteLength,
        created: true,
      });
      expect(send).toHaveBeenCalledTimes(1);
      const comando = (
        send.mock.calls as unknown[][]
      )[0][0] as PutObjectCommand;
      expect(comando).toBeInstanceOf(PutObjectCommand);
      expect({
        Bucket: comando.input.Bucket,
        Key: comando.input.Key,
        IfNoneMatch: comando.input.IfNoneMatch,
        ContentType: comando.input.ContentType,
        ContentLength: comando.input.ContentLength,
        Metadata: comando.input.Metadata,
        ACL: comando.input.ACL,
      }).toEqual({
        Bucket: 'mawall-fiscal',
        Key: chave,
        IfNoneMatch: '*',
        ContentType: 'application/xml; charset=utf-8',
        ContentLength: XML.byteLength,
        Metadata: { sha256: fiscalXmlSha256(XML) },
        ACL: undefined,
      });
    });

    it.each([
      [412, 'PreconditionFailed'],
      [409, 'ObjectLockedByBucketPolicy'],
    ])(
      'objeto ja existente (%i %s): o mesmo XML e repeticao; outro XML e conflito, sem sobrescrever',
      async (status, name) => {
        const igual = jest
          .fn()
          .mockRejectedValueOnce(falhaHttp(status, name))
          .mockResolvedValueOnce(corpo(XML));
        const repetida = await new R2PrivateFiscalXmlStore(config, {
          send: igual,
        }).put(escopo, chave, XML);
        expect(repetida.created).toBe(false);
        expect((igual.mock.calls as unknown[][])[1][0]).toBeInstanceOf(
          GetObjectCommand,
        );

        const diferente = jest
          .fn()
          .mockRejectedValueOnce(falhaHttp(status, name))
          .mockResolvedValueOnce(corpo(Buffer.from('<outro/>')));
        expect(
          await codigoDoErro(
            new R2PrivateFiscalXmlStore(config, { send: diferente }).put(
              escopo,
              chave,
              XML,
            ),
          ),
        ).toBe(FISCAL_XML_ERROR.CONFLICT);
        // Nenhum segundo PUT: nada foi sobrescrito.
        expect(
          diferente.mock.calls.filter(
            ([cmd]) => cmd instanceof PutObjectCommand,
          ),
        ).toHaveLength(1);
      },
    );

    it.each([
      [409, 'OperationAborted'],
      [409, 'Conflict'],
      [403, 'ObjectLockedByBucketPolicy'],
    ])(
      'nao reconcilia outra recusa (%i %s) como repeticao de XML',
      async (status, name) => {
        const send = jest.fn().mockRejectedValue(falhaHttp(status, name));
        expect(
          await codigoDoErro(
            new R2PrivateFiscalXmlStore(config, { send }).put(
              escopo,
              chave,
              XML,
            ),
          ),
        ).toBe(FISCAL_XML_ERROR.UNAVAILABLE);
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0][0]).toBeInstanceOf(PutObjectCommand);
      },
    );

    it('nao confirma repeticao de objeto retido sem conseguir ler e conferir o XML', async () => {
      const send = jest
        .fn()
        .mockRejectedValueOnce(falhaHttp(409, 'ObjectLockedByBucketPolicy'))
        .mockRejectedValueOnce(falhaHttp(503, 'ServiceUnavailable'));
      expect(
        await codigoDoErro(
          new R2PrivateFiscalXmlStore(config, { send }).put(escopo, chave, XML),
        ),
      ).toBe(FISCAL_XML_ERROR.UNAVAILABLE);
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0]).toBeInstanceOf(GetObjectCommand);
    });

    it('falha do armazenamento (rede, 403, 5xx) sai com codigo nomeado, sem a mensagem do SDK', async () => {
      const falhas: Array<[string, Error]> = [
        ['5xx', falhaHttp(503, 'ServiceUnavailable')],
        ['403', falhaHttp(403, 'AccessDenied bucket mawall-fiscal')],
        [
          'rede',
          Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), {
            code: 'ECONNREFUSED',
          }),
        ],
      ];
      for (const [nome, falha] of falhas) {
        for (const [operacao, chamar] of [
          [
            'put',
            (send: jest.Mock) =>
              new R2PrivateFiscalXmlStore(config, { send }).put(
                escopo,
                chave,
                XML,
              ),
          ],
          [
            'get',
            (send: jest.Mock) =>
              new R2PrivateFiscalXmlStore(config, { send }).get(
                escopo,
                chave,
                fiscalXmlSha256(XML),
              ),
          ],
        ] as const) {
          const send = jest.fn().mockRejectedValue(falha);
          const erro = await chamar(send).then(
            () => null,
            (motivo: unknown) => motivo,
          );
          expect({
            nome,
            operacao,
            nomeado: erro instanceof FiscalXmlStorageError,
            code: (erro as { code?: unknown } | null)?.code,
            ecoa: String((erro as Error | null)?.message).includes(
              falha.message,
            ),
            cause: (erro as { cause?: unknown } | null)?.cause === falha,
          }).toEqual({
            nome,
            operacao,
            nomeado: true,
            code: FISCAL_XML_ERROR.UNAVAILABLE,
            ecoa: false,
            cause: true,
          });
        }
      }

      // A conexao que cai no meio do corpo tambem.
      const quebrado = jest.fn().mockResolvedValue({
        Body: {
          transformToByteArray: () =>
            Promise.reject(new Error('socket hang up')),
        },
      });
      expect(
        await codigoDoErro(
          new R2PrivateFiscalXmlStore(config, { send: quebrado }).get(
            escopo,
            chave,
            fiscalXmlSha256(XML),
          ),
        ),
      ).toBe(FISCAL_XML_ERROR.UNAVAILABLE);
    });

    it('le conferindo o hash do banco; ausente e trocado tem codigo proprio', async () => {
      const sha = fiscalXmlSha256(XML);
      const ok = jest.fn().mockResolvedValue(corpo(XML));
      const lido = await new R2PrivateFiscalXmlStore(config, {
        send: ok,
      }).get(escopo, chave, sha);
      expect(lido.equals(XML)).toBe(true);

      // Corpo como stream do Node (sem transformToByteArray).
      const stream = jest.fn().mockResolvedValue({
        Body: Readable.from([XML.subarray(0, 10), XML.subarray(10)]),
      });
      expect(
        (
          await new R2PrivateFiscalXmlStore(config, {
            send: stream,
          }).get(escopo, chave, sha)
        ).equals(XML),
      ).toBe(true);

      const trocado = jest.fn().mockResolvedValue(corpo(Buffer.from('<x/>')));
      expect(
        await codigoDoErro(
          new R2PrivateFiscalXmlStore(config, { send: trocado }).get(
            escopo,
            chave,
            sha,
          ),
        ),
      ).toBe(FISCAL_XML_ERROR.INTEGRITY);

      const ausente = jest.fn().mockRejectedValue(falhaHttp(404, 'NoSuchKey'));
      expect(
        await codigoDoErro(
          new R2PrivateFiscalXmlStore(config, { send: ausente }).get(
            escopo,
            chave,
            sha,
          ),
        ),
      ).toBe(FISCAL_XML_ERROR.NOT_FOUND);

      // Chave de outro tenant nem chega ao bucket.
      const nunca = jest.fn();
      expect(
        await codigoDoErro(
          new R2PrivateFiscalXmlStore(config, { send: nunca }).get(
            outroTenant,
            chave,
            sha,
          ),
        ),
      ).toBe(FISCAL_XML_ERROR.KEY_INVALID);
      expect(nunca).not.toHaveBeenCalled();
    });
  });

  describe('a configuracao', () => {
    const completa: Record<string, string> = {
      FISCAL_XML_STORAGE_DRIVER: 'r2',
      FISCAL_XML_R2_ACCOUNT_ID: 'conta',
      FISCAL_XML_R2_BUCKET: 'mawall-fiscal',
      FISCAL_XML_R2_ACCESS_KEY_ID: 'id-fiscal',
      FISCAL_XML_R2_SECRET_ACCESS_KEY: 'segredo-fiscal',
      MEDIA_R2_BUCKET: 'mawall-media',
    };
    const ler = (valores: Record<string, string>) => (chave: string) =>
      valores[chave];

    it('so liga com o driver r2 explicito e as quatro variaveis', () => {
      expect(resolveFiscalXmlStorage(ler({}))).toEqual({
        driver: 'disabled',
        reason: 'NOT_REQUESTED',
        missing: [],
      });
      expect(resolveFiscalXmlStorage(ler(completa))).toEqual({
        driver: 'r2',
        config: {
          accountId: 'conta',
          bucket: 'mawall-fiscal',
          accessKeyId: 'id-fiscal',
          secretAccessKey: 'segredo-fiscal',
        },
      });
      const semSegredo = { ...completa, FISCAL_XML_R2_SECRET_ACCESS_KEY: ' ' };
      const resolucao = resolveFiscalXmlStorage(ler(semSegredo));
      expect(resolucao).toEqual({
        driver: 'disabled',
        reason: 'MISSING',
        missing: ['FISCAL_XML_R2_SECRET_ACCESS_KEY'],
      });
      // So o NOME do que falta; nenhum valor de credencial.
      expect(JSON.stringify(resolucao)).not.toContain('id-fiscal');
    });

    it('recusa usar o bucket PUBLICO de midia como bucket fiscal', () => {
      const publico = { ...completa, FISCAL_XML_R2_BUCKET: 'mawall-media' };
      expect(resolveFiscalXmlStorage(ler(publico))).toEqual({
        driver: 'disabled',
        reason: 'PUBLIC_BUCKET',
        missing: [],
      });
      const logger = { log: jest.fn(), warn: jest.fn() };
      const loja = createFiscalXmlStore(ler(publico), logger);
      expect(loja.driver).toBe('disabled');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('bucket publico de midia'),
      );
    });

    it('o log nunca carrega credencial', () => {
      const logger = { log: jest.fn(), warn: jest.fn() };
      expect(createFiscalXmlStore(ler(completa), logger).driver).toBe('r2');
      const linhas = JSON.stringify([
        ...(logger.log.mock.calls as unknown[][]),
        ...(logger.warn.mock.calls as unknown[][]),
      ]);
      expect(linhas).toContain('mawall-fiscal');
      expect(linhas).not.toContain('segredo-fiscal');
      expect(linhas).not.toContain('id-fiscal');
    });
  });
});
