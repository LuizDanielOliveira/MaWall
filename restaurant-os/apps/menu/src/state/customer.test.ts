import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CUSTOMER_TTL_MS,
  EMPTY_CUSTOMER,
  MAX_SAVED_ADDRESSES,
  forgetCustomer,
  hasStoredCustomer,
  newSavedAddressId,
  readCustomer,
  removeSavedAddress,
  upsertSavedAddress,
  writeCustomer,
  type MemoryStore,
  type SavedAddress,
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

/**
 * Um armazenamento POR CHAVE, e nao um valor unico: desde a v3 (29/09/2026) o
 * modulo le duas chaves — `shop:customer:v3` e a antiga `shop:customer:v2` —
 * e a migracao so pode ser provada se as duas puderem coexistir. `seed` sem
 * chave vai para a chave v2, que e onde todo aparelho anterior a v3 gravou.
 */
const V2_KEY = 'shop:customer:v2';
const V3_KEY = 'shop:customer:v3';

function fakeStore(
  seed?: string,
  seedKey: string = V2_KEY,
): MemoryStore & { dump: (key?: string) => string | null } {
  const values = new Map<string, string>();
  if (seed !== undefined) values.set(seedKey, seed);
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, next: string) => {
      values.set(key, next);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    // Sem chave: "ha QUALQUER coisa guardada?" — e o que os testes de esquecer
    // e de vencimento perguntam.
    dump: (key?: string) =>
      key === undefined
        ? (values.get(V3_KEY) ?? values.get(V2_KEY) ?? null)
        : (values.get(key) ?? null),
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
    addresses: [],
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

test('JSON quebrado remove a PII e a v2 residual, sem ressuscitar na proxima leitura', () => {
  for (const key of [V2_KEY, V3_KEY]) {
    const store = fakeStore(JSON.stringify({
      version: 2, remembered: true, name: 'Antiga', phone: '11987654321',
    }));
    store.setItem(key, '{"name":"Ana","phone":"11987654321"');

    assert.deepEqual(readCustomer(store), EMPTY_CUSTOMER);
    assert.equal(store.dump(V2_KEY), null);
    assert.equal(store.dump(V3_KEY), null);
    assert.deepEqual(readCustomer(store), EMPTY_CUSTOMER);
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

  store.setItem(V2_KEY, JSON.stringify({ version: 2, remembered: true, name: 'Antiga' }));
  writeCustomer({}, store, false);
  assert.equal(store.dump(V3_KEY), null);
  assert.equal(store.dump(V2_KEY), null);
  assert.doesNotThrow(() => writeCustomer({}, blockedStore, false));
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

for (const [version, key] of [[2, V2_KEY], [3, V3_KEY]] as const) {
  for (const expiresAt of [undefined, null, 'ontem']) {
    test(`v${version}: prazo ${String(expiresAt)} e migrado uma vez, sem renovacao por leitura`, () => {
      const store = fakeStore(JSON.stringify({
        version, remembered: true, name: 'Ana', phone: '11987654321',
        address: ENDERECO, expiresAt,
      }), key);

      assert.equal(readCustomer(store, T0).name, 'Ana');
      const migrated = JSON.parse(store.dump(key) ?? '{}');
      assert.equal(migrated.version, version);
      assert.equal(migrated.savedAt, T0);
      assert.equal(migrated.expiresAt, T0 + CUSTOMER_TTL_MS);
      assert.equal(readCustomer(store, T0 + CUSTOMER_TTL_MS - 1).phone, '11987654321');
      assert.equal(JSON.parse(store.dump(key) ?? '{}').expiresAt, migrated.expiresAt);
      assert.deepEqual(readCustomer(store, T0 + CUSTOMER_TTL_MS), EMPTY_CUSTOMER);
      assert.equal(store.dump(), null);
    });
  }

  test(`v${version}: escrita conhecida limita o prazo do legado`, () => {
    const store = fakeStore(JSON.stringify({
      version, remembered: true, name: 'Ana', phone: '11987654321', savedAt: T0,
    }), key);
    assert.equal(readCustomer(store, T0 + 1_000).name, 'Ana');
    assert.equal(JSON.parse(store.dump(key) ?? '{}').expiresAt, T0 + CUSTOMER_TTL_MS);
    assert.deepEqual(readCustomer(store, T0 + CUSTOMER_TTL_MS), EMPTY_CUSTOMER);
    assert.equal(store.dump(), null);
  });
}

test('legado que ja excedeu o prazo da escrita conhecida e removido na primeira leitura', () => {
  const store = fakeStore(JSON.stringify({
    version: 2, remembered: true, name: 'Ana', savedAt: T0, expiresAt: 'ontem',
  }));
  assert.deepEqual(readCustomer(store, T0 + CUSTOMER_TTL_MS), EMPTY_CUSTOMER);
  assert.equal(store.dump(), null);
});

test('sem conseguir persistir o prazo, remove o legado em vez de renova-lo a cada visita', () => {
  const store = fakeStore(JSON.stringify({ version: 2, remembered: true, name: 'Ana' }));
  store.setItem = () => { throw new DOMException('QuotaExceededError'); };
  assert.deepEqual(readCustomer(store, T0), EMPTY_CUSTOMER);
  assert.equal(store.dump(), null);
});

test('vencimento da v3 tambem remove a v2 residual para nao ressuscitar PII', () => {
  const store = fakeStore(JSON.stringify({ version: 2, remembered: true, name: 'Antiga' }));
  store.setItem(V3_KEY, JSON.stringify({ version: 3, remembered: true, name: 'Nova', expiresAt: T0 }));
  assert.deepEqual(readCustomer(store, T0), EMPTY_CUSTOMER);
  assert.equal(store.dump(V2_KEY), null);
  assert.equal(store.dump(V3_KEY), null);
  assert.deepEqual(readCustomer(store, T0 + 1), EMPTY_CUSTOMER);
});

/*
 * ===========================================================================
 * v3 — A AGENDA DE ENDERECOS E A MIGRACAO DO ENVELOPE (Loja App v5, 29/09/2026)
 * ===========================================================================
 *
 * O que estes testes protegem: (1) o aparelho que gravou v2 continua sendo
 * lido, sem apagar nada ate a primeira escrita; (2) a primeira escrita grava
 * v3 e tira a chave v2 do aparelho; (3) a agenda tem teto de tres e sanea
 * cada entrada com a mesma postura defensiva do resto do modulo; (4) tudo
 * vence junto e tudo e esquecido junto.
 */

const CASA: SavedAddress = { id: 'a-casa', label: 'Casa', ...ENDERECO };
const TRABALHO: SavedAddress = {
  id: 'a-trab',
  label: 'Trabalho',
  postalCode: '04538132',
  number: '1000',
  complement: '12o andar',
  reference: '',
};
const MAE: SavedAddress = {
  id: 'a-mae',
  label: 'Casa da mae',
  postalCode: '05407002',
  number: '55',
  complement: '',
  reference: 'sobrado azul',
};

test('v2 -> v3: o envelope antigo e lido como esta, com a agenda vazia, e NAO e apagado na leitura', () => {
  const store = fakeStore(
    JSON.stringify({
      version: 2,
      remembered: true,
      name: 'Ana',
      phone: '11987654321',
      address: ENDERECO,
      savedAt: T0,
      expiresAt: T0 + CUSTOMER_TTL_MS,
    }),
  );

  const memory = readCustomer(store, T0);
  assert.equal(memory.name, 'Ana');
  assert.deepEqual(memory.address, ENDERECO);
  // O endereco confirmado NAO vira entrada da agenda sozinho: uma etiqueta
  // inventada seria mentira em metade dos casos.
  assert.deepEqual(memory.addresses, []);
  // A chave v2 continua la: um rollback do bundle encontra a memoria do
  // cliente onde a deixou.
  assert.notEqual(store.dump(V2_KEY), null);
  assert.equal(store.dump(V3_KEY), null);
});

test('v2 -> v3: a primeira escrita grava o envelope v3 e tira a chave v2 do aparelho', () => {
  const store = fakeStore(
    JSON.stringify({ version: 2, remembered: true, name: 'Ana', phone: '11987654321', address: ENDERECO }),
  );

  writeCustomer({ addresses: [CASA] }, store, true, T0);

  assert.equal(store.dump(V2_KEY), null);
  const envelope = JSON.parse(store.dump(V3_KEY) ?? '{}');
  assert.equal(envelope.version, 3);
  assert.equal(envelope.expiresAt, T0 + CUSTOMER_TTL_MS);
  // Nome, telefone e endereco confirmado atravessaram a migracao intactos.
  assert.deepEqual(readCustomer(store, T0), {
    name: 'Ana',
    phone: '11987654321',
    address: ENDERECO,
    remembered: true,
    addresses: [CASA],
  });
});

test('com as duas chaves presentes, a v3 vence — a v2 e so o passado', () => {
  const store = fakeStore(
    JSON.stringify({ version: 2, remembered: true, name: 'Antiga', phone: '', address: null }),
  );
  store.setItem(
    V3_KEY,
    JSON.stringify({ version: 3, remembered: true, name: 'Nova', phone: '', address: null, addresses: [] }),
  );
  assert.equal(readCustomer(store, T0).name, 'Nova');
});

test('envelope v3 nao reconhecido cai no vazio sem ler a v2 por baixo', () => {
  // Um v3 que existe mas nao e reconhecido (remembered falso) e o dono do
  // aparelho dizendo "nao lembre": nao pode ser contornado por uma v2
  // esquecida.
  const store = fakeStore(
    JSON.stringify({ version: 2, remembered: true, name: 'Antiga', phone: '', address: null }),
  );
  store.setItem(V3_KEY, JSON.stringify({ version: 3, remembered: false, name: 'X' }));
  assert.deepEqual(readCustomer(store, T0), EMPTY_CUSTOMER);
});

test('a agenda: ida e volta de ate tres enderecos etiquetados', () => {
  const store = fakeStore();
  writeCustomer({ name: 'Ana', addresses: [CASA, TRABALHO, MAE] }, store, true, T0);

  const memory = readCustomer(store, T0);
  assert.deepEqual(memory.addresses, [CASA, TRABALHO, MAE]);
  assert.equal(memory.addresses.length, MAX_SAVED_ADDRESSES);
  // A agenda sozinha ja e "algo guardado": o gesto de esquecer aparece.
  assert.ok(hasStoredCustomer({ ...EMPTY_CUSTOMER, remembered: true, addresses: [CASA] }));
});

test('a agenda e saneada entrada a entrada: sem id, sem etiqueta, sem CEP completo ou repetida, some', () => {
  const store = fakeStore(
    JSON.stringify({
      version: 3,
      remembered: true,
      name: 'Ana',
      phone: '',
      address: null,
      addresses: [
        CASA,
        { ...TRABALHO, id: '' },
        { ...TRABALHO, label: '   ' },
        { ...MAE, postalCode: '0540' },
        { ...CASA, label: 'Repetida' },
        'Rua X, 10',
        null,
        { ...TRABALHO, label: 'T'.repeat(80), complement: 'c'.repeat(200) },
      ],
    }),
    V3_KEY,
  );

  const { addresses } = readCustomer(store, T0);
  assert.equal(addresses.length, 2);
  assert.deepEqual(addresses[0], CASA);
  assert.equal(addresses[1].id, TRABALHO.id);
  // Tetos iguais aos dos campos da tela.
  assert.equal(addresses[1].label.length, 24);
  assert.equal(addresses[1].complement.length, 60);
});

test('a agenda nunca passa do teto, nem por envelope editado a mao', () => {
  const trinta = Array.from({ length: 30 }, (_, i) => ({
    ...CASA,
    id: `id-${i}`,
    label: `Endereco ${i}`,
  }));
  const store = fakeStore(
    JSON.stringify({ version: 3, remembered: true, name: '', phone: '', address: null, addresses: trinta }),
    V3_KEY,
  );
  assert.equal(readCustomer(store, T0).addresses.length, MAX_SAVED_ADDRESSES);
  // E a escrita tambem corta antes de gravar.
  writeCustomer({ addresses: trinta }, store, true, T0);
  assert.equal(JSON.parse(store.dump(V3_KEY) ?? '{}').addresses.length, MAX_SAVED_ADDRESSES);
});

test('upsert: id conhecido edita no lugar; novo entra no fim; cheia, a mais antiga sai', () => {
  let list = upsertSavedAddress([], CASA);
  list = upsertSavedAddress(list, TRABALHO);
  assert.deepEqual(list, [CASA, TRABALHO]);

  const trabalhoEditado = { ...TRABALHO, number: '2000' };
  list = upsertSavedAddress(list, trabalhoEditado);
  assert.deepEqual(list, [CASA, trabalhoEditado]);

  list = upsertSavedAddress(list, MAE);
  assert.equal(list.length, 3);
  const quarto: SavedAddress = { ...CASA, id: 'a-4', label: 'Academia' };
  list = upsertSavedAddress(list, quarto);
  assert.deepEqual(list.map((a) => a.id), [TRABALHO.id, MAE.id, quarto.id]);

  // Entrada invalida nao muda nada — e nao levanta.
  assert.deepEqual(upsertSavedAddress(list, { ...CASA, id: 'x', label: '' }), list);
  assert.deepEqual(upsertSavedAddress(list, { ...CASA, id: 'x', postalCode: '123' }), list);
});

test('remove: tira pelo id, e id desconhecido devolve a lista igual', () => {
  const list = [CASA, TRABALHO];
  assert.deepEqual(removeSavedAddress(list, TRABALHO.id), [CASA]);
  assert.deepEqual(removeSavedAddress(list, 'nao-existe'), list);
});

test('newSavedAddressId gera ids distintos e dentro do teto', () => {
  const ids = new Set(Array.from({ length: 50 }, () => newSavedAddressId()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.ok(id.length > 0 && id.length <= 64);
});

test('a agenda vence junto com o resto e e esquecida junto com o resto', () => {
  const store = fakeStore();
  writeCustomer({ name: 'Ana', addresses: [CASA] }, store, true, T0);

  assert.deepEqual(readCustomer(store, T0 + CUSTOMER_TTL_MS), EMPTY_CUSTOMER);
  assert.equal(store.dump(), null);

  writeCustomer({ name: 'Ana', addresses: [CASA] }, store, true, T0);
  forgetCustomer(store);
  assert.equal(store.dump(V3_KEY), null);
  assert.equal(store.dump(V2_KEY), null);
});

test('esquecer tambem apaga a chave v2 que sobrou de antes da migracao', () => {
  const store = fakeStore(
    JSON.stringify({ version: 2, remembered: true, name: 'Ana', phone: '', address: null }),
  );
  forgetCustomer(store);
  assert.equal(store.dump(V2_KEY), null);
  assert.deepEqual(readCustomer(store), EMPTY_CUSTOMER);
});
