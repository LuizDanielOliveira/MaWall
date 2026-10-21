import { resolveCaptchaSetup } from '../antifraud/captcha.config';
import {
  PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_CODE,
  RELEASE_CAPABILITY_KEYS,
  captchaActiveFor,
  allowsDeferredCardMachineIntegration,
  customerLoginPrerequisitesMet,
  releaseCapabilityIssues,
  resolveReleaseCapabilities,
  resolveReleaseCapabilitiesFrom,
  servesAnonymousRoutes,
} from './release-capabilities';

const explicitOff = Object.fromEntries(
  RELEASE_CAPABILITY_KEYS.map((key) => [
    key,
    key === 'AI_MODE' ? 'off' : 'false',
  ]),
);

/*
 * DOIS TRILHOS DE DINHEIRO JA SAIRAM DA PAREDE DE CATALOGO — UM valor por
 * trilho, para a reversao ser barata.
 *
 * PUBLIC_PIX_ONLINE saiu de BETA_BLOCKED_CONDITIONAL_CAPABILITIES em
 * 25/08/2026, como canario com criterio de reversao: se a conciliacao D+1 nao
 * vier ou nao bater, a entrada volta.
 *
 * PUBLIC_CARD_ONLINE saiu em 26/08/2026, e o motivo tem outra forma. BLK-CARD-001
 * sempre foi `BLOCKED_EXTERNAL_CONTRACT` com dono Owner/Payments/Legal, nunca
 * `NOT_CERTIFIED`: a acao registrada era "aprovar provider/modelo, KYC, 3DS,
 * antifraude e escopo PCI". Nenhum teste fecha um bloqueio desses — o proprio
 * comentario da entrada dizia isso com todas as letras. O que o fecha e a
 * assinatura de quem o bloqueio nomeava como dono, e ela foi dada. O criterio
 * de reversao tambem foi escrito ANTES, em
 * docs/releases/cartao-online-decisao-do-dono-2026-08-26.md.
 *
 * O porque de cada saida esta em release-capabilities.ts. Se qualquer um dos
 * dois precisar voltar, a entrada volta LA — e AQUI so o booleano
 * correspondente e as linhas de arrayContaining que ele governa mudam junto.
 *
 * "BARATA" É DENTRO DESTE ARQUIVO, E O NÚMERO INTEIRO É OUTRO. A reversao
 * completa toca OITO arquivos, e escrever so o pedaco local seria subestimar
 * um trabalho que alguem pode precisar fazer com pressa, de madrugada, com
 * relogio de 24h correndo:
 *   1. config/release-capabilities.ts        (a entrada volta)
 *   2. config/release-capabilities.spec.ts   (este arquivo)
 *   3. config/production-deploy-preflight.spec.ts
 *   4. public-store/public-store.controller.contract.spec.ts
 *   5. scripts/lib/release-candidate.mjs     (BETA_PROFILE e o mapa reversivel)
 *   6. scripts/tests/release-candidate.test.mjs
 *   7. docs/releases/rel-00-beta-candidate.json
 *   8. docs/releases/rel-01-rehearsal.template.json
 * A lista valeu para o Pix em 25/08 e valeu de novo para o cartao em 26/08, sem
 * um ponto a mais nem a menos — e essa e a evidencia de que ela esta certa.
 * Alem dela, `config/rel-sha-001-release-identity.spec.ts` e
 * `scripts/tests/release-rehearsal.test.mjs` precisam de um alvo ainda proibido
 * para o caso negativo deles; hoje esse alvo e TERMINAL_PAYMENTS.
 *
 * O kill-switch RÁPIDO nao e nenhum desses: e `PUBLIC_PIX_ONLINE=false` ou
 * `PUBLIC_CARD_ONLINE=false` na env de producao, que por desenho NAO invalida a
 * evidencia de release (ver BETA_PROFILE_CANARY_REVERSIBLE). Estes oito sao a
 * reversao DEFINITIVA, que vem depois e sem pressa.
 *
 * A MAQUININHA NAO ANDOU JUNTO. TERMINAL_PAYMENTS continua atras de
 * BLK-TEF-001 (`BLOCKED_HARDWARE`) e e a unica parede de dinheiro de pe neste
 * catalogo. Varios casos abaixo carregam TERMINAL_PAYMENTS ligado justamente
 * para que a saida de um trilho nunca arraste o outro em silencio.
 *
 * Nenhuma outra prova deste arquivo depende do estado desses dois. Em especial,
 * o fail-closed com env vazia continua exigindo false: ausencia de configuracao
 * nunca liga dinheiro, com ou sem parede de catalogo.
 */
const PIX_CANARIO_LIGADO = true;
const CARTAO_LIBERADO = true;

describe('release capabilities', () => {
  it('falha fechado para toda capacidade arriscada ausente', () => {
    expect(resolveReleaseCapabilities({})).toEqual({
      PUBLIC_STOREFRONT: false,
      PUBLIC_PICKUP: false,
      PUBLIC_DELIVERY: false,
      PUBLIC_PIX_ONLINE: false,
      PUBLIC_CARD_ONLINE: false,
      TERMINAL_PAYMENTS: false,
      TERMINAL_ORDERS: false,
      PUBLIC_VOUCHER_ON_DELIVERY: false,
      AI_MODE: 'off',
      IFOOD_ENABLED: false,
      IFOOD_ORDERS_ENABLED: false,
      IFOOD_MANAGEMENT_ENABLED: false,
      INTEGRATION_WRITES_ENABLED: false,
      IMPERSONATION_ENABLED: false,
      SELF_SERVICE_ONBOARDING: false,
      DELIVERY_ENABLED: false,
      PUBLIC_COUPON: false,
      PUBLIC_ADDRESS_MAP: false,
      COURIER_LINK: false,
      PUBLIC_CUSTOMER_LOGIN: false,
      PUBLIC_CUSTOMER_PASSWORD_LOGIN: false,
      PUBLIC_TABLE: false,
    });
  });

  describe('Loja App v5: a conta do cliente e a mesa pelo QR (29/09/2026)', () => {
    const storefront = {
      ...explicitOff,
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
    };
    const captchaAtivo = {
      PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
      PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'segredo-do-siteverify',
      PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'chave-publica-do-widget',
      PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'loja.example.com',
    };
    const canalReal = {
      CUSTOMER_OTP_CHANNEL: 'whatsapp',
      MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:bsp-whatsapp',
    };

    it('nasce fechado e cascateia do storefront, como toda superficie do link', () => {
      for (const capability of [
        'PUBLIC_CUSTOMER_LOGIN',
        'PUBLIC_TABLE',
      ] as const) {
        expect(
          resolveReleaseCapabilities({
            ...explicitOff,
            ...captchaAtivo,
            ...canalReal,
            [capability]: 'true',
          })[capability],
        ).toBe(false);
        expect(
          releaseCapabilityIssues({ ...explicitOff, [capability]: 'true' }),
        ).toEqual(
          expect.arrayContaining([
            { code: 'PUBLIC_STOREFRONT_REQUIRED', name: capability },
          ]),
        );
      }
    });

    it('a mesa pelo QR e decisao do dono: liga com o storefront, inclusive em producao', () => {
      const ligado = { ...storefront, PUBLIC_TABLE: 'true' };
      expect(resolveReleaseCapabilities(ligado)).toMatchObject({
        PUBLIC_TABLE: true,
        PUBLIC_CUSTOMER_LOGIN: false,
      });
      expect(releaseCapabilityIssues(ligado)).toEqual([]);
      expect(
        resolveReleaseCapabilities({ ...ligado, NODE_ENV: 'production' }),
      ).toMatchObject({ PUBLIC_TABLE: true });
    });

    it('o login so resolve true com captcha ATIVO, canal REAL e credencial do COFRE', () => {
      const pedido = { ...storefront, PUBLIC_CUSTOMER_LOGIN: 'true' };

      // Tudo em ordem: liga, sem contradicao, tambem em producao (nao e
      // parede de certificacao, e decisao do dono com as tres chaves).
      const completo = { ...pedido, ...captchaAtivo, ...canalReal };
      expect(customerLoginPrerequisitesMet(completo)).toBe(true);
      expect(
        resolveReleaseCapabilitiesFrom(
          (key) => completo[key as keyof typeof completo],
        ),
      ).toEqual(resolveReleaseCapabilities(completo));
      expect(resolveReleaseCapabilities(completo)).toMatchObject({
        PUBLIC_CUSTOMER_LOGIN: true,
      });
      expect(releaseCapabilityIssues(completo)).toEqual([]);
      expect(
        resolveReleaseCapabilities({ ...completo, NODE_ENV: 'production' }),
      ).toMatchObject({ PUBLIC_CUSTOMER_LOGIN: true });
      expect(
        resolveReleaseCapabilities({
          ...completo,
          CUSTOMER_OTP_CHANNEL: 'sms',
          MESSAGING_PROVIDER_SECRET_REF: 'scoped:v2:sms-provider',
          MESSAGING_TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
          MESSAGING_TWILIO_API_KEY_SID: `SK${'b'.repeat(32)}`,
          MESSAGING_TWILIO_FROM: '+15005550006',
        }),
      ).toMatchObject({ PUBLIC_CUSTOMER_LOGIN: true });

      // Cada chave que falta derruba a capacidade E vira contradicao nomeada
      // no preflight — nunca um `false` silencioso com `true` na Railway.
      const faltando: Array<[string, Record<string, unknown>]> = [
        [
          'sms sem remetente e chave',
          { ...completo, CUSTOMER_OTP_CHANNEL: 'sms' },
        ],
        ['sem captcha', { ...pedido, ...canalReal }],
        [
          'captcha pela metade',
          {
            ...pedido,
            ...canalReal,
            PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
          },
        ],
        [
          'provedor de captcha invalido',
          {
            ...pedido,
            ...canalReal,
            ...captchaAtivo,
            PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'hcaptcha',
          },
        ],
        ['sem canal', { ...pedido, ...captchaAtivo }],
        [
          'canal fake',
          {
            ...pedido,
            ...captchaAtivo,
            ...canalReal,
            CUSTOMER_OTP_CHANNEL: 'fake',
          },
        ],
        [
          'canal noop',
          {
            ...pedido,
            ...captchaAtivo,
            ...canalReal,
            CUSTOMER_OTP_CHANNEL: 'noop',
          },
        ],
        [
          'credencial crua em vez de referencia do cofre',
          {
            ...pedido,
            ...captchaAtivo,
            ...canalReal,
            MESSAGING_PROVIDER_SECRET_REF: 'EAAG-token-cru-do-meta',
          },
        ],
        [
          'referencia env: em vez de sealed:/scoped:',
          {
            ...pedido,
            ...captchaAtivo,
            ...canalReal,
            MESSAGING_PROVIDER_SECRET_REF: 'env:WHATSAPP_TOKEN',
          },
        ],
      ];
      for (const [caso, values] of faltando) {
        expect(customerLoginPrerequisitesMet(values)).toBe(false);
        expect(resolveReleaseCapabilities(values).PUBLIC_CUSTOMER_LOGIN).toBe(
          false,
        );
        expect(releaseCapabilityIssues(values)).toEqual([
          {
            code: PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_CODE,
            name: 'PUBLIC_CUSTOMER_LOGIN',
          },
        ]);
        expect(caso).toBeTruthy();
      }
    });

    it('"captcha ativo" aqui e "captcha ativo" no CaptchaService: a mesma resposta em toda combinacao', () => {
      // release-capabilities.ts nao pode importar captcha.config.ts (o ensaio
      // de release o transpila sozinho numa sandbox sem `require`), entao a
      // regra e copiada — e esta matriz e o que impede a copia de divergir.
      const valores = ['', '   ', 'turnstile', 'recaptcha', 'hcaptcha', 'x'];
      for (const provider of [undefined, ...valores]) {
        for (const secret of [undefined, '', 'segredo-do-siteverify']) {
          for (const siteKey of [
            undefined,
            '',
            'chave-publica',
            'public.key',
            'a'.repeat(201),
          ]) {
            for (const hostnames of [
              undefined,
              '',
              'loja.example.com',
              'localhost, LOJA.example.com',
              '*.example.com',
              'https://loja.example.com',
              'loja.example.com:443',
              'a'.repeat(64) + '.com',
              Array(101).fill('loja.example.com').join(','),
            ]) {
              const env = {
                PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: provider,
                PUBLIC_CHECKOUT_CAPTCHA_SECRET: secret,
                PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: siteKey,
                PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: hostnames,
              };
              const esperado =
                resolveCaptchaSetup((key) => env[key as keyof typeof env])
                  .status === 'on';
              expect(captchaActiveFor(env)).toBe(esperado);
            }
          }
        }
      }
    });

    it('com a env em false nada e cobrado, mesmo com captcha e canal prontos', () => {
      const pronto = { ...storefront, ...captchaAtivo, ...canalReal };
      expect(resolveReleaseCapabilities(pronto)).toMatchObject({
        PUBLIC_CUSTOMER_LOGIN: false,
        PUBLIC_TABLE: false,
      });
      expect(releaseCapabilityIssues(pronto)).toEqual([]);
    });

    it('a contradicao do login e cobrada SO no processo que serve a rota — matriz papel x pre-requisitos (M3)', () => {
      // O inventario exige a CHAVE nos cinco servicos; o captcha e o canal
      // so existem na API. Sem esta regra, `PUBLIC_CUSTOMER_LOGIN=true`
      // derrubaria o deploy dos quatro workers (o vermelho de 18/09).
      const pedido = { ...storefront, PUBLIC_CUSTOMER_LOGIN: 'true' };
      const semCaptcha = { ...pedido, ...canalReal };
      const completo = { ...pedido, ...captchaAtivo, ...canalReal };
      const contradicao = {
        code: PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_CODE,
        name: 'PUBLIC_CUSTOMER_LOGIN',
      };

      // Quem serve HTTP anonimo — e quem nao declara papel, ou declara um
      // desconhecido, e tratado como se servisse (fail-closed no papel).
      for (const role of [undefined, '', 'api', 'worker-critical', ' api ']) {
        const values = { ...semCaptcha, FLEET_PROCESS_ROLE: role };
        expect({ role, serves: servesAnonymousRoutes(values) }).toEqual({
          role,
          serves: true,
        });
        expect(releaseCapabilityIssues(values)).toEqual([contradicao]);
        expect(resolveReleaseCapabilities(values).PUBLIC_CUSTOMER_LOGIN).toBe(
          false,
        );
        // Com os pre-requisitos, nada e cobrado em nenhum papel.
        expect(
          releaseCapabilityIssues({ ...completo, FLEET_PROCESS_ROLE: role }),
        ).toEqual([]);
      }

      // Os quatro papeis que nao servem rota anonima: a resolucao continua
      // fail-closed (false), mas o preflight NAO acusa contradicao.
      for (const role of ['critical', 'outbound', 'analytics', 'kafka']) {
        const values = { ...semCaptcha, FLEET_PROCESS_ROLE: role };
        expect({ role, serves: servesAnonymousRoutes(values) }).toEqual({
          role,
          serves: false,
        });
        expect(releaseCapabilityIssues(values)).toEqual([]);
        expect(resolveReleaseCapabilities(values).PUBLIC_CUSTOMER_LOGIN).toBe(
          false,
        );
        expect(
          resolveReleaseCapabilities({ ...values, NODE_ENV: 'production' })
            .PUBLIC_CUSTOMER_LOGIN,
        ).toBe(false);
        // A cascata do storefront continua sendo cobrada em todo papel: ela
        // nao depende de env da API, so de outra capacidade.
        expect(
          releaseCapabilityIssues({
            ...explicitOff,
            PUBLIC_CUSTOMER_LOGIN: 'true',
            FLEET_PROCESS_ROLE: role,
          }),
        ).toEqual(
          expect.arrayContaining([
            {
              code: 'PUBLIC_STOREFRONT_REQUIRED',
              name: 'PUBLIC_CUSTOMER_LOGIN',
            },
          ]),
        );
      }
    });

    /*
     * A CONTA POR SENHA ENTROU NO GO W1 em 11/10/2026 (decisao do dono:
     * "Incluir no GO"; docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md).
     * A recusa de boot sem captcha e a trava que impede a rota de entrada
     * existir como maquina de tentativa de senha; ate aqui nenhum teste a
     * prendia. A sonda de producao do escopo (`conta-cliente-senha`) mede o
     * mesmo do lado de fora: entrada sem token responde 400 CAPTCHA_FAILED.
     */
    it('a conta por SENHA exige captcha ativo no processo que serve a rota, e so nele', () => {
      const pedido = { ...storefront, PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true' };
      const contradicao = {
        code: 'PUBLIC_CUSTOMER_PASSWORD_CAPTCHA_REQUIRED',
        name: 'PUBLIC_CUSTOMER_PASSWORD_LOGIN',
      };
      for (const role of [undefined, 'api']) {
        expect(
          releaseCapabilityIssues({ ...pedido, FLEET_PROCESS_ROLE: role }),
        ).toEqual([contradicao]);
        const completo = {
          ...pedido,
          ...captchaAtivo,
          FLEET_PROCESS_ROLE: role,
        };
        expect(releaseCapabilityIssues(completo)).toEqual([]);
        expect(
          resolveReleaseCapabilities({ ...completo, NODE_ENV: 'production' }),
        ).toMatchObject({
          PUBLIC_CUSTOMER_PASSWORD_LOGIN: true,
          PUBLIC_CUSTOMER_LOGIN: false,
        });
      }
      // Os workers nao servem rota anonima: a chave existe nos cinco, o
      // captcha so na API, e o deploy deles nao cai por isso.
      for (const role of ['critical', 'outbound', 'analytics', 'kafka']) {
        expect(
          releaseCapabilityIssues({ ...pedido, FLEET_PROCESS_ROLE: role }),
        ).toEqual([]);
      }
      // Sem storefront, a cascata cobra antes de tudo.
      expect(
        releaseCapabilityIssues({
          ...explicitOff,
          ...captchaAtivo,
          PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true',
        }),
      ).toEqual(
        expect.arrayContaining([
          {
            code: 'PUBLIC_STOREFRONT_REQUIRED',
            name: 'PUBLIC_CUSTOMER_PASSWORD_LOGIN',
          },
        ]),
      );
    });
  });

  it('o portal do entregador so abre com o modulo de entregas ligado', () => {
    // A capacidade nasce desligada e depende SO de DELIVERY_ENABLED: nao
    // passa pelo storefront, porque o motoboy nao e cliente da loja publica.
    expect(
      resolveReleaseCapabilities({ ...explicitOff, COURIER_LINK: 'true' }),
    ).toMatchObject({ COURIER_LINK: false });
    expect(
      releaseCapabilityIssues({ ...explicitOff, COURIER_LINK: 'true' }),
    ).toEqual([{ code: 'DELIVERY_ENABLED_REQUIRED', name: 'COURIER_LINK' }]);

    const ligado = {
      ...explicitOff,
      DELIVERY_ENABLED: 'true',
      COURIER_LINK: 'true',
    };
    expect(resolveReleaseCapabilities(ligado)).toMatchObject({
      DELIVERY_ENABLED: true,
      COURIER_LINK: true,
      PUBLIC_STOREFRONT: false,
    });
    expect(releaseCapabilityIssues(ligado)).toEqual([]);

    // Em producao a env decide, como DELIVERY_ENABLED: nao e parede de
    // certificacao, e decisao do dono.
    expect(
      resolveReleaseCapabilities({ ...ligado, NODE_ENV: 'production' }),
    ).toMatchObject({ COURIER_LINK: true });
  });

  it('preserva o nome N-1 do storefront sem aceitar candidato implicito', () => {
    expect(
      resolveReleaseCapabilities({ PUBLIC_STORE_ENABLED: 'true' }),
    ).toMatchObject({ PUBLIC_STOREFRONT: true, PUBLIC_PICKUP: true });
    expect(
      releaseCapabilityIssues({ PUBLIC_STORE_ENABLED: 'true' }),
    ).toHaveLength(RELEASE_CAPABILITY_KEYS.length - 1); // New opt-in management flag is optional and defaults off.
  });

  it('nao transforma valor canonico invalido em fallback legado ligado', () => {
    const values = {
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'INVALID',
      PUBLIC_PICKUP: 'INVALID',
    };

    expect(resolveReleaseCapabilities(values)).toMatchObject({
      PUBLIC_STOREFRONT: false,
      PUBLIC_PICKUP: false,
    });
    expect(releaseCapabilityIssues(values)).toEqual(
      expect.arrayContaining([
        { code: 'RELEASE_CAPABILITY_INVALID', name: 'PUBLIC_STOREFRONT' },
        { code: 'RELEASE_CAPABILITY_INVALID', name: 'PUBLIC_PICKUP' },
      ]),
    );
  });

  it('aceita o perfil explicitamente fechado', () => {
    expect(releaseCapabilityIssues(explicitOff)).toEqual([]);
  });

  it('reprova combinacoes que a UI nao pode tornar seguras', () => {
    expect(
      releaseCapabilityIssues({
        ...explicitOff,
        PUBLIC_DELIVERY: 'true',
        PUBLIC_ADDRESS_MAP: 'true',
        IFOOD_ENABLED: 'true',
        AI_MODE: 'shadow',
      }),
    ).toEqual(
      expect.arrayContaining([
        {
          code: 'PUBLIC_DELIVERY_DEPENDENCY_REQUIRED',
          name: 'PUBLIC_DELIVERY',
        },
        { code: 'INTEGRATION_WRITES_REQUIRED', name: 'IFOOD_ENABLED' },
        { code: 'AI_PROVIDER_REQUIRED', name: 'AI_MODE' },
      ]),
    );
  });

  it('resolve dependencias contraditorias como off mesmo fora do preflight', () => {
    expect(
      resolveReleaseCapabilities({
        ...explicitOff,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_DELIVERY: 'true',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_COUPON: 'true',
        PUBLIC_ADDRESS_MAP: 'true',
        IFOOD_ENABLED: 'true',
        INTEGRATION_WRITES_ENABLED: 'true',
        SELF_SERVICE_ONBOARDING: 'true',
        AI_MODE: 'shadow',
      }),
    ).toMatchObject({
      PUBLIC_STOREFRONT: false,
      PUBLIC_PICKUP: false,
      PUBLIC_DELIVERY: false,
      // O Pix NAO esta nesta lista desde 26/08/2026, e a diferenca e do que
      // cada nome depende. `PUBLIC_STOREFRONT=true` sem o gate N-1 e uma
      // contradicao do LINK PUBLICO, e derruba as superficies do link. O
      // trilho de Pix do PDV nao e uma delas: nada nesse conflito diz que o
      // garcom deixou de poder cobrar Pix na comanda da mesa 7.
      PUBLIC_PIX_ONLINE: true,
      PUBLIC_COUPON: false,
      PUBLIC_ADDRESS_MAP: false,
      IFOOD_ENABLED: false,
      INTEGRATION_WRITES_ENABLED: false,
      SELF_SERVICE_ONBOARDING: false,
      AI_MODE: 'off',
    });
  });

  it('congela os pacotes condicionais ainda nao certificados no beta de producao', () => {
    const requested = {
      ...explicitOff,
      NODE_ENV: 'production',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_PICKUP: 'true',
      PUBLIC_DELIVERY: 'true',
      PUBLIC_PIX_ONLINE: 'true',
      PUBLIC_CARD_ONLINE: 'true',
      TERMINAL_PAYMENTS: 'true',
      PUBLIC_VOUCHER_ON_DELIVERY: 'true',
      PUBLIC_COUPON: 'true',
      AI_MODE: 'autonomous',
      AI_PROVIDER: 'openai',
      IFOOD_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
      IMPERSONATION_ENABLED: 'true',
      SELF_SERVICE_ONBOARDING: 'true',
      SELF_SIGNUP_ENABLED: 'true',
      DELIVERY_ENABLED: 'true',
    } as const;

    expect(resolveReleaseCapabilities(requested)).toMatchObject({
      PUBLIC_STOREFRONT: true,
      PUBLIC_PICKUP: true,
      // Sem parede de catalogo sobre delivery publico desde 27/08 (canario,
      // ver release-capabilities.ts): com storefront e DELIVERY_ENABLED
      // ligados, o opt-in da env passa a valer em producao.
      PUBLIC_DELIVERY: true,
      // Sem parede de catalogo sobre Pix (25/08) nem sobre cartao (26/08), o
      // opt-in dos dois trilhos passa a valer em producao. Tudo o que continua
      // listado abaixo prova, no MESMO resolve, que nada foi arrastado junto.
      PUBLIC_PIX_ONLINE: PIX_CANARIO_LIGADO,
      PUBLIC_CARD_ONLINE: CARTAO_LIBERADO,
      // BLK-TEF-001 e `BLOCKED_HARDWARE` e nao foi decidido por ninguem: a
      // maquininha segue hard-off com o mesmo opt-in que ligou os outros dois.
      TERMINAL_PAYMENTS: false,
      PUBLIC_VOUCHER_ON_DELIVERY: true,
      PUBLIC_COUPON: true,
      AI_MODE: 'off',
      IMPERSONATION_ENABLED: false,
      SELF_SERVICE_ONBOARDING: false,
      // DL-01 certificado para o modulo admin: a env passa a valer.
      DELIVERY_ENABLED: true,
      IFOOD_ENABLED: false,
      INTEGRATION_WRITES_ENABLED: false,
      PUBLIC_ADDRESS_MAP: false,
    });
    expect(releaseCapabilityIssues(requested)).toEqual(
      expect.arrayContaining([
        { code: 'BLK_TEF_001_NOT_CERTIFIED', name: 'TERMINAL_PAYMENTS' },
        { code: 'INT_01_NOT_CERTIFIED', name: 'IFOOD_ENABLED' },
        {
          code: 'INT_01_NOT_CERTIFIED',
          name: 'INTEGRATION_WRITES_ENABLED',
        },
        { code: 'AI_01_AI_02_NOT_CERTIFIED', name: 'AI_MODE' },
        { code: 'SUP_01_NOT_CERTIFIED', name: 'IMPERSONATION_ENABLED' },
        {
          code: 'SELF_SERVICE_ONBOARDING_NOT_CERTIFIED',
          name: 'SELF_SERVICE_ONBOARDING',
        },
      ]),
    );
    expect(releaseCapabilityIssues(requested)).not.toEqual(
      expect.arrayContaining([
        { code: 'DL_01_NOT_CERTIFIED', name: 'DELIVERY_ENABLED' },
      ]),
    );
    // AUSENCIA AFIRMADA, e nao ausencia por omissao. Ate 26/08/2026 a linha do
    // cartao estava no arrayContaining acima; tira-la dali so faria o caso
    // parar de exigi-la. Esta asserção exige o contrario — que ela NAO esteja
    // mais no relatorio — entao repor a entrada em
    // BETA_BLOCKED_CONDITIONAL_CAPABILITIES deixa este caso vermelho.
    expect(releaseCapabilityIssues(requested)).not.toEqual(
      expect.arrayContaining([
        { code: 'BLK_CARD_001_NOT_APPROVED', name: 'PUBLIC_CARD_ONLINE' },
      ]),
    );
    // A mesma ausencia afirmada para o delivery publico (canario de 27/08):
    // repor a entrada em BETA_BLOCKED_CONDITIONAL_CAPABILITIES deixa este
    // caso vermelho, que e o servico que ele presta.
    expect(releaseCapabilityIssues(requested)).not.toEqual(
      expect.arrayContaining([
        { code: 'DL_01_NOT_CERTIFIED', name: 'PUBLIC_DELIVERY' },
      ]),
    );
  });

  describe('cupom e vale habilitaveis no link publico em producao', () => {
    const storefront = {
      ...explicitOff,
      NODE_ENV: 'production',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
    };

    it('admite opt-in sem provider online e preserva as outras paredes', () => {
      const requested = {
        ...storefront,
        PUBLIC_COUPON: 'true',
        PUBLIC_VOUCHER_ON_DELIVERY: 'true',
        TERMINAL_PAYMENTS: 'true',
      };
      expect(resolveReleaseCapabilities(requested)).toMatchObject({
        PUBLIC_COUPON: true,
        PUBLIC_VOUCHER_ON_DELIVERY: true,
        PUBLIC_PIX_ONLINE: false,
        PUBLIC_CARD_ONLINE: false,
        TERMINAL_PAYMENTS: false,
      });
      expect(releaseCapabilityIssues(requested)).toEqual([
        { code: 'BLK_TEF_001_NOT_CERTIFIED', name: 'TERMINAL_PAYMENTS' },
      ]);
    });

    it.each(['PUBLIC_COUPON', 'PUBLIC_VOUCHER_ON_DELIVERY'] as const)(
      '%s continua off por ausencia, valor invalido ou dependencia desligada',
      (capability) => {
        for (const value of [undefined, 'false', 'TRUE', '1']) {
          expect(
            resolveReleaseCapabilities({ ...storefront, [capability]: value })[
              capability
            ],
          ).toBe(false);
        }
        for (const dependency of [
          'PUBLIC_STOREFRONT',
          'PUBLIC_STORE_ENABLED',
        ]) {
          expect(
            resolveReleaseCapabilities({
              ...storefront,
              [capability]: 'true',
              [dependency]: 'false',
            })[capability],
          ).toBe(false);
        }
      },
    );
  });

  describe('stop-ships de dinheiro, enum N-1 e integracoes', () => {
    const ligado = {
      ...explicitOff,
      NODE_ENV: 'production',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_PIX_ONLINE: 'true',
      PUBLIC_CARD_ONLINE: 'true',
      TERMINAL_PAYMENTS: 'true',
      PUBLIC_VOUCHER_ON_DELIVERY: 'true',
      IFOOD_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    } as const;

    it('mantem os stop-ships desligados mesmo com opt-in e dependencias', () => {
      expect(resolveReleaseCapabilities(ligado)).toMatchObject({
        // Pix, cartao e vale seguem seu proprio opt-in; as paredes de TEF e
        // integracoes continuam independentes dessas capacidades.
        PUBLIC_PIX_ONLINE: PIX_CANARIO_LIGADO,
        PUBLIC_CARD_ONLINE: CARTAO_LIBERADO,
        TERMINAL_PAYMENTS: false,
        PUBLIC_VOUCHER_ON_DELIVERY: true,
        IFOOD_ENABLED: false,
        INTEGRATION_WRITES_ENABLED: false,
      });
      expect(releaseCapabilityIssues(ligado)).toEqual(
        expect.arrayContaining([
          { code: 'BLK_TEF_001_NOT_CERTIFIED', name: 'TERMINAL_PAYMENTS' },
          { code: 'INT_01_NOT_CERTIFIED', name: 'IFOOD_ENABLED' },
          {
            code: 'INT_01_NOT_CERTIFIED',
            name: 'INTEGRATION_WRITES_ENABLED',
          },
        ]),
      );
      // A metade que o cartao trouxe: o relatorio nao PODE mais nomear
      // BLK-CARD-001. Sem esta linha, repor a entrada no catalogo passaria por
      // aqui sem acender nada.
      expect(releaseCapabilityIssues(ligado)).not.toEqual(
        expect.arrayContaining([
          { code: 'BLK_CARD_001_NOT_APPROVED', name: 'PUBLIC_CARD_ONLINE' },
        ]),
      );
    });

    it('continua exercitavel fora de producao para testes de adapter', () => {
      expect(
        resolveReleaseCapabilities({ ...ligado, NODE_ENV: 'test' }),
      ).toMatchObject({
        PUBLIC_PIX_ONLINE: true,
        PUBLIC_CARD_ONLINE: true,
        TERMINAL_PAYMENTS: true,
        PUBLIC_VOUCHER_ON_DELIVERY: true,
        IFOOD_ENABLED: true,
        INTEGRATION_WRITES_ENABLED: true,
      });
    });
  });

  /*
   * PIX NA MESA NAO PAGA PEDAGIO DE VITRINE (26/08/2026).
   *
   * Ate esta data `PUBLIC_PIX_ONLINE` e `PUBLIC_CARD_ONLINE` resolviam
   * `&& PUBLIC_STOREFRONT`. Consequencia no mundo real: para aceitar Pix numa
   * comanda de mesa — rota autenticada de PDV, `POST
   * /payments/bills/:billId/pix-charges` — o dono tinha de publicar a loja
   * anonima na internet. O acoplamento nunca foi a fechadura do link publico:
   * `PublicStoreGuard`, em `@UseGuards` de classe sobre `@Controller('public/v1')`,
   * devolve 404 em TODA a superficie anonima quando `PUBLIC_STOREFRONT` e falso,
   * antes de resolver slug. Estes casos existem para que ninguem restaure o
   * `&& storefront` achando que ele fechava alguma coisa.
   */
  describe('trilhos de pagamento nao dependem da loja publica', () => {
    it('liga Pix no salao com a vitrine anonima fechada', () => {
      const values = {
        ...explicitOff,
        PUBLIC_STOREFRONT: 'false',
        PUBLIC_PIX_ONLINE: 'true',
      };

      expect(resolveReleaseCapabilities(values)).toMatchObject({
        PUBLIC_PIX_ONLINE: true,
        // E a loja continua fechada no mesmo resolve: o Pix subiu sozinho.
        PUBLIC_STOREFRONT: false,
        PUBLIC_PICKUP: false,
      });
      expect(releaseCapabilityIssues(values)).toEqual([]);
    });

    it('nao afrouxa o que so existe no link: pickup segue preso ao storefront', () => {
      const values = {
        ...explicitOff,
        PUBLIC_STOREFRONT: 'false',
        PUBLIC_PICKUP: 'true',
        PUBLIC_PIX_ONLINE: 'true',
      };

      expect(resolveReleaseCapabilities(values)).toMatchObject({
        PUBLIC_PICKUP: false,
        PUBLIC_PIX_ONLINE: true,
      });
      expect(releaseCapabilityIssues(values)).toEqual([
        { code: 'PUBLIC_STOREFRONT_REQUIRED', name: 'PUBLIC_PICKUP' },
      ]);
    });

    it('nao emite mais PUBLIC_STOREFRONT_REQUIRED para Pix nem para cartao', () => {
      const issues = releaseCapabilityIssues({
        ...explicitOff,
        PUBLIC_STOREFRONT: 'false',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_CARD_ONLINE: 'true',
      });

      // A recusa exigia do operador o unico conserto perigoso disponivel:
      // abrir a vitrine anonima para calar o preflight.
      expect(issues).not.toContainEqual({
        code: 'PUBLIC_STOREFRONT_REQUIRED',
        name: 'PUBLIC_PIX_ONLINE',
      });
      expect(issues).not.toContainEqual({
        code: 'PUBLIC_STOREFRONT_REQUIRED',
        name: 'PUBLIC_CARD_ONLINE',
      });
    });

    /*
     * ESTE PAR ERA O INVERSO ATE 26/08/2026: exigia que o cartao resolvesse
     * `false` em producao e que o relatorio nomeasse BLK_CARD_001_NOT_APPROVED.
     *
     * O bloqueio era `BLOCKED_EXTERNAL_CONTRACT` com dono Owner/Payments/Legal,
     * e a acao registrada era aprovar provider/modelo, KYC, 3DS, antifraude e
     * escopo PCI. Nada disso era prova a produzir: era assinatura a dar, e o
     * dono a deu em 26/08/2026
     * (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md).
     *
     * O QUE O CASO PASSA A PROVAR e a soma de duas coisas que precisam andar
     * juntas, e a segunda e a que importa mais:
     *   1. o cartao segue o opt-in em producao, com vitrine aberta E fechada —
     *      as duas, porque desde o desacoplamento sao dois caminhos distintos
     *      no resolver e um deles poderia regredir sozinho;
     *   2. a saida do cartao NAO arrastou a maquininha. TERMINAL_PAYMENTS entra
     *      ligado no mesmo ambiente e tem de continuar resolvendo `false` sob
     *      BLK_TEF_001_NOT_CERTIFIED. `BLOCKED_HARDWARE` nao se fecha com
     *      assinatura nenhuma: so com venda, cancelamento, QUEDA, retomada e
     *      settlement em aparelho real.
     */
    it.each([
      ['com vitrine aberta', 'true'],
      ['com vitrine fechada', 'false'],
    ])(
      'cartao online segue o opt-in em producao %s, sem soltar a maquininha',
      (_caso, storefront) => {
        const values = {
          ...explicitOff,
          NODE_ENV: 'production',
          PUBLIC_STORE_ENABLED: storefront,
          PUBLIC_STOREFRONT: storefront,
          PUBLIC_CARD_ONLINE: 'true',
          TERMINAL_PAYMENTS: 'true',
        };

        expect(resolveReleaseCapabilities(values)).toMatchObject({
          PUBLIC_CARD_ONLINE: CARTAO_LIBERADO,
          TERMINAL_PAYMENTS: false,
        });
        expect(releaseCapabilityIssues(values)).not.toContainEqual({
          code: 'BLK_CARD_001_NOT_APPROVED',
          name: 'PUBLIC_CARD_ONLINE',
        });
        expect(releaseCapabilityIssues(values)).toContainEqual({
          code: 'BLK_TEF_001_NOT_CERTIFIED',
          name: 'TERMINAL_PAYMENTS',
        });
      },
    );
  });

  /*
   * A SMART PELA API DE ORDERS GANHOU CHAVE PROPRIA (15/10/2026, especificacao
   * da maquininha §6.13, saida B).
   *
   * Adiada em 17/10/2026. Nem opt-in global libera producao; development/test
   * explicitos preservam as provas locais sem destrancar outros trilhos.
   */
  describe('TERMINAL_ORDERS: a Smart pela API de Orders, separada do legado', () => {
    it('completed manual software requires an explicit opt-in and production certification', () => {
      const env = {
        ...explicitOff,
        NODE_ENV: 'production',
        TERMINAL_ORDERS: 'true',
        TERMINAL_ORDERS_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
      };
      expect(resolveReleaseCapabilities(env).TERMINAL_ORDERS).toBe(true);
      expect(resolveReleaseCapabilities(env).TERMINAL_PAYMENTS).toBe(false);
      expect(releaseCapabilityIssues(env)).not.toContainEqual({
        code: 'TERMINAL_ORDERS_SOFTWARE_NOT_READY',
        name: 'TERMINAL_ORDERS',
      });
    });
    it('a software release hold still defeats production certification', () => {
      try {
        jest.isolateModules(() => {
          jest.doMock('../payments/terminal-orders-software-readiness', () => ({
            TERMINAL_ORDERS_SOFTWARE_READY: false,
          }));
          const held = jest.requireActual<
            typeof import('./release-capabilities')
          >('./release-capabilities');
          const env = {
            ...explicitOff,
            NODE_ENV: 'production',
            TERMINAL_ORDERS: 'true',
            TERMINAL_ORDERS_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
          };
          expect(held.resolveReleaseCapabilities(env).TERMINAL_ORDERS).toBe(
            false,
          );
          expect(held.releaseCapabilityIssues(env)).toContainEqual({
            code: 'TERMINAL_ORDERS_SOFTWARE_NOT_READY',
            name: 'TERMINAL_ORDERS',
          });
        });
      } finally {
        jest.dontMock('../payments/terminal-orders-software-readiness');
      }
    });
    it('nasce desligada por ausencia ou valor invalido, dentro e fora de producao', () => {
      for (const NODE_ENV of ['test', 'production']) {
        for (const value of [undefined, 'false', 'TRUE', '1', 'yes', '']) {
          expect(
            resolveReleaseCapabilities({
              ...explicitOff,
              NODE_ENV,
              TERMINAL_ORDERS: value,
            }).TERMINAL_ORDERS,
          ).toBe(false);
        }
      }
    });

    it('recusa opt-in de Orders em producao e mantem o legado bloqueado', () => {
      const values = {
        ...explicitOff,
        NODE_ENV: 'production',
        TERMINAL_PAYMENTS: 'true',
        TERMINAL_ORDERS: 'true',
      };

      expect(resolveReleaseCapabilities(values)).toMatchObject({
        TERMINAL_ORDERS: false,
        TERMINAL_PAYMENTS: false,
      });
      const issues = releaseCapabilityIssues(values);
      expect(issues).toEqual([
        { code: 'BLK_TEF_001_NOT_CERTIFIED', name: 'TERMINAL_PAYMENTS' },
        {
          code: 'TERMINAL_ORDERS_CERTIFICATION_REQUIRED',
          name: 'TERMINAL_ORDERS',
        },
      ]);
    });

    it('Orders e legado continuam independentes nos testes locais', () => {
      const soASmart = resolveReleaseCapabilities({
        ...explicitOff,
        NODE_ENV: 'test',
        TERMINAL_ORDERS: 'true',
      });
      expect(soASmart).toMatchObject({
        TERMINAL_ORDERS: true,
        TERMINAL_PAYMENTS: false,
      });

      const soOLegadoForaDeProducao = resolveReleaseCapabilities({
        ...explicitOff,
        NODE_ENV: 'test',
        TERMINAL_PAYMENTS: 'true',
      });
      expect(soOLegadoForaDeProducao).toMatchObject({
        TERMINAL_PAYMENTS: true,
        TERMINAL_ORDERS: false,
      });
    });

    it('nao paga pedagio de vitrine: liga com a loja publica fechada e sem recusa', () => {
      const values = {
        ...explicitOff,
        NODE_ENV: 'test',
        PUBLIC_STOREFRONT: 'false',
        PUBLIC_STORE_ENABLED: 'false',
        TERMINAL_ORDERS: 'true',
      };

      expect(resolveReleaseCapabilities(values)).toMatchObject({
        TERMINAL_ORDERS: true,
        PUBLIC_STOREFRONT: false,
      });
      expect(releaseCapabilityIssues(values)).toEqual([]);
    });

    it('o preflight exige a chave declarada e recusa valor fora de true/false', () => {
      const semAChave = Object.fromEntries(
        Object.entries(explicitOff).filter(
          ([key]) => key !== 'TERMINAL_ORDERS',
        ),
      );
      expect(releaseCapabilityIssues(semAChave)).toContainEqual({
        code: 'RELEASE_CAPABILITY_REQUIRED',
        name: 'TERMINAL_ORDERS',
      });
      for (const invalido of ['TRUE', '1', 'on']) {
        expect(
          releaseCapabilityIssues({
            ...explicitOff,
            TERMINAL_ORDERS: invalido,
          }),
        ).toContainEqual({
          code: 'RELEASE_CAPABILITY_INVALID',
          name: 'TERMINAL_ORDERS',
        });
      }
    });

    it('chega aos consumidores Nest pelo adaptador do ConfigService', () => {
      const env: Record<string, string> = {
        ...explicitOff,
        NODE_ENV: 'test',
        TERMINAL_ORDERS: 'true',
      };
      expect(
        resolveReleaseCapabilitiesFrom((key) => env[key]).TERMINAL_ORDERS,
      ).toBe(true);
      expect(
        resolveReleaseCapabilitiesFrom((key) =>
          key === 'TERMINAL_ORDERS' ? undefined : env[key],
        ).TERMINAL_ORDERS,
      ).toBe(false);
    });

    it.each([undefined, '', 'production', 'staging', 'TEST'])(
      'ambiente %s nao permite Mini nem Orders, mesmo com opt-in',
      (NODE_ENV) => {
        expect(allowsDeferredCardMachineIntegration(NODE_ENV)).toBe(false);
        expect(
          resolveReleaseCapabilities({
            ...explicitOff,
            NODE_ENV,
            TERMINAL_ORDERS: 'true',
            PUBLIC_PIX_ONLINE: 'true',
            PUBLIC_CARD_ONLINE: 'true',
          }),
        ).toMatchObject({
          TERMINAL_ORDERS: false,
          PUBLIC_PIX_ONLINE: true,
          PUBLIC_CARD_ONLINE: true,
        });
      },
    );

    it.each(['test', 'development'])('mantem provas locais em %s', (env) => {
      expect(allowsDeferredCardMachineIntegration(env)).toBe(true);
    });
  });

  it('producao aceita entregas admin e IA read-only sobre o adapter deterministico', () => {
    const values = {
      ...explicitOff,
      NODE_ENV: 'production',
      DELIVERY_ENABLED: 'true',
      AI_MODE: 'read-only',
      AI_PROVIDER: 'deterministic',
    } as const;

    expect(resolveReleaseCapabilities(values)).toMatchObject({
      DELIVERY_ENABLED: true,
      AI_MODE: 'read-only',
      // O link publico de entrega NAO abre junto com o modulo admin.
      PUBLIC_DELIVERY: false,
    });
    expect(releaseCapabilityIssues(values)).toEqual([]);
  });

  it('read-only funciona sem AI_PROVIDER declarado (default deterministico)', () => {
    expect(
      resolveReleaseCapabilities({ ...explicitOff, AI_MODE: 'read-only' }),
    ).toMatchObject({ AI_MODE: 'read-only' });
    expect(
      releaseCapabilityIssues({ ...explicitOff, AI_MODE: 'read-only' }),
    ).toEqual([]);
  });

  it('read-only com provider de rede resolve off em producao (parede da credencial)', () => {
    expect(
      resolveReleaseCapabilities({
        ...explicitOff,
        NODE_ENV: 'production',
        AI_MODE: 'read-only',
        AI_PROVIDER: 'openai',
      }),
    ).toMatchObject({ AI_MODE: 'off' });
  });

  it('read-only com o Claude so sobrevive em producao com o aceite do dono', () => {
    const claude = {
      ...explicitOff,
      NODE_ENV: 'production',
      AI_MODE: 'read-only',
      AI_PROVIDER: 'anthropic',
    };
    expect(resolveReleaseCapabilities(claude)).toMatchObject({
      AI_MODE: 'off',
    });
    expect(
      resolveReleaseCapabilities({
        ...claude,
        AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic',
      }),
    ).toMatchObject({ AI_MODE: 'read-only' });
    // O aceite e do Claude: nao abre a OpenAI.
    expect(
      resolveReleaseCapabilities({
        ...claude,
        AI_PROVIDER: 'openai',
        AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic',
      }),
    ).toMatchObject({ AI_MODE: 'off' });
  });

  it('confirm e decisao do dono: vale com o Claude aceito e cai para leitura sem provider', () => {
    const confirm = {
      ...explicitOff,
      NODE_ENV: 'production',
      AI_MODE: 'confirm',
      AI_PROVIDER: 'anthropic',
      AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic',
    };
    expect(resolveReleaseCapabilities(confirm)).toMatchObject({
      AI_MODE: 'confirm',
    });
    // Nao e parede de certificacao: o deploy nao e recusado por ele.
    expect(releaseCapabilityIssues(confirm)).not.toEqual(
      expect.arrayContaining([
        { code: 'AI_01_AI_02_NOT_CERTIFIED', name: 'AI_MODE' },
      ]),
    );
    // Sem o aceite do Claude, nada de IA de rede em producao.
    expect(
      resolveReleaseCapabilities({
        ...confirm,
        AI_PRODUCTION_APPROVED_PROVIDER: 'none',
      }),
    ).toMatchObject({ AI_MODE: 'off' });
    // O adapter deterministico nao prepara acao: quem le continua lendo.
    expect(
      resolveReleaseCapabilities({
        ...explicitOff,
        AI_MODE: 'confirm',
        AI_PROVIDER: 'deterministic',
      }),
    ).toMatchObject({ AI_MODE: 'read-only' });
  });

  it('shadow e autonomous seguem congelados mesmo com o Claude aceito', () => {
    for (const mode of ['shadow', 'autonomous'] as const) {
      expect(
        resolveReleaseCapabilities({
          ...explicitOff,
          NODE_ENV: 'production',
          AI_MODE: mode,
          AI_PROVIDER: 'anthropic',
          AI_PRODUCTION_APPROVED_PROVIDER: 'anthropic',
        }),
      ).toMatchObject({ AI_MODE: 'off' });
    }
  });

  it('shadow e autonomous continuam congelados em producao mesmo com provider real', () => {
    for (const mode of ['shadow', 'autonomous'] as const) {
      const values = {
        ...explicitOff,
        NODE_ENV: 'production',
        AI_MODE: mode,
        AI_PROVIDER: 'openai',
      };
      expect(resolveReleaseCapabilities(values)).toMatchObject({
        AI_MODE: 'off',
      });
      expect(releaseCapabilityIssues(values)).toEqual(
        expect.arrayContaining([
          { code: 'AI_01_AI_02_NOT_CERTIFIED', name: 'AI_MODE' },
        ]),
      );
    }
  });
});
