import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sealCardIntoSnapshot } from '../api.ts';
import type { CardFields } from './card-form.ts';
import {
  CARD_SDK_ORIGIN,
  CARD_SDK_URL,
  prepareCardPayment,
  sealCard,
  threeDSOutcome,
  type CardSdk,
} from './card-tokenization.ts';
import { onlineCardPolicy } from './online-payment.ts';

/**
 * O QUE ESTES TESTES PROTEGEM: o número do cartão não chega ao nosso servidor.
 *
 * Essa frase é a fronteira do escopo PCI-DSS da empresa inteira, e ela não é
 * verificável por leitura — um `console.log` esquecido, um campo a mais num
 * DTO ou uma telemetria bem-intencionada a quebram sem quebrar nenhum teste de
 * comportamento. Por isso metade do que está aqui é CONTRATO DE FONTE: os
 * arquivos são lidos como texto e o que se afirma é sobre o que eles podem
 * conter.
 *
 * Não é rigor decorativo. `apps/menu` não tem renderizador de DOM nos testes e
 * o gate de navegador do repositório sobe `apps/web` — nenhum comando desta
 * casa abre este formulário. Contrato de fonte é a prova que sobra.
 *
 * Os PANs abaixo são os de teste publicados pelas bandeiras.
 */

const CARTAO: CardFields = Object.freeze({
  number: '4111 1111 1111 1111',
  expiry: '12/30',
  cvc: '123',
  holder: 'Maria  Souza',
  taxId: '111.444.777-35',
});

const POLITICA = onlineCardPolicy({
  mode: 'offered',
  publicKey: 'CHAVE-PUBLICA',
  maxInstallments: 6,
  minInstallmentCents: 1_000,
  threeDSecure: 'off',
});

function fakeSdk(overrides: Partial<CardSdk> = {}): CardSdk & {
  seen: Record<string, string>[];
} {
  const seen: Record<string, string>[] = [];
  return {
    seen,
    encryptCard(input) {
      seen.push(input);
      return { encryptedCard: 'BLOB-OPACO', hasErrors: false };
    },
    ...overrides,
  } as CardSdk & { seen: Record<string, string>[] };
}

test('so o blob sai: o pacote cifrado tem exatamente tres campos', () => {
  /*
   * A fronteira do escopo PCI é, literalmente, a lista de campos que sai
   * daqui. Um campo a mais — nem que fosse "só os quatro últimos dígitos" — é
   * um dado de portador a mais atravessando o nosso servidor.
   */
  const sdk = fakeSdk();
  const result = sealCard(sdk, CARTAO, {
    publicKey: POLITICA.publicKey,
    installments: 3,
  });

  assert.ok(result.ok);
  assert.deepEqual(Object.keys(result.sealed).sort(), [
    'authenticationId',
    'encrypted',
    'installments',
  ]);
  assert.equal(result.sealed.encrypted, 'BLOB-OPACO');
  assert.equal(result.sealed.installments, 3);

  // E o que saiu não tem nada do cartão dentro.
  const serializado = JSON.stringify(result.sealed);
  for (const segredo of ['4111', '111111111111', '123', '12/30', '11144477735']) {
    assert.ok(
      !serializado.includes(segredo),
      `"${segredo}" vazou para o pacote que vai ao servidor`,
    );
  }
});

test('os CINCO campos entram na criptografia, inclusive o CPF', () => {
  /*
   * O CPF entra CIFRADO e não numa chave ao lado. A diferença é entre um dado
   * do portador embaralhado e um dado do portador em claro no nosso corpo de
   * requisição — e a segunda opção põe a empresa dentro do escopo por causa de
   * um campo de antifraude.
   */
  const sdk = fakeSdk();
  sealCard(sdk, CARTAO, { publicKey: 'CHAVE-PUBLICA', installments: 1 });

  const entrada = sdk.seen[0];
  assert.equal(entrada.publicKey, 'CHAVE-PUBLICA');
  assert.equal(entrada.number, '4111111111111111');
  assert.equal(entrada.expMonth, '12');
  // Dois dígitos viram quatro aqui, e não no componente: `30` mandado cru é
  // uma validade no ano 30 e uma recusa sem mensagem.
  assert.equal(entrada.expYear, '2030');
  assert.equal(entrada.securityCode, '123');
  assert.equal(entrada.holder, 'Maria Souza');
  assert.equal(entrada.taxId, '11144477735');
});

test('SDK que devolve erro nao produz pacote nenhum', () => {
  // Um `encryptedCard` vazio com `hasErrors: false` é o caso real de uma
  // chave pública inválida. Seguir daqui mandaria uma cobrança sem cartão.
  for (const resposta of [
    { hasErrors: true, encryptedCard: 'ALGO' },
    { hasErrors: false, encryptedCard: '' },
    { hasErrors: false },
  ]) {
    const result = sealCard(
      fakeSdk({ encryptCard: () => resposta }),
      CARTAO,
      { publicKey: 'CHAVE', installments: 1 },
    );
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, 'encrypt');
  }
});

test('o 3DS distingue RECUSA do banco de FALHA do fluxo', () => {
  /*
   * São desfechos com saídas opostas: recusa manda trocar de cartão, falha
   * manda tentar de novo. Dizer "cartão recusado" quando o que caiu foi a
   * conexão faz o cliente ligar para o banco à toa.
   */
  assert.equal(threeDSOutcome('AUTH_FLOW_COMPLETED'), 'authenticated');
  assert.equal(threeDSOutcome('CHANGE_PAYMENT_METHOD'), 'rejected');
  // O emissor que não participa do protocolo não pode custar a venda: seguir
  // sem autenticação é legítimo, e o risco desse caminho é do provedor.
  assert.equal(threeDSOutcome('AUTH_NOT_SUPPORTED'), 'unsupported');
  assert.equal(threeDSOutcome(undefined), 'failed');
  assert.equal(threeDSOutcome('QUALQUER_COISA_NOVA'), 'failed');
});

test('com 3DS exigido, a recusa do banco impede a cifra', () => {
  /*
   * A ordem importa em dinheiro: o blob do provedor é de uso único e expira.
   * Cifrar antes de autenticar produziria um pacote para jogar fora toda vez
   * que o banco recusasse.
   */
  const sdk = fakeSdk({
    setUp: () => undefined,
    authenticate3DS: async () => ({ status: 'CHANGE_PAYMENT_METHOD' }),
  });

  return prepareCardPayment({
    sdk,
    fields: CARTAO,
    policy: onlineCardPolicy({
      mode: 'offered',
      publicKey: 'CHAVE',
      maxInstallments: 1,
      minInstallmentCents: 0,
      threeDSecure: 'required',
      threeDSecureSession: 'SESSAO',
    }),
    installments: 1,
    amountCents: 12_000,
    currency: 'BRL',
    environment: 'SANDBOX',
    customer: { name: 'Maria', phone: '11999999999' },
  }).then((result) => {
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.reason, 'three_ds_rejected');
    assert.equal(
      (sdk as unknown as { seen: unknown[] }).seen.length,
      0,
      'o cartao nao pode ser cifrado depois de o banco recusar',
    );
  });
});

test('com 3DS exigido e autenticado, o identificador acompanha o blob', async () => {
  const sdk = fakeSdk({
    setUp: () => undefined,
    authenticate3DS: async () => ({
      status: 'AUTH_FLOW_COMPLETED',
      id: 'AUTH-123',
    }),
  });

  const result = await prepareCardPayment({
    sdk,
    fields: CARTAO,
    policy: onlineCardPolicy({
      mode: 'offered',
      publicKey: 'CHAVE',
      maxInstallments: 1,
      minInstallmentCents: 0,
      threeDSecure: 'required',
      threeDSecureSession: 'SESSAO',
    }),
    installments: 1,
    amountCents: 12_000,
    currency: 'BRL',
    environment: 'SANDBOX',
    customer: { name: 'Maria', phone: '11999999999' },
  });

  assert.ok(result.ok);
  assert.equal(result.sealed.authenticationId, 'AUTH-123');
});

test('SDK sem 3DS quando a filial exige nao segue em frente', async () => {
  /*
   * Falha fechada: uma versão da biblioteca sem `authenticate3DS` é uma
   * cobrança sem autenticação, e o estorno por contestação é do lojista.
   */
  const result = await prepareCardPayment({
    sdk: fakeSdk(),
    fields: CARTAO,
    policy: onlineCardPolicy({
      mode: 'offered',
      publicKey: 'CHAVE',
      maxInstallments: 1,
      minInstallmentCents: 0,
      threeDSecure: 'required',
      threeDSecureSession: 'SESSAO',
    }),
    installments: 1,
    amountCents: 12_000,
    currency: 'BRL',
    environment: 'SANDBOX',
    customer: { name: 'Maria', phone: '11999999999' },
  });

  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.reason, 'three_ds_failed');
});

test('sem 3DS a cifra acontece direto, e sem identificador inventado', async () => {
  const sdk = fakeSdk();
  const result = await prepareCardPayment({
    sdk,
    fields: CARTAO,
    policy: POLITICA,
    installments: 2,
    amountCents: 12_000,
    currency: 'BRL',
    environment: 'SANDBOX',
    customer: { name: 'Maria', phone: '11999999999' },
  });

  assert.ok(result.ok);
  // `null` e não uma string vazia: afirmar ao servidor uma autenticação que
  // não houve seria mentir sobre quem carrega o risco da transação.
  assert.equal(result.sealed.authenticationId, null);
});

test('o cartao entra no corpo SEM tocar no comando congelado', () => {
  /*
   * O `snapshot` é o comando gravado em `localStorage` por sete dias, para o
   * caso de a rede cair no meio do envio. O blob do cartão não pode morar lá:
   * é dado de portador sobrevivendo ao pedido e a quem pegar o celular depois
   * — e, sendo de uso único, guardá-lo não compra nem a recuperação que
   * justificaria o risco.
   *
   * Aqui se prova as duas metades: o cartão APARECE no corpo enviado, e o
   * snapshot original continua byte a byte igual.
   */
  const snapshot = '{"clientRequestId":"abc","elapsedMs":1234,"items":[{"q":1}]}';
  const corpo = sealCardIntoSnapshot(snapshot, {
    encrypted: 'BLOB',
    installments: 3,
    authenticationId: null,
  });

  const enviado = JSON.parse(corpo);
  assert.deepEqual(enviado.card, {
    encrypted: 'BLOB',
    installments: 3,
    authenticationId: null,
  });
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
      () => sealCardIntoSnapshot(ruim, { encrypted: 'B', installments: 1 }),
      /snapshot_not_sealable/,
    );
  }
});

/**
 * O CÓDIGO SEM OS COMENTÁRIOS — e esta é a diferença entre um contrato de
 * fonte útil e um que ninguém consegue manter.
 *
 * As proibições abaixo são sobre o que o programa FAZ. Um comentário que
 * explica "aqui não pode haver `console.log`" contém a própria string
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

test('CONTRATO: so um arquivo desta loja chama o cifrador do provedor', () => {
  /*
   * `encryptCard` é o único ponto do código que vê o número do cartão. Uma
   * segunda chamada em outro lugar seria uma segunda fronteira de escopo PCI,
   * criada sem ninguém decidir isso.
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
      !fonteDe(arquivo).includes('encryptCard'),
      `${arquivo} chama encryptCard: a criptografia mora so em card-tokenization.ts`,
    );
  }
  assert.ok(fonteDe('./card-tokenization.ts').includes('encryptCard'));
});

test('CONTRATO: o modulo do cartao nao registra, nao guarda e nao mede nada', () => {
  /*
   * Um `console.log` de depuração, um `localStorage` de conveniência ou uma
   * telemetria bem-intencionada, em QUALQUER um destes três arquivos, põem o
   * número do cartão num lugar onde ele não pode estar — e nenhum teste de
   * comportamento reprovaria por isso.
   */
  for (const arquivo of [
    './card-tokenization.ts',
    './card-form.ts',
    '../components/CardPaymentForm.tsx',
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

test('CONTRATO: os campos do cartao nao existem fora do formulario', () => {
  /*
   * `CardFields` sai do formulário para exatamente um destino: o cifrador. Se
   * o tipo aparecer no `App`, no checkout ou no `api.ts`, alguém abriu um
   * caminho para o PAN subir a árvore de componentes.
   */
  for (const arquivo of [
    '../api.ts',
    '../App.tsx',
    '../screens/CheckoutScreen.tsx',
    './public-order-transaction.ts',
  ]) {
    const fonte = fonteDe(arquivo);
    for (const proibido of ['CardFields', 'securityCode', 'cc-number']) {
      assert.ok(
        !fonte.includes(proibido),
        `${arquivo} menciona ${proibido}: os campos do cartao nao sobem do formulario`,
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

test('CONTRATO: a CSP permite exatamente a origem que o SDK usa', () => {
  /*
   * Três arquivos precisam concordar byte a byte: a constante do carregador, a
   * CSP do build e o espelho hermético do release candidate. Divergir produz
   * uma tela que aceita os dados e falha no último toque, com o navegador
   * barrando antes de qualquer byte sair — ou, no candidato, um build que
   * morre em HERMETIC_VITE_MENU_CSP_MISMATCH.
   */
  assert.ok(CARD_SDK_URL.startsWith(`${CARD_SDK_ORIGIN}/`));
  const vite = fonteDe('../../vite.config.ts');
  assert.ok(vite.includes(`const CARD_SDK_ORIGIN = '${CARD_SDK_ORIGIN}'`));
  assert.ok(vite.includes("`script-src 'self' ${CARD_SDK_ORIGIN}`"));
  assert.ok(vite.includes('`frame-src ${CARD_SDK_ORIGIN}`'));

  const hermetico = fonteDe('../../../../scripts/lib/hermetic-vite-build.mjs');
  assert.ok(
    hermetico.includes(`const MENU_CARD_SDK_ORIGIN = "${CARD_SDK_ORIGIN}"`),
    'o espelho hermetico aponta para outra origem que a do build',
  );
});
