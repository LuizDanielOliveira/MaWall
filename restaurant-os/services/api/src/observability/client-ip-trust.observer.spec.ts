import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ClientIpTrustObserver } from './client-ip-trust.observer';

/**
 * c3 (onda R1): "a API esta vendo o IP de verdade do cliente?" e MEDIDO pelas
 * classes que o log de acesso ja calcula, nunca lido da env.
 */
describe('ClientIpTrustObserver (c3)', () => {
  const T0 = Date.UTC(2026, 9, 2, 12, 0, 0);

  it('sem amostra suficiente: nao confia (o painel diz "ainda medindo")', () => {
    const observer = new ClientIpTrustObserver();
    expect(observer.trusted(T0)).toBe(false);
    observer.observe('public', T0);
    observer.observe('public', T0);
    expect(observer.snapshot(T0)).toMatchObject({ samples: 2, trusted: false });
    observer.observe('public', T0);
    expect(observer.trusted(T0)).toBe(true);
  });

  it('o proxy da Railway no lugar do cliente (classe private) derruba a confianca', () => {
    const observer = new ClientIpTrustObserver();
    for (let i = 0; i < 10; i += 1) observer.observe('private', T0);
    expect(observer.snapshot(T0)).toMatchObject({
      samples: 10,
      publicShare: 0,
      trusted: false,
    });
  });

  it('a ponte da loja e servicos irmaos (privados) cabem nos 20% de folga', () => {
    const observer = new ClientIpTrustObserver();
    for (let i = 0; i < 8; i += 1) observer.observe('public', T0);
    for (let i = 0; i < 2; i += 1) observer.observe('private', T0);
    expect(observer.trusted(T0)).toBe(true);
    observer.observe('private', T0);
    expect(observer.trusted(T0)).toBe(false);
  });

  it('UM endereco de documentacao na janela reprova: a borda repassa o XFF do cliente', () => {
    const observer = new ClientIpTrustObserver();
    for (let i = 0; i < 100; i += 1) observer.observe('public', T0);
    observer.observe('documentation', T0);
    expect(observer.snapshot(T0)).toMatchObject({
      documentation: 1,
      trusted: false,
    });
  });

  it('a janela das CONTAGENS e de 60 minutos: o que passou dela some', () => {
    const observer = new ClientIpTrustObserver();
    for (let i = 0; i < 5; i += 1) observer.observe('private', T0);
    for (let i = 0; i < 5; i += 1) observer.observe('public', T0 + 30 * 60_000);
    expect(observer.trusted(T0 + 30 * 60_000)).toBe(false);
    expect(observer.trusted(T0 + 61 * 60_000)).toBe(true);
    expect(observer.snapshot(T0 + 200 * 60_000)).toMatchObject({
      samples: 0,
      trusted: false,
    });
  });

  it('m5: a contraprova de DOCUMENTACAO reprova por 24 h, mesmo fora da janela', () => {
    const observer = new ClientIpTrustObserver();
    observer.observe('documentation', T0);
    const depois = (minutes: number) => T0 + minutes * 60_000;
    // Uma hora depois a amostra saiu da janela, e a confianca NAO volta.
    for (let i = 0; i < 20; i += 1) observer.observe('public', depois(61));
    expect(observer.snapshot(depois(61))).toMatchObject({
      documentation: 0,
      trusted: false,
    });
    // Passadas 24 h sem contraprova nova, as amostras publicas voltam a valer.
    for (let i = 0; i < 20; i += 1)
      observer.observe('public', depois(24 * 60 + 1));
    expect(observer.trusted(depois(24 * 60 + 1))).toBe(true);
  });

  it('m5: SO TEXTO — nenhum controle le o sinal; so o painel e o proprio observador', () => {
    // Quem pode citar o sinal: o observador, quem o alimenta (o log de acesso),
    // o modulo que o registra e o servico do painel que o devolve como frase.
    // Um teto, uma recusa ou um captcha que passasse a decidir por ele faria de
    // "ausencia de contraprova" um controle — e este teste fica vermelho.
    const allowed = new Set([
      'observability/client-ip-trust.observer.ts',
      'observability/client-ip-trust.observer.spec.ts',
      'observability/http-observability.interceptor.ts',
      'observability/observability.module.ts',
      'public-store/storefront-admin.service.ts',
    ]);
    const root = join(__dirname, '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.ts')) files.push(path);
      }
    };
    walk(root);
    const readers = files
      .filter((file) =>
        /ClientIpTrustObserver|clientIpTrust\b|\.trusted\(/.test(
          readFileSync(file, 'utf8'),
        ),
      )
      .map((file) => relative(root, file).split('\\').join('/'))
      .filter((file) => !file.endsWith('.spec.ts') || allowed.has(file));
    expect(readers.filter((file) => !allowed.has(file))).toEqual([]);
  });
});
