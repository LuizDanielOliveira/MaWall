import {
  assertHttpsUrl,
  assertMediaByteSize,
  assertMediaContentType,
  assertMediaKind,
  assertMediaScope,
  assertStorageKeyBelongsTo,
  buildStorageKey,
  joinPublicUrl,
  MEDIA_ERROR,
  MEDIA_KIND_LIMITS,
  MediaStorageError,
  storageKeyPrefix,
} from './media-storage';

const TENANT_A = { tenantId: 'tenant-aaa', branchId: 'branch-1' };
const TENANT_B = { tenantId: 'tenant-bbb', branchId: 'branch-1' };
const RANDOM = 'a'.repeat(32);

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof MediaStorageError) return error.code;
    throw error;
  }
  throw new Error('esperava MediaStorageError, nada foi lancado');
}

/**
 * O upload nao existe hoje: logo, capa e foto sao URLs coladas a mao, sem
 * validacao de esquema. Estes testes fixam o que o servidor passa a garantir
 * quando o arquivo passa a ser dele — e, principalmente, o que ele recusa.
 */
describe('chave de armazenamento de midia', () => {
  it('carimba tenant e filial no caminho, sempre', () => {
    const key = buildStorageKey({
      scope: TENANT_A,
      kind: 'STORE_LOGO',
      contentType: 'image/png',
      randomId: RANDOM,
    });

    expect(key).toBe(
      `tenants/tenant-aaa/branches/branch-1/store_logo/${RANDOM}.png`,
    );
    expect(key.startsWith(storageKeyPrefix(TENANT_A))).toBe(true);
  });

  it('impede que uma loja sobrescreva o arquivo de outra', () => {
    // A MESMA logo, o MESMO nome de arquivo aleatorio, dois inquilinos: se o
    // prefixo nao fosse obrigatorio, o segundo PUT apagaria a imagem do
    // primeiro e a loja A passaria a exibir a marca da loja B.
    const argumentos = {
      kind: 'STORE_LOGO',
      contentType: 'image/png',
      randomId: RANDOM,
    } as const;

    const keyA = buildStorageKey({ scope: TENANT_A, ...argumentos });
    const keyB = buildStorageKey({ scope: TENANT_B, ...argumentos });

    expect(keyA).not.toBe(keyB);
    expect(keyA.startsWith(storageKeyPrefix(TENANT_B))).toBe(false);
    expect(keyB.startsWith(storageKeyPrefix(TENANT_A))).toBe(false);
  });

  it('recusa confirmar a chave do vizinho', () => {
    // O confirm recebe a chave de volta pelo corpo. Sem esta guarda, o dono da
    // loja A gravaria na propria tabela uma URL do arquivo da loja B — e o
    // descarte de orfao passaria a apagar objeto alheio.
    const keyB = buildStorageKey({
      scope: TENANT_B,
      kind: 'PRODUCT_PHOTO',
      contentType: 'image/webp',
      randomId: RANDOM,
    });

    expect(codeOf(() => assertStorageKeyBelongsTo(keyB, TENANT_A))).toBe(
      MEDIA_ERROR.SCOPE_INVALID,
    );
    expect(assertStorageKeyBelongsTo(keyB, TENANT_B)).toBe(keyB);
  });

  it('recusa travessia de caminho mesmo debaixo do prefixo certo', () => {
    const traicoeira = `${storageKeyPrefix(TENANT_A)}../../tenant-bbb/logo.png`;

    expect(codeOf(() => assertStorageKeyBelongsTo(traicoeira, TENANT_A))).toBe(
      MEDIA_ERROR.SCOPE_INVALID,
    );
  });

  it('recusa identificador de escopo que nao e um segmento seguro', () => {
    // Hoje tenantId vem do JWT e e um uuid. A guarda existe para o dia em que
    // a fonte do escopo mudar: um `../` ali levaria a chave para fora do
    // inquilino, que e a unica coisa que separa uma loja da outra no bucket.
    for (const invalido of ['../evil', 'tenant/../outro', '', 'a b']) {
      expect(
        codeOf(() =>
          assertMediaScope({ tenantId: invalido, branchId: 'branch-1' }),
        ),
      ).toBe(MEDIA_ERROR.SCOPE_INVALID);
    }
  });

  it('da um nome diferente a cada envio', () => {
    // Sem sufixo aleatorio, trocar a foto do mesmo produto sobrescreveria a
    // anterior e todo cache/CDN continuaria servindo a imagem velha.
    const primeiro = buildStorageKey({
      scope: TENANT_A,
      kind: 'PRODUCT_PHOTO',
      contentType: 'image/jpeg',
      randomId: 'a'.repeat(32),
    });
    const segundo = buildStorageKey({
      scope: TENANT_A,
      kind: 'PRODUCT_PHOTO',
      contentType: 'image/jpeg',
      randomId: 'b'.repeat(32),
    });

    expect(primeiro).not.toBe(segundo);
  });
});

describe('allowlist de tipo de imagem', () => {
  it('aceita os quatro formatos de bitmap', () => {
    for (const tipo of [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/avif',
    ]) {
      expect(assertMediaContentType(tipo)).toBe(tipo);
    }
  });

  it('normaliza parametro e caixa antes de comparar', () => {
    expect(assertMediaContentType('IMAGE/JPEG; charset=binary')).toBe(
      'image/jpeg',
    );
  });

  it('recusa SVG e HTML — o bucket e servido por um dominio publico', () => {
    // Um `image/svg+xml` e um documento XML com `<script>`; um `text/html`
    // hospedado no dominio do CDN executa NA ORIGEM dele. Nenhum dos dois e
    // uma foto de prato.
    for (const tipo of [
      'image/svg+xml',
      'text/html',
      'application/octet-stream',
      'image/gif',
      undefined,
      null,
      42,
    ]) {
      expect(codeOf(() => assertMediaContentType(tipo))).toBe(
        MEDIA_ERROR.CONTENT_TYPE_REJECTED,
      );
    }
  });
});

describe('teto de tamanho', () => {
  it('aceita um arquivo dentro do limite do uso', () => {
    expect(assertMediaByteSize(500_000, 'STORE_LOGO')).toBe(500_000);
  });

  it('recusa acima do teto do uso, e o teto da logo e menor que o da capa', () => {
    // Uma logo de 6 MB nao e uma logo: e um upload errado que vai custar banda
    // em toda abertura do cardapio.
    const acimaDaLogo = MEDIA_KIND_LIMITS.STORE_LOGO.maxBytes + 1;

    expect(codeOf(() => assertMediaByteSize(acimaDaLogo, 'STORE_LOGO'))).toBe(
      MEDIA_ERROR.TOO_LARGE,
    );
    // Contraprova: o mesmo numero cabe na CAPA, entao o teste acima mede o
    // limite por uso e nao um limite global qualquer.
    expect(assertMediaByteSize(acimaDaLogo, 'STORE_COVER')).toBe(acimaDaLogo);
  });

  it('recusa tamanho ausente, zero, negativo ou fracionario', () => {
    for (const invalido of [undefined, null, 0, -1, 1.5, '1000', NaN]) {
      expect(codeOf(() => assertMediaByteSize(invalido, 'PRODUCT_PHOTO'))).toBe(
        MEDIA_ERROR.TOO_LARGE,
      );
    }
  });
});

describe('uso declarado', () => {
  it('aceita apenas os quatro usos do enum', () => {
    for (const uso of [
      'STORE_LOGO',
      'STORE_COVER',
      'PRODUCT_PHOTO',
      'PRODUCT_VIDEO',
    ]) {
      expect(assertMediaKind(uso)).toBe(uso);
    }
  });

  it('recusa qualquer outro', () => {
    for (const uso of ['BANNER', 'store_logo', '', undefined, 7]) {
      expect(codeOf(() => assertMediaKind(uso))).toBe(MEDIA_ERROR.KIND_INVALID);
    }
  });
});

describe('product media boundaries', () => {
  it('allows video only for PRODUCT_VIDEO, keeping images for other kinds', () => {
    expect(assertMediaContentType('video/mp4', 'PRODUCT_VIDEO')).toBe(
      'video/mp4',
    );
    expect(assertMediaContentType('video/webm', 'PRODUCT_VIDEO')).toBe(
      'video/webm',
    );
    for (const kind of [
      'PRODUCT_PHOTO',
      'STORE_LOGO',
      'STORE_COVER',
    ] as const) {
      expect(() => assertMediaContentType('video/mp4', kind)).toThrow(
        MediaStorageError,
      );
    }
    expect(() => assertMediaContentType('image/png', 'PRODUCT_VIDEO')).toThrow(
      MediaStorageError,
    );
  });

  it('does not increase the photo limit while allowing a 50MiB video', () => {
    expect(assertMediaByteSize(50 * 1024 * 1024, 'PRODUCT_VIDEO')).toBe(
      50 * 1024 * 1024,
    );
    expect(() =>
      assertMediaByteSize(50 * 1024 * 1024 + 1, 'PRODUCT_VIDEO'),
    ).toThrow(MediaStorageError);
    expect(() =>
      assertMediaByteSize(4 * 1024 * 1024 + 1, 'PRODUCT_PHOTO'),
    ).toThrow(MediaStorageError);
  });

  it('binds the confirmation kind and rejects arbitrary same-branch paths', () => {
    const key = buildStorageKey({
      scope: TENANT_A,
      kind: 'STORE_LOGO',
      contentType: 'image/png',
      randomId: RANDOM,
    });
    expect(() =>
      assertStorageKeyBelongsTo(key, TENANT_A, 'PRODUCT_PHOTO'),
    ).toThrow(MediaStorageError);
    for (const suffix of [
      'product_photo/mine.png',
      'product_photo/a.png?ignored',
      'product_photo/x/foto.png',
    ]) {
      expect(() =>
        assertStorageKeyBelongsTo(
          storageKeyPrefix(TENANT_A) + suffix,
          TENANT_A,
        ),
      ).toThrow(MediaStorageError);
    }
  });
});

describe('URL publica', () => {
  it('exige https', () => {
    // Numa pagina https o navegador BLOQUEIA a imagem em http como mixed
    // content: a foto some sem nenhum erro aparecer no servidor.
    expect(
      codeOf(() => assertHttpsUrl('http://cdn.exemplo/x.png', 'base')),
    ).toBe(MEDIA_ERROR.PUBLIC_URL_INSECURE);
    expect(assertHttpsUrl('https://cdn.exemplo/x.png', 'base')).toBe(
      'https://cdn.exemplo/x.png',
    );
  });

  it('recusa base publica em http ao montar a URL do objeto', () => {
    expect(
      codeOf(() => joinPublicUrl('http://cdn.exemplo', 'tenants/a/b.png')),
    ).toBe(MEDIA_ERROR.PUBLIC_URL_INSECURE);
  });

  it('monta a URL com ou sem barra final na configuracao', () => {
    const esperado = 'https://cdn.exemplo/tenants/a/logo.png';

    expect(joinPublicUrl('https://cdn.exemplo', 'tenants/a/logo.png')).toBe(
      esperado,
    );
    expect(joinPublicUrl('https://cdn.exemplo/', 'tenants/a/logo.png')).toBe(
      esperado,
    );
  });
});
