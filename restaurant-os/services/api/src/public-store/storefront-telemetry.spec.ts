import { Logger } from '@nestjs/common';
import { validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { SafeStructuredLogger } from '../observability/structured-logger';
import {
  STOREFRONT_FUNNEL_RUNGS,
  StorefrontBeaconDto,
  readTrafficOrigin,
} from './dto/storefront-beacon.dto';
import { StorefrontTelemetryService } from './storefront-telemetry.service';

/**
 * A PROVA DE QUE NADA DO CLIENTE ATRAVESSA.
 *
 * Este spec nao inspeciona o objeto que o servico monta — ele deixa a linha
 * atravessar o `SafeStructuredLogger` DE VERDADE e le o JSON que sairia no
 * `stdout` da Railway. E a unica forma de prova que continua valendo se alguem
 * renomear um campo amanha: um nome fora do allowlist do logger vira
 * `<campo>Fingerprint`, e a asserção sobre o nome esperado quebra.
 *
 * O caso montado e o pior possivel: identificadores reais de tenant e filial, e
 * um corpo forjado a mao com telefone, nome e slug nos campos de texto — que e
 * o que um atacante mandaria, ja que esta rota e anonima e o corpo dela nunca e
 * autoridade sobre si mesmo.
 */

const ESCOPO = { tenantId: 'tenant-real-1', branchId: 'branch-real-1' };

/** Roda o corpo com o logger da casa no lugar do da Nest, e devolve as linhas. */
function linhasDoLogger(body: (service: StorefrontTelemetryService) => void) {
  const linhas: string[] = [];
  const anterior = process.env.LOG_PSEUDONYM_KEY;
  process.env.LOG_PSEUDONYM_KEY = 'x'.repeat(48);
  Logger.overrideLogger(
    new SafeStructuredLogger({ write: (linha) => linhas.push(linha) }),
  );
  try {
    body(new StorefrontTelemetryService());
  } finally {
    Logger.overrideLogger(false);
    if (anterior === undefined) delete process.env.LOG_PSEUDONYM_KEY;
    else process.env.LOG_PSEUDONYM_KEY = anterior;
  }
  return linhas.map((linha) => JSON.parse(linha) as Record<string, unknown>);
}

describe('StorefrontTelemetryService', () => {
  it('registra o erro do cliente sem id de tenant, filial ou qualquer PII', () => {
    const [registro] = linhasDoLogger((service) =>
      service.observeClientError({
        ...ESCOPO,
        beacon: {
          surface: 'checkout',
          failureType: 'TypeError',
          routeClass: '/pedir/:slug/p/:token',
          releaseSha: 'a'.repeat(40),
          fingerprint: 'deadbeef',
        },
      }),
    );

    expect(registro.event).toBe('storefront_client_error');
    expect(registro.level).toBe('error');
    // Os campos do allowlist chegam INTEIROS — se um deles virasse
    // `...Fingerprint`, o dono leria hash no lugar do diagnostico.
    expect(registro.component).toBe('checkout');
    expect(registro.errorType).toBe('TypeError');
    expect(registro.route).toBe('/pedir/:slug/p/:token');
    expect(registro.errorFingerprint).toBe('deadbeef');
    expect(registro.commit).toBe('a'.repeat(40));

    // Os identificadores viram pseudonimo HMAC, e o id bruto nao sobrevive.
    expect(registro.tenantId).toBeUndefined();
    expect(registro.branchId).toBeUndefined();
    expect(registro.tenantRef).toMatch(/^[0-9a-f]{24}$/);
    expect(registro.branchRef).toMatch(/^[0-9a-f]{24}$/);

    const serializado = JSON.stringify(registro);
    for (const cru of ['tenant-real-1', 'branch-real-1']) {
      expect(serializado).not.toContain(cru);
    }
  });

  it('registra o degrau do funil e a origem do trafego, so isso', () => {
    const registros = linhasDoLogger((service) => {
      service.observeFunnelRung({ ...ESCOPO, rung: 'checkout' });
      service.observeEntryOrigin({ ...ESCOPO, origin: 'social' });
    });

    expect(registros[0].event).toBe('storefront_funnel_rung');
    expect(registros[0].stage).toBe('checkout');
    expect(registros[1].event).toBe('storefront_entry_origin');
    expect(registros[1].kind).toBe('social');

    /*
     * A LISTA FECHADA DO QUE SAI. Um campo novo aqui e uma decisao de
     * privacidade, e precisa quebrar este teste antes de chegar na rua.
     */
    for (const registro of registros) {
      expect(Object.keys(registro).sort()).toEqual(
        expect.arrayContaining(['branchRef', 'event', 'tenantRef']),
      );
      expect(Object.keys(registro)).not.toContain('ip');
      expect(Object.keys(registro)).not.toContain('userAgent');
      expect(Object.keys(registro)).not.toContain('referrer');
    }
  });

  it('nao deixa a loja cair quando o proprio log falha', () => {
    Logger.overrideLogger({
      log: () => {
        throw new Error('stdout fechado');
      },
      error: () => {
        throw new Error('stderr fechado');
      },
      warn: () => undefined,
      debug: () => undefined,
      verbose: () => undefined,
    });
    const service = new StorefrontTelemetryService();
    try {
      expect(() =>
        service.observeFunnelRung({ ...ESCOPO, rung: 'cart' }),
      ).not.toThrow();
      expect(() =>
        service.observeEntryOrigin({ ...ESCOPO, origin: 'direct' }),
      ).not.toThrow();
      expect(() =>
        service.observeClientError({
          ...ESCOPO,
          beacon: {
            surface: 'menu',
            failureType: 'Error',
            routeClass: '/',
            releaseSha: 'local',
            fingerprint: '00000000',
          },
        }),
      ).not.toThrow();
    } finally {
      Logger.overrideLogger(false);
    }
  });
});

describe('StorefrontBeaconDto', () => {
  const valida = (corpo: unknown) =>
    validateSync(plainToInstance(StorefrontBeaconDto, corpo), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

  it('aceita os dois sinais na forma que o navegador emite', () => {
    expect(valida({ version: 1, kind: 'funnel', rung: 'cart' })).toHaveLength(
      0,
    );
    expect(
      valida({
        version: 1,
        kind: 'error',
        surface: 'public-application',
        failureType: 'TypeError',
        routeClass: '/pedir/:slug',
        releaseSha: 'local',
        fingerprint: '1a2b3c4d',
      }),
    ).toHaveLength(0);
  });

  it('recusa texto livre em TODO campo de erro', () => {
    /*
     * Cada linha aqui e um vazamento que o DTO precisa impedir por FORMA, e nao
     * por confianca no cliente: o corpo de uma rota anonima e escrito por quem
     * quiser. Mensagem com telefone, stack com caminho de arquivo, o slug real
     * da loja e o bearer do acompanhamento no lugar da classe de rota.
     */
    const base = {
      version: 1,
      kind: 'error',
      surface: 'menu',
      failureType: 'TypeError',
      routeClass: '/pedir/:slug',
      releaseSha: 'local',
      fingerprint: '1a2b3c4d',
    };
    const vazamentos = [
      { surface: 'cliente Joana, telefone 11999999999' },
      { failureType: 'Error: falhou ao cobrar joana@example.invalid' },
      { routeClass: '/pedir/restaurante-do-ze/p/bearer-secreto' },
      { routeClass: '/pedir/restaurante-do-ze' },
      { routeClass: '/pedir/:slug?cpf=12345678900' },
      { surface: 'Bh8kQvT2mXwLpR7nZaCdEfGhIjKlMnOpQrStUvW' },
      { releaseSha: 'rua das flores 123' },
      { fingerprint: 'nao-e-hash' },
    ];
    for (const vazamento of vazamentos) {
      expect(valida({ ...base, ...vazamento })).not.toHaveLength(0);
    }
  });

  it('recusa campo nao declarado — a porta por onde PII entraria de carona', () => {
    expect(
      valida({
        version: 1,
        kind: 'funnel',
        rung: 'cart',
        phone: '11999999999',
      }),
    ).not.toHaveLength(0);
    expect(
      valida({
        version: 1,
        kind: 'funnel',
        rung: 'cart',
        referrer: 'https://x',
      }),
    ).not.toHaveLength(0);
  });

  it('o funil so aceita os TRES degraus do meio', () => {
    expect(STOREFRONT_FUNNEL_RUNGS).toEqual(['cart', 'checkout', 'address']);
    /*
     * `done` e `menu` recusados de proposito. O pedido enviado ja e contado a
     * partir da tabela de tickets e a visita ja e contada ao servir o cabecalho:
     * aceitar um deles por corpo anonimo criaria uma segunda verdade sobre um
     * numero que o dono confere contra a caixa de entrada.
     */
    for (const forjado of ['done', 'menu', 'orders', '__proto__']) {
      expect(
        valida({ version: 1, kind: 'funnel', rung: forjado }),
      ).not.toHaveLength(0);
    }
  });

  it('a versao do formato e obrigatoria', () => {
    expect(valida({ kind: 'funnel', rung: 'cart' })).not.toHaveLength(0);
    expect(
      valida({ version: 2, kind: 'funnel', rung: 'cart' }),
    ).not.toHaveLength(0);
  });
});

describe('readTrafficOrigin', () => {
  it('devolve as seis palavras e recusa o resto', () => {
    for (const palavra of [
      'direct',
      'internal',
      'search',
      'social',
      'messaging',
      'other',
    ]) {
      expect(readTrafficOrigin(palavra)).toBe(palavra);
    }
  });

  it('devolve null para qualquer coisa fora do vocabulario', () => {
    /*
     * O caso que importa: alguem colando a URL de referencia inteira na query.
     * `null` significa "nao registra" — e nao "registra como outro" —, porque
     * um valor forjado nao e um dado sobre de onde o cliente veio.
     */
    for (const forjado of [
      'https://www.google.com/search?q=remedio+para+depressao',
      'instagram.com',
      '__proto__',
      'constructor',
      '',
      undefined,
      null,
      42,
      { toString: () => 'social' },
    ]) {
      expect(readTrafficOrigin(forjado)).toBeNull();
    }
  });
});
