import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CUSTOMER_TTL_MS,
  EMPTY_CUSTOMER,
  forgetCustomer,
  hasStoredCustomer,
  readCustomer,
  writeCustomer,
  type MemoryStore,
} from './customer.ts';

/**
 * O que estes testes protegem: o cliente que volta nao redigita, e a tela nao
 * quebra por causa do que esta guardado.
 *
 * O modo de quebrar e o mesmo da sacola, e por isso a postura e a mesma: o que
 * esta no aparelho pode ter sido escrito por uma versao anterior do app, ter
 * sobrado de outro formato ou ter sido editado a mao. Uma leitura ingenua
 * transforma isso em `undefined` dentro de um `value` de input controlado — o
 * React reclama, o campo vira nao-controlado, e o cliente perde o que digitou
 * no meio do pedido.
 *
 * A aba anonima merece um teste proprio porque ela nao "devolve vazio": ela
 * LEVANTA. Um `setItem` que joga precisa ser engolido, senao a pessoa que abre
 * o link numa janela privada nao consegue pedir.
 */

function fakeStore(seed?: string): MemoryStore & { dump: () => string | null } {
  let value = seed ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
    removeItem: () => {
      value = null;
    },
    dump: () => value,
  };
}

/** Aba anonima: toda operacao levanta, inclusive a leitura. */
const blockedStore: MemoryStore = {
  getItem: () => {
    throw new DOMException('SecurityError');
  },
  setItem: () => {
    throw new DOMException('QuotaExceededError');
  },
  removeItem: () => {
    throw new DOMException('SecurityError');
  },
};

const ENDERECO = {
  postalCode: '01310100',
  number: '1578',
  complement: 'apto 42',
  reference: 'portao verde',
};

test('aparelho novo devolve vazio, e nao undefined', () => {
  const memory = readCustomer(fakeStore());
  assert.deepEqual(memory, EMPTY_CUSTOMER);
  // O tipo dos tres campos importa: sao eles que entram no `value` de um input
  // controlado. `undefined` ali troca o campo de controlado para nao.
  assert.equal(typeof memory.name, 'string');
  assert.equal(typeof memory.phone, 'string');
  assert.equal(memory.address, null);
});

test('ida e volta: o que a tela gravou e o que a tela le', () => {
  const store = fakeStore();

  writeCustomer({ name: 'Ana Souza', phone: '11987654321' }, store, true);
  writeCustomer({ address: ENDERECO }, store, true);

  assert.deepEqual(readCustomer(store), {
    name: 'Ana Souza',
    phone: '11987654321',
    address: ENDERECO,
    remembered: true,
  });
});

test('gravar o endereco NAO apaga o nome escrito por outra tela', () => {
  const store = fakeStore();
  writeCustomer({ name: 'Ana Souza', phone: '11987654321' }, store, true);

  // O checkout e a tela de entrega sao telas diferentes e nenhuma conhece o
  // estado da outra. Escrever objeto inteiro de um lado zerava o outro — e o
  // sintoma aparecia so na volta de "Editar endereco".
  writeCustomer({ address: ENDERECO }, store, true);

  const memory = readCustomer(store);
  assert.equal(memory.name, 'Ana Souza');
  assert.equal(memory.phone, '11987654321');
});

test('telefone e CEP sao guardados so com digitos', () => {
  const store = fakeStore();
  writeCustomer(
    {
      phone: '(11) 98765-4321',
      address: { ...ENDERECO, postalCode: '01310-100' },
    },
    store,
    true,
  );

  const memory = readCustomer(store);
  // O servidor recebe digitos; guardar a mascara faria o valor lembrado
  // divergir do valor enviado, e a divergencia so apareceria no envio.
  assert.equal(memory.phone, '11987654321');
  assert.equal(memory.address?.postalCode, '01310100');
});

test('conteudo malformado e descartado em silencio, campo a campo', () => {
  const store = fakeStore(
    JSON.stringify({ version: 2, remembered: true, name: 42, phone: ['1', '1'], address: 'Rua X, 10' }),
  );

  const memory = readCustomer(store);

  assert.deepEqual(memory, { ...EMPTY_CUSTOMER, remembered: true });
});

test('endereco sem CEP completo nao volta para a tela', () => {
  const store = fakeStore(
    JSON.stringify({ version: 2, remembered: true, name: 'Ana', phone: '', address: { number: '1578' } }),
  );

  // Pre-preencher numero sem CEP monta um endereco que nao cota e nao entrega:
  // o cliente ve um campo preenchido e um bloqueio que nao explica nada.
  assert.equal(readCustomer(store).address, null);
  assert.equal(readCustomer(store).name, 'Ana');
});

test('JSON quebrado, lista e nulo caem no vazio sem levantar', () => {
  for (const lixo of ['{', 'null', '[]', '"texto"', '17']) {
    assert.deepEqual(
      readCustomer(fakeStore(lixo)),
      EMPTY_CUSTOMER,
      `nao pode quebrar com ${lixo}`,
    );
  }
});

test('valor absurdamente longo e cortado no mesmo teto do campo da tela', () => {
  const store = fakeStore();
  writeCustomer(
    {
      name: 'a'.repeat(500),
      phone: '9'.repeat(40),
      address: { ...ENDERECO, reference: 'r'.repeat(400) },
    },
    store,
    true,
  );

  const memory = readCustomer(store);
  assert.equal(memory.name.length, 80);
  assert.equal(memory.phone.length, 11);
  assert.equal(memory.address?.reference.length, 120);
});

test('aba anonima nao impede pedir: leitura, escrita e esquecer nao levantam', () => {
  assert.deepEqual(readCustomer(blockedStore), EMPTY_CUSTOMER);
  assert.doesNotThrow(() => writeCustomer({ name: 'Ana' }, blockedStore, true));
  assert.doesNotThrow(() => forgetCustomer(blockedStore));
  // Sem armazenamento nenhum (o `deviceStorage` devolve null) o caminho e o
  // mesmo: memoria vazia, e nada quebra.
  assert.deepEqual(readCustomer(null), EMPTY_CUSTOMER);
  assert.doesNotThrow(() => writeCustomer({ name: 'Ana' }, null, true));
  assert.doesNotThrow(() => forgetCustomer(null));
});

test('esquecer apaga tudo, sem deixar meia identidade', () => {
  const store = fakeStore();
  writeCustomer(
    { name: 'Ana', phone: '11987654321', address: ENDERECO },
    store,
    true,
  );
  assert.ok(hasStoredCustomer(readCustomer(store)));

  forgetCustomer(store);

  assert.equal(store.dump(), null);
  assert.deepEqual(readCustomer(store), EMPTY_CUSTOMER);
  assert.equal(hasStoredCustomer(readCustomer(store)), false);
});

test('so ha o que esquecer quando ha algo guardado', () => {
  assert.equal(hasStoredCustomer(EMPTY_CUSTOMER), false);
  assert.equal(hasStoredCustomer({ ...EMPTY_CUSTOMER, name: '  ' }), false);
  assert.equal(
    hasStoredCustomer({ ...EMPTY_CUSTOMER, name: 'Ana', remembered: true }),
    true,
  );
  assert.equal(
    hasStoredCustomer({ ...EMPTY_CUSTOMER, address: ENDERECO, remembered: true }),
    true,
  );
});

test('PII so e persistida depois de opt-in explicito', () => {
  const store = fakeStore();
  writeCustomer({ name: 'Ana', phone: '+55 11 98765-4321' }, store, false);
  assert.equal(store.dump(), null);

  writeCustomer({ name: 'Ana', phone: '+55 11 98765-4321' }, store, true);
  assert.equal(readCustomer(store).phone, '11987654321');
  assert.equal(readCustomer(store).remembered, true);
});

/*
 * ===========================================================================
 * O PRAZO DA IDENTIDADE (LGPD-06, 02/09/2026)
 * ===========================================================================
 *
 * Antes desta data este era o unico armazenamento da loja sem vencimento — e o
 * unico com nome, telefone e endereco de uma pessoa. Sacola (24 h), historico
 * (90 dias) e transacao do pedido (7 dias) ja carimbavam; a identidade nao.
 *
 * Os quatro casos abaixo cobrem as quatro respostas que o modulo precisa dar:
 * dentro do prazo devolve, no vencimento apaga, a escrita renova, e o envelope
 * antigo (sem carimbo) nao e apagado no dia do deploy.
 */

const T0 = 1_770_000_000_000;

test('dentro do prazo, a identidade continua sendo devolvida', () => {
  const store = fakeStore();
  writeCustomer(
    { name: 'Ana', phone: '11987654321', address: ENDERECO },
    store,
    true,
    T0,
  );

  const quaseVencendo = readCustomer(store, T0 + CUSTOMER_TTL_MS - 1);

  assert.equal(quaseVencendo.name, 'Ana');
  assert.equal(quaseVencendo.phone, '11987654321');
  assert.deepEqual(quaseVencendo.address, ENDERECO);
});

test('vencida, a identidade some da tela E do aparelho na mesma leitura', () => {
  const store = fakeStore();
  writeCustomer(
    { name: 'Ana', phone: '11987654321', address: ENDERECO },
    store,
    true,
    T0,
  );

  assert.deepEqual(readCustomer(store, T0 + CUSTOMER_TTL_MS), EMPTY_CUSTOMER);
  // A prova que importa: devolver vazio e deixar o nome no disco esconderia a
  // PII da tela sem tira-la do aparelho do proximo dono.
  assert.equal(store.dump(), null);
});

test('quem continua pedindo renova o prazo sem perceber', () => {
  const store = fakeStore();
  writeCustomer({ name: 'Ana', phone: '11987654321' }, store, true, T0);

  const depois = T0 + CUSTOMER_TTL_MS - 1_000;
  writeCustomer({ name: 'Ana' }, store, true, depois);

  assert.equal(readCustomer(store, T0 + CUSTOMER_TTL_MS + 1).name, 'Ana');
  assert.deepEqual(
    readCustomer(store, depois + CUSTOMER_TTL_MS),
    EMPTY_CUSTOMER,
  );
});

test('envelope antigo (sem carimbo) nao e apagado no dia do deploy', () => {
  const antigo = fakeStore(
    JSON.stringify({
      version: 2,
      remembered: true,
      name: 'Ana',
      phone: '11987654321',
      address: null,
    }),
  );

  assert.equal(readCustomer(antigo, T0).name, 'Ana');

  // A primeira escrita PROMOVE o envelope: dali em diante o prazo vale.
  writeCustomer({ name: 'Ana' }, antigo, true, T0);
  assert.deepEqual(readCustomer(antigo, T0 + CUSTOMER_TTL_MS), EMPTY_CUSTOMER);
});

test('carimbo ilegivel nao vira tela quebrada nem apagamento surpresa', () => {
  const store = fakeStore(
    JSON.stringify({
      version: 2,
      remembered: true,
      name: 'Ana',
      phone: '11987654321',
      address: null,
      expiresAt: 'ontem',
    }),
  );

  assert.equal(readCustomer(store, T0).name, 'Ana');
});
