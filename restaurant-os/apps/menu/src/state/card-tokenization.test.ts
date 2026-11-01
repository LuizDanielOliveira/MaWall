import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sealCardIntoSnapshot } from '../api.ts';
import type { CardHolderFields } from './card-form.ts';
import {
  CARD_API_ORIGIN,
  CARD_ASSETS_ORIGIN,
  CARD_DEVICE_ORIGIN,
  CARD_FIELDS_ORIGIN,
  CARD_OPERATION_TIMEOUT_MS,
  CARD_SDK_ORIGIN,
  CARD_SDK_URL,
  createCardSdk,
  loadCardSdk,
  mountSecureFields,
  esperarPerfilDeDispositivo,
  prepareCardPayment,
  resolvePaymentMethod,
  SECURE_FIELD_IDS,
  type CardSdk,
  type CardSdkHost,
} from './card-tokenization.ts';
import { onlineCardPolicy } from './online-payment.ts';

/**
 * O QUE ESTES TESTES PROTEGEM: o número do cartão não chega ao nosso servidor —
 * e, desde a migração para o Mercado Pago, nem ao nosso JavaScript.
 *
 * Essa frase é a fronteira do escopo PCI-DSS da empresa inteira, e ela não é
 * verificável por leitura: um registro esquecido, um campo a mais num DTO ou
 * uma telemetria bem-intencionada a quebram sem quebrar nenhum teste de
 * comportamento. Por isso metade do que está aqui é CONTRATO DE FONTE: os
 * arquivos são lidos como texto e o que se afirma é sobre o que eles podem
 * conter.
 *
 * Não é rigor decorativo. `apps/menu` não tem renderizador de DOM nos testes e
 * o gate de navegador do repositório sobe `apps/web` — nenhum comando desta
 * casa abre este formulário. Contrato de fonte é a prova que sobra.
 *
 * O DUBLÊ DO SDK GUARDA UM PAN DE VERDADE, num "cofre" que imita o iframe do
 * provedor. Ele existe para uma prova que o desenho anterior não conseguia
 * fazer: o número está ALI, ao alcance do dublê, e mesmo assim não há caminho
 * pelo qual o nosso código o leia — porque nenhuma função deste módulo pede o
 * número, e o objeto que sai não tem onde guardá-lo. Os PANs abaixo são os de
 * teste publicados pelas bandeiras.
 */

/** O que o cliente digitou DENTRO dos iframes do provedor. Nunca sai de lá. */
const COFRE = Object.freeze({
  number: '4111111111111111',
  expiry: '11/30',
  cvc: '929',
});

const TITULAR: CardHolderFields = Object.freeze({
  holder: 'Maria  Souza',
  taxId: '111.444.777-35',
});

const POLITICA = onlineCardPolicy({
  mode: 'offered',
  provider: 'mercadopago',
  publicKey: 'TEST-CHAVE-PUBLICA',
  maxInstallments: 6,
  minInstallmentCents: 1_000,
});

type TokenInput = Record<string, string>;

type FakeSdk = CardSdk & {
  /** O que o nosso código conseguiu entregar ao provedor. */
  tokenInputs: TokenInput[];
  binsPerguntados: string[];
  montados: string[];
  desmontados: number;
  /** Dispara o `binChange` que o campo de número emitiria. */
  emitBin: (bin: string | null) => void;
};

function fakeSdk(
  overrides: {
    paymentMethods?: unknown;
    token?: unknown;
    tokenThrows?: boolean;
    methodsThrows?: boolean;
    createThrowsOn?: string;
  } = {},
): FakeSdk {
  const tokenInputs: TokenInput[] = [];
  const binsPerguntados: string[] = [];
  const montados: string[] = [];
  let desmontados = 0;
  let emit: (bin: string | null) => void = () => undefined;

  const sdk = {
    tokenInputs,
    binsPerguntados,
    montados,
    get desmontados() {
      return desmontados;
    },
    emitBin: (bin: string | null) => emit(bin),
    fields: {
      create(kind: string) {
        if (overrides.createThrowsOn === kind) {
          throw new Error('campo_recusado');
        }
        return {
          mount(containerId: string) {
            montados.push(`${kind}:${containerId}`);
            return undefined;
          },
          unmount() {
            desmontados += 1;
            return undefined;
          },
          on(
            event: string,
            handler: (payload: { bin?: string | null } | null) => void,
          ) {
            if (event === 'binChange') {
              emit = (bin) => handler(bin === null ? null : { bin });
            }
            return undefined;
          },
        };
      },
      async createCardToken(input: TokenInput) {
        tokenInputs.push(input);
        if (overrides.tokenThrows) throw new Error('token_recusado');
        // `in` e nao `??`: o caso `{ token: null }` — a promessa resolve com
        // nada — e um dos que precisam virar recusa, e um `??` o trocaria
        // silenciosamente pelo token bom.
        return ('token' in overrides
          ? overrides.token
          : { id: 'CARD-TOKEN-9K2' }) as { id?: string | null };
      },
    },
    async getPaymentMethods({ bin }: { bin: string }) {
      binsPerguntados.push(bin);
      if (overrides.methodsThrows) throw new Error('rede');
      return (overrides.paymentMethods ?? {
        results: [{ id: 'master', issuer: { id: 24 } }],
      }) as { results?: readonly unknown[] };
    },
  };
  return sdk as unknown as FakeSdk;
}

test('o SDK nasce amarrado a chave publica DA CONTA QUE RECEBE', () => {
  /*
   * A pergunta "de quem e o dinheiro?" precisa ter uma resposta so, e ela e
   * dada aqui: a chave publica entra no CONSTRUTOR do SDK, uma vez, vinda da
   * politica publicada pela filial.
   *
   * O trilho anterior usava uma chave GLOBAL do MaWall, e por isso a pergunta
   * nao existia. Agora existe, e errar significa tokenizar contra uma conta e
   * cobrar em outra — recusa muda no ultimo toque, sem sintoma no caminho.
   *
   * `locale` nao e enfeite: ele decide o idioma dos textos DENTRO dos iframes
   * do provedor, os unicos desta tela que nao passam por `card-strings.ts`. Sem
   * ele o cliente brasileiro le "Invalid card number" no meio de um formulario
   * em portugues.
   */
  type OpcoesDoSdk = {
    locale?: string;
    advancedFraudPrevention?: boolean;
    trackingDisabled?: boolean;
  };
  const vistos: ({ chave: string } & OpcoesDoSdk)[] = [];
  class SdkFalso {
    fields = {
      create: () => ({ mount: () => undefined }),
      createCardToken: async () => ({ id: 'T' }),
    };
    getPaymentMethods = async () => ({ results: [] });
    constructor(chave: string, options?: OpcoesDoSdk) {
      vistos.push({ chave, ...options });
    }
  }
  createCardSdk(SdkFalso as never, POLITICA.publicKey, 'pt-BR');
  /*
   * AS DUAS OPCOES SAO CONTRATO, e nao preferencia de quem escreveu.
   *
   * `advancedFraudPrevention: true` E O CONSERTO DE UM ERRO NOSSO, e por isso
   * esta prova existe: ele ficou `false` por um tempo, com a justificativa de
   * que ligado exigiria `'unsafe-inline'`. Lendo o bundle servido, a
   * justificativa nao se sustenta — o SDK resolve o perfil com o `session_id`
   * do CORPO DA RESPOSTA de `/devices/widgets`, e nao do script que ele
   * pendura; um script bloqueado pela CSP nao lanca, so nao executa. E o perfil
   * e o que entra na tokenizacao como `device.meli.session_id`. Desligado, o
   * token do cartao saia sem sinal antifraude nenhum.
   *
   * `trackingDisabled: true` continua desligado: ligado, o SDK abre melidata
   * para `api.mercadolibre.com/tracks` e passa a reportar navegacao do
   * comprador. Essa opcao nao toca no perfil de dispositivo — desligar nao
   * custa aprovacao.
   *
   * Uma omissao aqui nao aparece em tela nenhuma: o formulario monta igual, o
   * cartao tokeniza igual, e a loja simplesmente volta a tentar as duas coisas.
   * Por isso a assercao e `deepEqual` sobre o objeto INTEIRO, e nao campo a
   * campo — uma chave que sumisse passaria calada por qualquer outra forma.
   */
  assert.deepEqual(vistos, [
    {
      chave: 'TEST-CHAVE-PUBLICA',
      locale: 'pt-BR',
      advancedFraudPrevention: true,
      trackingDisabled: true,
    },
  ]);
  assert.equal(POLITICA.offered, true);
  assert.equal(POLITICA.provider, 'mercadopago');
});

/* ────────────────────────  O PACOTE QUE SAI  ──────────────────────── */

test('so o token sai: o pacote tem exatamente os sete campos do contrato', async () => {
  /*
   * A fronteira do escopo PCI é, literalmente, a lista de campos que sai daqui.
   * Um campo a mais — nem que fosse "só os quatro últimos dígitos" — é um dado
   * de portador a mais atravessando o nosso servidor.
   */
  const sdk = fakeSdk();
  const result = await prepareCardPayment({
    sdk,
    fields: TITULAR,
    installments: 3,
    bin: '411111',
  });

  assert.ok(result.ok);
  /*
   * SETE CAMPOS DESDE 27/08/2026 — eram seis, e o campo novo e `deviceId`.
   *
   * Esta lista e o contrato inteiro da fronteira: o que sai daqui e tudo o que
   * o servidor recebe sobre o cartao. Ela e afirmada por IGUALDADE e nao por
   * "contem", e e por isso que este teste ficou vermelho no minuto em que o
   * campo entrou — que e exatamente o que se quer de uma lista assim.
   *
   * `deviceId` NAO E DADO DE PORTADOR: e o perfil de dispositivo que o
   * `security.js` do provedor publica, opaco para esta loja, e existe porque a
   * primeira cobranca real voltou `cc_rejected_high_risk` sem nenhum sinal
   * antifraude no caminho. Repare no que continua NAO estando aqui: numero,
   * validade e codigo de seguranca — a prova logo abaixo cuida disso.
   */
  assert.deepEqual(Object.keys(result.sealed).sort(), [
    'deviceId',
    'installments',
    'issuerId',
    'payerDocument',
    'payerEmail',
    'paymentMethodId',
    'token',
  ]);
  assert.equal(result.sealed.token, 'CARD-TOKEN-9K2');
  assert.equal(result.sealed.installments, 3);
  assert.equal(result.sealed.paymentMethodId, 'master');
  // Número do provedor vira string aqui, e não no servidor: o contrato de fio
  // diz `string`, e mandar `24` como número deixaria a coerção para quem
  // recebe — que é onde `0` viraria `""` sem ninguém notar.
  assert.equal(result.sealed.issuerId, '24');
});

test('NENHUM digito do cartao atravessa o pacote que vai ao servidor', async () => {
  /*
   * A PROVA CENTRAL DESTE ARQUIVO, e ela mudou de natureza na migração.
   *
   * Antes provava que o nosso código, tendo o PAN em mãos, não o repassava.
   * Agora prova algo mais forte: mesmo com o PAN plantado no dublê — ali, ao
   * alcance —, não existe caminho pelo qual ele entre no resultado, porque
   * nenhuma função deste módulo pede o número e o objeto de saída não tem
   * campo onde ele caiba.
   *
   * O CPF NÃO ENTRA NESTA LISTA de proibidos, e isso é deliberado: ele viaja
   * por contrato (`payerDocument`), porque o provedor confere o documento do
   * pagador contra o cartão. Documento do titular é dado pessoal e está
   * declarado; PAN, validade e código de segurança são dado de portador e não
   * podem existir aqui de jeito nenhum.
   */
  const sdk = fakeSdk();
  const result = await prepareCardPayment({
    sdk,
    fields: TITULAR,
    installments: 1,
    bin: '411111',
  });
  assert.ok(result.ok);

  const serializado = JSON.stringify(result.sealed);
  for (const segredo of [
    COFRE.number,
    COFRE.number.slice(0, 4),
    COFRE.expiry,
    COFRE.expiry.replace('/', ''),
    COFRE.cvc,
  ]) {
    assert.ok(
      !serializado.includes(segredo),
      `"${segredo}" vazou para o pacote que vai ao servidor`,
    );
  }

  /*
   * E a outra metade, que é a que prova a ARQUITETURA e não o comportamento: o
   * que o nosso código conseguiu entregar ao provedor tem exatamente três
   * chaves, e as três são do TITULAR. Não há `cardNumber`, não há
   * `securityCode`, não há `expirationMonth` — e não é porque alguém lembrou de
   * não os mandar: é porque eles nunca estiveram nesta metade do navegador.
   */
  assert.equal(sdk.tokenInputs.length, 1);
  assert.deepEqual(Object.keys(sdk.tokenInputs[0]).sort(), [
    'cardholderName',
    'identificationNumber',
    'identificationType',
  ]);
  assert.equal(sdk.tokenInputs[0].cardholderName, 'Maria Souza');
  assert.equal(sdk.tokenInputs[0].identificationType, 'CPF');
  assert.equal(sdk.tokenInputs[0].identificationNumber, '11144477735');
});

/* ────────────────────  A BANDEIRA, PERGUNTADA  ─────────────────────── */

test('a bandeira vem do provedor, pelo BIN, e nunca de uma tabela nossa', async () => {
  /*
   * `paymentMethodId` é campo obrigatório da cobrança e o vocabulário é o do
   * provedor — `master`, e não `mastercard`. Uma tabela de prefixos nossa
   * erraria o nome de um cartão perfeitamente bom, e o defeito apareceria como
   * recusa no último toque.
   */
  const sdk = fakeSdk();
  await prepareCardPayment({
    sdk,
    fields: TITULAR,
    installments: 1,
    bin: '523456',
  });
  assert.deepEqual(sdk.binsPerguntados, ['523456']);
});

test('emissor ausente vira null, e nao uma string vazia', async () => {
  // `null` e não `''`: a porta do servidor aceita a ausência, e uma string
  // vazia seria um emissor afirmado que ninguém resolveu.
  const sdk = fakeSdk({ paymentMethods: { results: [{ id: 'elo' }] } });
  const result = await prepareCardPayment({
    sdk,
    fields: TITULAR,
    installments: 1,
    bin: '509000',
  });
  assert.ok(result.ok);
  assert.equal(result.sealed.issuerId, null);
});

test('sem bandeira resolvida NENHUM token e emitido', async () => {
  /*
   * A ordem importa em dinheiro: o token é de uso único e expira. Emiti-lo
   * antes de saber a bandeira produziria um token queimado a cada tentativa em
   * que a consulta falha — e a consulta falha justamente quando a rede está
   * ruim, que é quando o cliente mais tenta de novo.
   */
  for (const caso of [
    { bin: null, sdk: fakeSdk() },
    { bin: '411111', sdk: fakeSdk({ paymentMethods: { results: [] } }) },
    { bin: '411111', sdk: fakeSdk({ paymentMethods: { results: [{ id: '' }] } }) },
    { bin: '411111', sdk: fakeSdk({ methodsThrows: true }) },
  ]) {
    const result = await prepareCardPayment({
      sdk: caso.sdk,
      fields: TITULAR,
      installments: 1,
      bin: caso.bin,
    });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, 'brand');
    assert.equal(
      caso.sdk.tokenInputs.length,
      0,
      'o cartao nao pode ser tokenizado antes de a bandeira existir',
    );
  }
});

test('resolvePaymentMethod nao inventa nada quando o BIN nao veio', async () => {
  const sdk = fakeSdk();
  assert.equal(await resolvePaymentMethod(sdk, null), null);
  assert.equal(await resolvePaymentMethod(sdk, ''), null);
  assert.deepEqual(sdk.binsPerguntados, [], 'BIN vazio nao vira consulta');
});

/* ─────────────────────  A TOKENIZAÇÃO QUE FALHA  ───────────────────── */

test('tokenizacao que falha nao produz pacote nenhum', async () => {
  /*
   * Um `id` vazio com promessa resolvida é o caso real de uma chave pública que
   * não pertence à conta cobrada — o defeito mais provável desta migração, em
   * que a chave passou a ser a da filial. Seguir daqui mandaria uma cobrança
   * sem cartão.
   */
  for (const overrides of [
    { tokenThrows: true },
    { token: { id: '' } },
    { token: { id: null } },
    { token: {} },
    { token: null },
  ]) {
    const result = await prepareCardPayment({
      sdk: fakeSdk(overrides),
      fields: TITULAR,
      installments: 1,
      bin: '411111',
    });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, 'tokenize');
  }
});

test('consulta de bandeira sem resposta termina sem emitir token ou cobrar', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sdk = fakeSdk();
  let answer!: (value: { results: { id: string }[] }) => void;
  sdk.getPaymentMethods = () => new Promise((resolve) => { answer = resolve; });
  const pending = prepareCardPayment({ sdk, fields: TITULAR, installments: 1, bin: '411111' });
  t.mock.timers.tick(CARD_OPERATION_TIMEOUT_MS);
  assert.deepEqual(await pending, { ok: false, reason: 'timeout' });
  answer({ results: [{ id: 'visa' }] });
  await Promise.resolve();
  assert.equal(sdk.tokenInputs.length, 0, 'resposta tardia não pode iniciar tokenização');
});

test('consulta da bandeira visual também tem limite de espera', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sdk = fakeSdk();
  sdk.getPaymentMethods = () => new Promise(() => {});
  const pending = resolvePaymentMethod(sdk, '411111');
  t.mock.timers.tick(CARD_OPERATION_TIMEOUT_MS);
  assert.equal(await pending, null);
});

for (const lateOutcome of ['resolve', 'reject'] as const) {
  test(`tokenização sem resposta permite retentativa e ignora ${lateOutcome} tardio`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const sdk = fakeSdk();
    const ordinaryTokenize = sdk.fields.createCardToken;
    let resolveToken!: (value: { id: string }) => void;
    let rejectToken!: (error: Error) => void;
    let started!: () => void;
    const tokenStarted = new Promise<void>((resolve) => { started = resolve; });
    sdk.fields.createCardToken = () => {
      started();
      return new Promise((resolve, reject) => { resolveToken = resolve; rejectToken = reject; });
    };
    const pending = prepareCardPayment({ sdk, fields: TITULAR, installments: 1, bin: '411111' });
    await tokenStarted;
    t.mock.timers.tick(CARD_OPERATION_TIMEOUT_MS);
    assert.deepEqual(await pending, { ok: false, reason: 'timeout' });
    if (lateOutcome === 'resolve') resolveToken({ id: 'LATE-TOKEN-MUST-NOT-BE-SENT' });
    else rejectToken(new Error('late network failure'));
    await Promise.resolve();
    // Uma nova intenção explícita é independente; nenhuma cobrança é feita
    // pelo helper, e o token atrasado jamais aparece no resultado seguinte.
    t.mock.timers.reset();
    sdk.fields.createCardToken = ordinaryTokenize;
    const retried = await prepareCardPayment({ sdk, fields: TITULAR, installments: 1, bin: '411111' });
    assert.equal(retried.ok, true);
    if (retried.ok) assert.equal(retried.sealed.token, 'CARD-TOKEN-9K2');
  });
}

/* ──────────────────────  OS CAMPOS SEGUROS  ─────────────────────────── */

test('os tres campos seguros sobem nos contêineres pelo id combinado', () => {
  /*
   * O id viaja para o SDK por NOME. Um id escrito diferente aqui e no JSX é um
   * campo que simplesmente não aparece — sem erro, sem aviso, com o resto do
   * formulário funcionando.
   */
  const sdk = fakeSdk();
  const handle = mountSecureFields(sdk);
  assert.ok(handle);
  assert.deepEqual(sdk.montados, [
    `cardNumber:${SECURE_FIELD_IDS.cardNumber}`,
    `expirationDate:${SECURE_FIELD_IDS.expirationDate}`,
    `securityCode:${SECURE_FIELD_IDS.securityCode}`,
  ]);

  // O BIN chega por evento e é o ÚNICO pedaço do número que este código vê.
  assert.equal(handle.bin(), null);
  sdk.emitBin('411111');
  assert.equal(handle.bin(), '411111');
  // Lixo não vira consulta: um evento com formato inesperado precisa cair em
  // "não sei", e não em uma chamada malformada ao provedor.
  sdk.emitBin('41');
  assert.equal(handle.bin(), null);
  sdk.emitBin(null);
  assert.equal(handle.bin(), null);

  handle.destroy();
  assert.equal(sdk.desmontados, 3);
});

test('campo que nao sobe derruba os tres — e nao deixa iframe orfao', () => {
  /*
   * Falha fechada. Um formulário com dois campos montados e o terceiro faltando
   * parece incompleto por CSS, não por erro: o cliente preenche o que vê,
   * aperta "Pagar" e leva uma recusa que ninguém sabe explicar.
   */
  const sdk = fakeSdk({ createThrowsOn: 'securityCode' });
  assert.equal(mountSecureFields(sdk), null);
  assert.equal(
    sdk.desmontados,
    2,
    'os campos que ja tinham subido precisam ser desmontados',
  );
});

/* ────────────────────────  O CARREGADOR  ───────────────────────────── */

type FakeScript = {
  src: string;
  async: boolean;
  addEventListener(type: string, handler: () => void): void;
  fire(type: string): void;
};

function fakeHost(options: {
  global?: Record<string, unknown>;
  timeoutMs?: number;
}): { host: CardSdkHost; script: FakeScript; anexados: number } {
  const listeners = new Map<string, (() => void)[]>();
  const state = { anexados: 0 };
  const script: FakeScript = {
    src: '',
    async: false,
    addEventListener(type, handler) {
      const current = listeners.get(type) ?? [];
      current.push(handler);
      listeners.set(type, current);
    },
    fire(type) {
      for (const handler of listeners.get(type) ?? []) handler();
    },
  };
  const host = {
    document: {
      createElement: () => script,
      querySelector: () => null,
      head: {
        appendChild: () => {
          state.anexados += 1;
        },
      },
    },
    global: options.global ?? {},
    timeoutMs: options.timeoutMs,
  } as unknown as CardSdkHost;
  return {
    host,
    script,
    get anexados() {
      return state.anexados;
    },
  };
}

/*
 * A ORDEM DESTES QUATRO TESTES É PARTE DO TESTE.
 *
 * `loadCardSdk` guarda a promessa em voo num `let` de módulo, para dois toques
 * não baixarem o script duas vezes. As três falhas abaixo limpam esse cache —
 * é o comportamento que se está afirmando, e é também o que permite ao teste
 * seguinte começar do zero. Se algum dia uma falha parar de limpar, o teste que
 * vier depois herda a rejeição e reprova: o desenho é proposital.
 */

test('CDN fora do ar: o carregador rejeita e libera a proxima tentativa', async () => {
  const { host, script } = fakeHost({});
  const promessa = loadCardSdk(host);
  script.fire('error');
  await assert.rejects(promessa, /card_sdk_unreachable/);

  // A segunda tentativa precisa poder BAIXAR DE NOVO. Herdar a rejeição
  // anterior transformaria uma queda momentânea de rede em cartão desligado
  // para o resto da sessão.
  const segunda = fakeHost({});
  const outra = loadCardSdk(segunda.host);
  segunda.script.fire('error');
  await assert.rejects(outra, /card_sdk_unreachable/);
});

test('script que carrega INCOMPLETO nao vira SDK vazio', async () => {
  /*
   * Caso real: CDN servindo uma página de erro com 200, ou um bloqueador de
   * conteúdo devolvendo um stub. Resolver aqui levaria a falha para dentro da
   * tokenização — ou seja, depois de o cliente ter digitado tudo.
   */
  const { host, script } = fakeHost({ global: { MercadoPago: 'nao-e-classe' } });
  const promessa = loadCardSdk(host);
  script.fire('load');
  await assert.rejects(promessa, /card_sdk_incomplete/);
});

test('rede que trava sem falhar tem teto: o carregador desiste', async () => {
  // Rede sem teto não falha, TRAVA — e um botão parado no momento mais caro do
  // fluxo é pior que um erro explicado.
  const { host } = fakeHost({ timeoutMs: 5 });
  await assert.rejects(loadCardSdk(host), /card_sdk_timeout/);
});

test('SDK ja presente resolve sem baixar nada', async () => {
  class MercadoPagoFake {}
  const alvo = fakeHost({ global: { MercadoPago: MercadoPagoFake } });
  const Sdk = await loadCardSdk(alvo.host);
  assert.equal(Sdk, MercadoPagoFake as never);
  assert.equal(
    alvo.anexados,
    0,
    'com o SDK ja carregado nenhum script deve ser anexado de novo',
  );
});

/* ─────────────  O PERFIL DE DISPOSITIVO, NA FORMA REAL  ───────────── */

/**
 * O VALOR DE VERDADE, na forma do `security.js` servido em producao.
 *
 * Nao e um exemplo inventado: e a forma que o provedor crava no proprio arquivo
 * (`Z = "armor.<64 hex>...<32 hex>"`) e publica em `window.MP_DEVICE_SESSION_ID`.
 * 231 caracteres, DOIS pontos. Os hex estao sinteticos aqui — o que a prova
 * precisa e do prefixo, dos pontos e do comprimento.
 */
const PERFIL_REAL = `armor.${'a1b2c3d4'.repeat(24)}.${'9f'.repeat(16)}`;

test('o perfil de dispositivo REAL atravessa: `armor.`, pontos e 231 caracteres', async () => {
  /*
   * ESTA PROVA EXISTE PORQUE A REGRA ANTERIOR RECUSAVA CEM POR CENTO DOS
   * PERFIS. Ela era `/^[A-Za-z0-9_-]{8,128}$/`, escrita a partir do formato do
   * `id` da primeira resposta (64 hexadecimais) — que NAO e o valor que chega
   * na variavel. O ponto ficava fora da classe e o comprimento estourava o
   * teto, entao `perfilDeDispositivo()` devolvia `null` em toda compra.
   *
   * E o defeito era MUDO: a cobranca saia sem o cabecalho, exatamente como sai
   * para um cliente com bloqueador de conteudo. A CSP, o nonce e o cabecalho no
   * servidor estavam todos certos e nao carregavam nada. Um gate que recusa
   * TUDO e indistinguivel de um gate que nunca roda — e so uma prova com o
   * valor REAL separa os dois.
   */
  const anterior = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    MP_DEVICE_SESSION_ID: PERFIL_REAL,
  };
  try {
    assert.equal(PERFIL_REAL.length, 231);
    assert.equal(PERFIL_REAL.split('.').length - 1, 2);
    // A regra antiga fica escrita aqui para que a regressao seja impossivel de
    // fazer sem apagar uma assercao que diz por que ela caiu.
    assert.equal(
      /^[A-Za-z0-9_-]{8,128}$/.test(PERFIL_REAL),
      false,
      'a regra antiga recusava o perfil real — e por isso ela saiu',
    );

    const result = await prepareCardPayment({
      sdk: fakeSdk(),
      fields: TITULAR,
      installments: 1,
      bin: '411111',
    });
    assert.ok(result.ok);
    assert.equal(result.sealed.deviceId, PERFIL_REAL);
  } finally {
    if (anterior === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = anterior;
    }
  }
});

test('o perfil que chega ATRASADO ainda entra na cobranca', async () => {
  /*
   * A CORRIDA ERA REAL E MUDA. O `security.js` e injetado com `async` e publica
   * a variavel DEPOIS de coletar; quem tocava em "Pagar" rapido selava o cartao
   * com `null` e a cobranca saia sem sinal antifraude nenhum — indistinguivel,
   * para nos, de um cliente com bloqueador de conteudo.
   *
   * Aqui o valor so aparece no terceiro giro do laco, e mesmo assim e apanhado.
   */
  const anterior = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {};
  let giros = 0;
  const relogio = () => {
    giros += 1;
    if (giros === 3) {
      (globalThis as Record<string, unknown>).window = {
        MP_DEVICE_SESSION_ID: PERFIL_REAL,
      };
    }
    return 0;
  };
  try {
    const perfil = await esperarPerfilDeDispositivo(1_500, 0, relogio);
    assert.equal(perfil, PERFIL_REAL);
  } finally {
    if (anterior === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = anterior;
    }
  }
});

test('o perfil que NUNCA vem nao segura a compra', async () => {
  /*
   * AUSENCIA CONTINUA LEGITIMA, e esta prova e a que impede a espera de virar
   * trava. Bloqueador de conteudo, rede fora, provedor mudando o script: a
   * cobranca precisa sair mesmo assim, com nota de risco pior — que e melhor
   * que nao sair. O teto e curto porque quem ja decidiu pagar nao pode ficar
   * olhando para um botao girando.
   */
  const anterior = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {};
  let t = 0;
  try {
    const perfil = await esperarPerfilDeDispositivo(1_500, 0, () => (t += 500));
    assert.equal(perfil, null);
  } finally {
    if (anterior === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = anterior;
    }
  }
});

test('o que NAO tem forma de perfil continua virando null', async () => {
  /*
   * A classe continua sendo lista de PERMISSAO, e o motivo e duro: este valor
   * vira cabecalho HTTP (`X-meli-session-id`) no servidor. Aceitar CR, LF ou
   * espaco seria oferecer injecao de cabecalho a uma rota anonima. Alargar para
   * o ponto nao pode virar "alargar para qualquer coisa".
   */
  const anterior = (globalThis as Record<string, unknown>).window;
  const recusados = [
    'curto',
    'com espaco no meio aqui tudo bem grande',
    'quebra\r\nX-Injetado: sim',
    `armor.${'a'.repeat(600)}`,
    'acentuacao-nao-serve-aqui-\u00e7\u00e3o',
  ];
  try {
    for (const ruim of recusados) {
      (globalThis as Record<string, unknown>).window = {
        MP_DEVICE_SESSION_ID: ruim,
      };
      const result = await prepareCardPayment({
        sdk: fakeSdk(),
        fields: TITULAR,
        installments: 1,
        bin: '411111',
      });
      assert.ok(result.ok);
      assert.equal(result.sealed.deviceId, null, JSON.stringify(ruim));
    }
    // E o tipo errado tambem: um objeto pendurado na variavel nao vira string.
    (globalThis as Record<string, unknown>).window = {
      MP_DEVICE_SESSION_ID: { id: 'x' },
    };
    const result = await prepareCardPayment({
      sdk: fakeSdk(),
      fields: TITULAR,
      installments: 1,
      bin: '411111',
    });
    assert.ok(result.ok);
    assert.equal(result.sealed.deviceId, null);
  } finally {
    if (anterior === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = anterior;
    }
  }
});


/* ─────────────────  O CARTÃO NO CORPO DO PEDIDO  ────────────────────── */

test('o cartao entra no corpo SEM tocar no comando congelado', () => {
  /*
   * O `snapshot` é o comando gravado em `localStorage` por sete dias, para o
   * caso de a rede cair no meio do envio. O token do cartão não pode morar lá:
   * é dado de portador sobrevivendo ao pedido e a quem pegar o celular depois
   * — e, sendo de uso único, guardá-lo não compra nem a recuperação que
   * justificaria o risco.
   *
   * Aqui se prova as duas metades: o cartão APARECE no corpo enviado, e o
   * snapshot original continua byte a byte igual.
   */
  const snapshot = '{"clientRequestId":"abc","elapsedMs":1234,"items":[{"q":1}]}';
  const cartao = {
    token: 'CARD-TOKEN-9K2',
    installments: 3,
    paymentMethodId: 'master',
    issuerId: '24',
    payerEmail: null,
    payerDocument: '11144477735',
  };
  const corpo = sealCardIntoSnapshot(snapshot, cartao);

  const enviado = JSON.parse(corpo);
  assert.deepEqual(enviado.card, cartao);
  // Todos os outros bytes preservados — nada de reserializar, que é o que
  // abriria espaço para trocar `elapsedMs` ou a ordem dos itens depois de um
  // timeout.
  assert.equal(corpo.endsWith(snapshot.slice(1)), true);
  assert.equal(enviado.clientRequestId, 'abc');
  assert.equal(enviado.elapsedMs, 1234);

  // E sem cartão o corpo é o snapshot, intocado.
  assert.equal(sealCardIntoSnapshot(snapshot, null), snapshot);
  assert.equal(sealCardIntoSnapshot(snapshot, undefined), snapshot);
});

test('snapshot corrompido nao vira JSON invalido em silencio', () => {
  for (const ruim of ['', '{}', 'null', '[1,2]']) {
    assert.throws(
      () =>
        sealCardIntoSnapshot(ruim, {
          token: 'T',
          installments: 1,
          paymentMethodId: 'visa',
        }),
      /snapshot_not_sealable/,
    );
  }
});

/**
 * O CÓDIGO SEM OS COMENTÁRIOS — e esta é a diferença entre um contrato de
 * fonte útil e um que ninguém consegue manter.
 *
 * As proibições abaixo são sobre o que o programa FAZ. Um comentário que
 * explica "aqui não pode haver registro de depuração" contém a própria string
 * proibida, e uma varredura crua reprova o arquivo por dizer a verdade sobre
 * si mesmo. Este repositório já tem um gate assim — o de texto sem tradução em
 * `apps/web` conta caractere acentuado sem distinguir comentário de JSX — e o
 * resultado conhecido é que as pessoas param de comentar, não que o código
 * fique melhor.
 *
 * Tira bloco `/* *​/` inteiro e linha que COMEÇA com `//` ou `*`. O comentário
 * de fim de linha sobrevive de propósito: recortá-lo exigiria distinguir `//`
 * de dentro de `https://`, e o custo de errar isso é uma varredura que mente.
 */
function codigoDe(caminho: string): string {
  return readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .filter((linha) => !/^\s*(?:\/\/|\*)/.test(linha))
    .join('\n');
}

const fonteDe = codigoDe;

test('CONTRATO: so um arquivo desta loja pede um token ao provedor', () => {
  /*
   * `createCardToken` é o único ponto do código que fala com o cofre do
   * provedor. Uma segunda chamada em outro lugar seria uma segunda fronteira de
   * escopo PCI, criada sem ninguém decidir isso.
   */
  const arquivos = [
    '../api.ts',
    '../App.tsx',
    '../screens/CheckoutScreen.tsx',
    '../components/CardPaymentForm.tsx',
    '../components/PaymentSelector.tsx',
    './online-payment.ts',
    './card-form.ts',
    './public-order-transaction.ts',
  ];
  for (const arquivo of arquivos) {
    assert.ok(
      !fonteDe(arquivo).includes('createCardToken'),
      `${arquivo} chama createCardToken: a tokenizacao mora so em card-tokenization.ts`,
    );
  }
  assert.ok(fonteDe('./card-tokenization.ts').includes('createCardToken'));
});

test('CONTRATO: nada nesta loja tenta ler o numero do cartao', () => {
  /*
   * O trilho anterior tinha `maskCardNumber`, `passesLuhn` e `detectBrand`:
   * funções que operavam sobre os dezesseis dígitos. Elas ficaram sem chamador
   * quando os campos viraram iframes do provedor, e foram APAGADAS — não
   * deixadas para trás.
   *
   * Isto aqui é o que impede que voltem. Código morto que sabe mexer em PAN é
   * exatamente como a promessa "nosso JavaScript não vê o número" deixa de ser
   * verdade: basta alguém encontrar a função pronta e pendurar um `<input>`
   * nela para "melhorar a experiência".
   */
  const arquivos = [
    '../api.ts',
    '../App.tsx',
    '../card-strings.ts',
    '../screens/CheckoutScreen.tsx',
    '../components/CardPaymentForm.tsx',
    './card-form.ts',
    './card-tokenization.ts',
    './online-payment.ts',
  ];
  for (const arquivo of arquivos) {
    let fonte = fonteDe(arquivo);
    /*
     * A UNICA EXCECAO, decidida pelo dono em 01/11/2026: o cartao do PagBank
     * "Direto na loja". Ele so existe quando a filial recebe cartao pelo
     * PagBank, e os digitos vao direto para `PagSeguro.encryptCard`
     * (`pagbank-card.ts`). No formulario, o trecho permitido e o do campo
     * PagBank (`secureSlot`) e a mascara que ele importa; fora dele as
     * palavras continuam proibidas.
     */
    if (arquivo === '../components/CardPaymentForm.tsx') {
      assert.ok(fonte.includes("policy.provider === 'pagbank'"), 'o modo PagBank tem de ser explicito');
      fonte = fonte
        .replace(/^import \{[^}]*\} from '\.\.\/state\/pagbank-card';\r?$/m, '')
        .replace(/const secureSlot = [\s\S]*?\r?\n  \};\r?\n/, '')
        .replace(/function typeSecure[\s\S]*?\r?\n  \}\r?\n/, '');
    }
    for (const proibido of [
      'maskCardNumber',
      'passesLuhn',
      'detectBrand',
      'cc-number',
      'cc-exp',
      'cc-csc',
    ]) {
      assert.ok(
        !fonte.includes(proibido),
        `${arquivo} menciona ${proibido}: o numero do cartao nao pode voltar para o nosso lado da fronteira`,
      );
    }
  }
});

test('CONTRATO: o modulo do cartao nao registra, nao guarda e nao mede nada', () => {
  /*
   * Um registro de depuração, um armazenamento de conveniência ou uma
   * telemetria bem-intencionada, em QUALQUER um destes três arquivos, põem
   * dado de portador num lugar onde ele não pode estar — e nenhum teste de
   * comportamento reprovaria por isso.
   */
  for (const arquivo of [
    './card-tokenization.ts',
    './card-form.ts',
    '../components/CardPaymentForm.tsx',
    // O cartao do PagBank cifra aqui; nada pode ser registrado nem guardado.
    './pagbank-card.ts',
  ]) {
    const fonte = fonteDe(arquivo);
    for (const proibido of [
      'console.',
      'localStorage',
      'sessionStorage',
      'sendBeacon',
      'reportClientError',
      'fetch(',
    ]) {
      assert.ok(
        !fonte.includes(proibido),
        `${arquivo} usa ${proibido} — dado de cartao nao pode ser registrado, guardado nem medido`,
      );
    }
  }
});

test('CONTRATO: os campos do titular nao existem fora do formulario', () => {
  /*
   * `CardHolderFields` sai do formulário para exatamente um destino: o
   * tokenizador. Se o tipo aparecer no `App`, no checkout ou no `api.ts`,
   * alguém abriu um caminho para dado de portador subir a árvore de
   * componentes.
   */
  for (const arquivo of [
    '../api.ts',
    '../App.tsx',
    '../screens/CheckoutScreen.tsx',
    './public-order-transaction.ts',
  ]) {
    const fonte = fonteDe(arquivo);
    for (const proibido of ['CardHolderFields', 'identificationNumber']) {
      assert.ok(
        !fonte.includes(proibido),
        `${arquivo} menciona ${proibido}: os campos do titular nao sobem do formulario`,
      );
    }
  }
});

test('CONTRATO: o formulario de cartao nao pega emprestada a classe de outra tela', () => {
  /*
   * ISTO ACONTECEU, e passou por typecheck, por 330 testes e por um build
   * limpo: o formulário nasceu com o bloco `.shop-card`, que já era o CARD DE
   * PRODUTO do cardápio (`ProductCard.tsx`). A folha nova redefinia `display`,
   * `padding` e `border` de todo produto da grade — a tela que mais importa
   * desta loja — e nada reprovava, porque CSS não tem compilador e esta loja
   * não tem renderizador de DOM nos testes.
   *
   * A regra que fecha a família: o formulário só usa classes que ele MESMO
   * possui (prefixo `shop-cardpay`) ou uma da lista curta de compartilhadas de
   * propósito. Qualquer outro nome é ou uma colisão, ou um empréstimo que a
   * próxima pessoa a mexer no dono não vai enxergar.
   */
  const COMPARTILHADAS = new Set([
    'shop-field',
    'shop-field__label',
    'shop-field__hint',
    'shop-field__error',
  ]);
  const fonte = fonteDe('../components/CardPaymentForm.tsx');
  const usadas = new Set(fonte.match(/shop-[a-z0-9_-]+/g) ?? []);
  assert.ok(usadas.size > 0, 'nenhuma classe encontrada — o regex envelheceu');

  const folhas = [
    '../shop.css',
    '../shop-v2.css',
    '../shop-checkout.css',
    '../shop-tokens.css',
    '../shop-accessibility.css',
    '../shop-checkout-v5.css',
    '../shop-payment-card.css',
  ]
    .map((folha) =>
      readFileSync(fileURLToPath(new URL(folha, import.meta.url)), 'utf8'),
    )
    .join('\n');

  for (const classe of usadas) {
    assert.ok(
      classe.startsWith('shop-cardpay') || COMPARTILHADAS.has(classe),
      `"${classe}" e de outro dono: o formulario de cartao so usa shop-cardpay* ou as compartilhadas`,
    );
    // E a outra metade da mesma família: classe no JSX sem regra na folha é
    // um elemento com o estilo padrão do navegador no meio do checkout.
    assert.ok(
      folhas.includes(`.${classe}`),
      `"${classe}" nao tem regra em folha nenhuma`,
    );
  }
});

test('CONTRATO: a CSP permite exatamente as origens que o SDK usa', () => {
  /*
   * Três arquivos precisam concordar byte a byte: as constantes do carregador,
   * a CSP do build e o espelho hermético do release candidate. Divergir produz
   * uma tela que aceita os dados e falha no último toque, com o navegador
   * barrando antes de qualquer byte sair — ou, no candidato, um build que morre
   * em HERMETIC_VITE_MENU_CSP_MISMATCH.
   *
   * SÃO DUAS ORIGENS DESDE A MIGRAÇÃO, e é a parte mais fácil de esquecer: o
   * SDK do PagBank cifrava localmente e o CDN bastava; o do Mercado Pago EMITE
   * O TOKEN por rede, contra `api.mercadopago.com`. Uma CSP com só o CDN monta
   * o formulário inteiro e morre no toque em "Pagar".
   */
  assert.ok(CARD_SDK_URL.startsWith(`${CARD_SDK_ORIGIN}/`));
  const vite = fonteDe('../../vite.config.ts');
  assert.ok(vite.includes(`const CARD_SDK_ORIGIN = '${CARD_SDK_ORIGIN}'`));
  assert.ok(vite.includes(`const CARD_API_ORIGIN = '${CARD_API_ORIGIN}'`));
  assert.ok(vite.includes(`const CARD_FIELDS_ORIGIN = '${CARD_FIELDS_ORIGIN}'`));
  assert.ok(vite.includes(`const CARD_ASSETS_ORIGIN = '${CARD_ASSETS_ORIGIN}'`));
  assert.ok(vite.includes(`const CARD_DEVICE_ORIGIN = '${CARD_DEVICE_ORIGIN}'`));
  assert.ok(vite.includes("`script-src 'self' ${CARD_SDK_ORIGIN} https://challenges.cloudflare.com ${PAGBANK_SDK_ORIGIN}`"));
  // A filial que recebe cartao pelo PagBank carrega o SDK dele (cifra local).
  assert.ok(vite.includes("const PAGBANK_SDK_ORIGIN = 'https://assets.pagseguro.com.br'"));

  /*
   * SAO QUATRO ORIGENS, E ELAS NAO SE DIVIDEM COMO A DOCUMENTACAO SUGERE.
   *
   * O CDN serve a BIBLIOTECA. A API emite o TOKEN. E os DOCUMENTOS DOS CAMPOS
   * — os iframes onde o cliente digita — vem de um terceiro host, com um quarto
   * de reserva; o SDK descobre qual num preflight por `fetch` e so entao aponta
   * o `src`.
   *
   * ESTE TESTE EXISTE PORQUE A VERSAO ANTERIOR DELE PASSAVA VERDE. Ela afirmava
   * exatamente duas origens, com uma redacao confiante sobre por que eram duas,
   * enquanto a loja publicada abria o formulario de cartao SEM ACEITAR UMA
   * TECLA. Um teste de contrato que so confere o que ja se acreditava nao
   * protege de nada — ele carimba.
   */
  assert.ok(
    vite.includes(
      'const CARD_FRAME_ORIGINS = [CARD_FIELDS_ORIGIN, CARD_ASSETS_ORIGIN]',
    ),
    'vite.config.ts precisa agrupar as origens dos campos em CARD_FRAME_ORIGINS',
  );
  assert.ok(
    vite.includes('...CARD_FRAME_ORIGINS,'),
    'connect-src precisa do CDN, da API E das duas origens dos campos: sem elas ' +
      'o preflight dos iframes e barrado e os campos nao aceitam digitacao',
  );
  assert.ok(
    vite.includes(
      "`frame-src ${[CARD_SDK_ORIGIN, ...CARD_FRAME_ORIGINS, CARD_DEVICE_ORIGIN].join(' ')} https://challenges.cloudflare.com`",
    ),
    'frame-src precisa das origens dos campos: o `src` do iframe sai de quem ' +
      'respondeu ao preflight, e nunca e o CDN',
  );

  /*
   * A TERCEIRA CONCORDANCIA ATRAVESSA A FRONTEIRA DESTE APP, e e por isso que
   * ela e afirmada AQUI: `scripts/lib/hermetic-vite-build.mjs` nao pertence a
   * `apps/menu`, mas o build do release candidate compara o CSP que ele monta
   * com o que `vite.config.ts` monta, byte a byte, e reprova em
   * HERMETIC_VITE_MENU_CSP_MISMATCH quando divergem.
   *
   * Uma migracao de provedor que troque a origem so deste lado produz um verde
   * local e um vermelho no candidato — a pior distancia possivel entre a falha
   * e a causa. Este teste e o que traz essa distancia para zero.
   */
  /*
   * O ANTIFRAUDE PRECISA DAS DUAS DIRETIVAS, e essa e a licao que custou caro.
   *
   * O `security.js` subiu, rodou, e foi barrado por esta politica antes de
   * coletar nada — XHR em `/jms/lgz/background/etid` e iframe em
   * `/jms/lgz/background`, o mesmo host nos dois. Eu tinha lido o CARREGADOR e
   * parado ali; os hosts de verdade estao no WIDGET que ele baixa por
   * `POST /v1/device_sessions/web_device` e executa inline.
   *
   * Uma diretiva sem a outra nao serve: sem `connect-src` o etag nao sai, sem
   * `frame-src` o iframe nao nasce, e nos dois casos `MP_DEVICE_SESSION_ID`
   * fica `undefined`. A cobranca entao vai ao provedor sem sinal nenhum — que
   * e exatamente o estado que produziu `cc_rejected_high_risk` em producao.
   */
  assert.ok(
    vite.includes('    CARD_DEVICE_ORIGIN,\n  ]);'),
    'connect-src precisa da origem do antifraude, senao o device fingerprint ' +
      'nunca sai do navegador',
  );

  const hermetico = fonteDe('../../../../scripts/lib/hermetic-vite-build.mjs');
  assert.ok(
    hermetico.includes(`const MENU_CARD_SDK_ORIGIN = "${CARD_SDK_ORIGIN}"`),
    'scripts/lib/hermetic-vite-build.mjs aponta para outra origem de SCRIPT que a do build. ' +
      `Ele precisa declarar: const MENU_CARD_SDK_ORIGIN = "${CARD_SDK_ORIGIN}";`,
  );
  assert.ok(
    hermetico.includes(`const MENU_CARD_API_ORIGIN = "${CARD_API_ORIGIN}"`) &&
      hermetico.includes('MENU_CARD_SDK_ORIGIN, MENU_CARD_API_ORIGIN'),
    'scripts/lib/hermetic-vite-build.mjs nao conhece a API do provedor, e o release candidate vai morrer ' +
      `em HERMETIC_VITE_MENU_CSP_MISMATCH. Ele precisa declarar const MENU_CARD_API_ORIGIN = "${CARD_API_ORIGIN}"; ` +
      'e usa-lo em connect-src: new Set(["\'self\'", MENU_CARD_SDK_ORIGIN, MENU_CARD_API_ORIGIN]).',
  );
  assert.ok(
    hermetico.includes(
      `const MENU_CARD_FIELDS_ORIGIN = "${CARD_FIELDS_ORIGIN}"`,
    ) &&
      hermetico.includes(
        `const MENU_CARD_ASSETS_ORIGIN = "${CARD_ASSETS_ORIGIN}"`,
      ) &&
      hermetico.includes('...MENU_CARD_FRAME_ORIGINS,'),
    'scripts/lib/hermetic-vite-build.mjs nao conhece as origens dos CAMPOS. O candidato morre em ' +
      'HERMETIC_VITE_MENU_CSP_MISMATCH — ou, pior, passa e publica uma loja cujo formulario de cartao ' +
      `nao aceita digitacao. Ele precisa de MENU_CARD_FIELDS_ORIGIN = "${CARD_FIELDS_ORIGIN}", ` +
      `MENU_CARD_ASSETS_ORIGIN = "${CARD_ASSETS_ORIGIN}", e as duas em connect-src e frame-src.`,
  );
  assert.ok(
    hermetico.includes(
      `const MENU_CARD_DEVICE_ORIGIN = "${CARD_DEVICE_ORIGIN}"`,
    ) && hermetico.includes('    MENU_CARD_DEVICE_ORIGIN,\n  ]);'),
    'o espelho hermetico nao conhece a origem do ANTIFRAUDE. O candidato morre em ' +
      'HERMETIC_VITE_MENU_CSP_MISMATCH — ou publica uma loja que cobra cartao sem ' +
      `device fingerprint. Precisa de MENU_CARD_DEVICE_ORIGIN = "${CARD_DEVICE_ORIGIN}" ` +
      'em connect-src E em frame-src.',
  );

  /*
   * A ORDEM TAMBEM E CONTRATO, e nao estilo: os dois arquivos montam a MESMA
   * string e o candidato as compara byte a byte. Trocar duas origens de lugar
   * em um so dos lados produz uma politica identica em efeito e um build
   * vermelho em HERMETIC_VITE_MENU_CSP_MISMATCH — a falha mais cara de
   * diagnosticar que existe aqui, porque nada no comportamento muda.
   */
  assert.ok(
    hermetico.includes(
      '`frame-src ${[MENU_CARD_SDK_ORIGIN, ...MENU_CARD_FRAME_ORIGINS, MENU_CARD_DEVICE_ORIGIN].join(" ")} https://challenges.cloudflare.com`',
    ),
    'o frame-src do espelho hermetico precisa listar as origens na MESMA ordem do vite.config.ts',
  );
});


test('secure-field feedback exposes only validity/focus/edit flags and stops after destroy', () => {
  const handlers = new Map<string, (event: unknown) => void>();
  const events: unknown[] = [];
  const sdk = fakeSdk();
  sdk.fields.create = kind => ({ mount() {}, unmount() {}, on(event, handler) { handlers.set(kind + ':' + event, handler); } });
  const handle = mountSecureFields(sdk, {}, undefined, (kind, state) => events.push({ kind, state }));
  assert.ok(handle);
  const protectedValue = { get value() { throw new Error('raw field read'); }, errorMessages: [] };
  handlers.get('cardNumber:validityChange')!(protectedValue);
  handlers.get('securityCode:focus')!(protectedValue);
  handlers.get('securityCode:change')!(protectedValue);
  handlers.get('securityCode:blur')!(protectedValue);
  handlers.get('expirationDate:validityChange')!({ errorMessages: [{ message: 'do not copy provider payload' }] });
  handlers.get('cardNumber:validityChange')!({});
  assert.deepEqual(events, [
    {kind:'cardNumber',state:{valid:true}}, {kind:'securityCode',state:{focused:true}},
    {kind:'securityCode',state:{edited:true}}, {kind:'securityCode',state:{focused:false}},
    {kind:'expirationDate',state:{valid:false}}, {kind:'cardNumber',state:{valid:false}},
  ]);
  handle.destroy(); handlers.get('cardNumber:validityChange')!(protectedValue);
  assert.equal(events.length, 6); assert.deepEqual(sdk.tokenInputs, []);
});
