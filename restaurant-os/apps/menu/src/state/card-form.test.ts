import assert from 'node:assert/strict';
import test from 'node:test';
import {
  coerceInstallments,
  holderFieldError,
  installmentPlan,
  isValidEmail,
  isValidHolder,
  isValidTaxId,
  maskTaxId,
} from './card-form.ts';

/**
 * O QUE ESTES TESTES PROTEGEM: o pouco que ainda e nosso conferir.
 *
 * ESTE ARQUIVO ENCOLHEU JUNTO COM `card-form.ts`, na migracao para os Secure
 * Fields do Mercado Pago. Sairam os testes de Luhn, de bandeira por prefixo, de
 * mascara do numero e de validade — porque sairam as funcoes, e elas sairam
 * porque os tres campos que elas serviam viraram iframes do provedor. Quem
 * confere numero e validade agora e quem os recebe, e ele pinta o proprio erro
 * dentro do campo, em portugues.
 *
 * O QUE SOBROU E O QUE O PROVEDOR NAO COBRE: o nome impresso, o CPF do titular
 * e o plano de parcelamento, que e regra da filial e nao do banco. Toda
 * validacao que faltar aqui vira a mesma cena: o cliente preenche tudo, aperta
 * "Pagar", e leva uma recusa sem motivo — indistinguivel, para quem esta do
 * outro lado, de "seu cartao nao tem limite". Ele nao tenta de novo: fecha a
 * aba.
 */

test('o CPF do titular e conferido de verdade, com os dois digitos', () => {
  /*
   * O emissor confere o CPF contra o cartão, e um dígito trocado volta como
   * RECUSA — que o cliente lê como "sem limite". Conferir aqui transforma um
   * mistério num campo vermelho com o cursor dentro.
   */
  assert.equal(isValidTaxId('111.444.777-35'), true);
  assert.equal(isValidTaxId('111.444.777-36'), false);
  // Passa na conta dos verificadores e não é CPF de ninguém.
  assert.equal(isValidTaxId('111.111.111-11'), false);
  assert.equal(isValidTaxId('123'), false);
  assert.equal(maskTaxId('11144477735'), '111.444.777-35');
  assert.equal(maskTaxId('111444'), '111.444');
});

test('o nome impresso precisa de duas palavras', () => {
  assert.equal(isValidHolder('MARIA SOUZA'), true);
  assert.equal(isValidHolder('MARIA'), false);
  assert.equal(isValidHolder('  '), false);
});

test('os nomes-comando do sandbox do MP passam pela validacao', () => {
  // APRO/CONT/etc decidem o desfecho no modo teste do provedor; a regra de
  // duas palavras os barrava e o formulario impedia o proprio teste do trilho.
  assert.equal(isValidHolder('APRO'), true);
  assert.equal(isValidHolder('apro'), true);
  assert.equal(isValidHolder(' FUND '), true);
  // Um nome curto qualquer continua invalido: o allowlist e fechado.
  assert.equal(isValidHolder('ABCD'), false);
});


test('o erro apontado e o PRIMEIRO, na ordem da tela', () => {
  /*
   * Um so, e nao a lista inteira: pintar dois erros de uma vez faz o cliente
   * reler o formulario todo, e o foco so cabe em um lugar.
   *
   * A ORDEM ENCOLHEU DE CINCO PARA DOIS, e o que sumiu importa: numero,
   * validade e codigo de seguranca eram os tres primeiros, e agora sao
   * conferidos dentro dos iframes do provedor. Fingir aqui uma validacao que
   * nao temos como fazer daria ao checkout um "esta tudo certo" que o SDK
   * contradiz meio segundo depois — e o cliente veria dois veredictos opostos
   * sobre o mesmo campo.
   */
  assert.equal(
    holderFieldError({ holder: 'X', taxId: '1', email: '' })?.field,
    'holder',
  );
  assert.equal(
    holderFieldError({ holder: 'MARIA SOUZA', taxId: '11144477734', email: '' })
      ?.field,
    'taxId',
  );
  assert.equal(
    holderFieldError({
      holder: 'MARIA SOUZA',
      taxId: '111.444.777-35',
      email: '',
    }),
    null,
  );
  /*
   * O E-MAIL E O ULTIMO A RECLAMAR. Com o nome errado E o e-mail errado, quem
   * acende e o nome: o foco so cabe em um lugar, e ele tem de subir para o
   * primeiro campo quebrado, nao descer para o ultimo.
   */
  assert.equal(
    holderFieldError({ holder: 'X', taxId: '1', email: 'nao-e-email' })?.field,
    'holder',
  );
  assert.equal(
    holderFieldError({
      holder: 'MARIA SOUZA',
      taxId: '111.444.777-35',
      email: 'nao-e-email',
    })?.field,
    'email',
  );
});

test('e-mail VAZIO passa, e e a unica ausencia que o formulario aceita', () => {
  /*
   * O CAMPO E OPCIONAL DE PROPOSITO, e esta prova e o que impede alguem de
   * "arrumar" isso depois: obrigar e-mail num formulario de lanche perde mais
   * pedido do que o antifraude devolve. Nome e CPF em branco continuam sendo
   * erro; e-mail em branco e uma escolha do cliente.
   */
  const base = { holder: 'MARIA SOUZA', taxId: '111.444.777-35' };
  assert.equal(holderFieldError({ ...base, email: '' }), null);
  assert.equal(holderFieldError({ ...base, email: '   ' }), null);
  assert.equal(holderFieldError({ ...base, holder: '', email: '' })?.field, 'holder');
});

test('o e-mail e conferido de leve: recusa o erro de digitacao, aceita o exotico', () => {
  /*
   * DELIBERADAMENTE FROUXO. Uma regex severa recusaria e-mail VALIDO de
   * cliente pagante, e o cliente nao tem como argumentar com um campo
   * vermelho. O que precisa cair e o erro de digitacao real — sem arroba, sem
   * dominio, com espaco no meio — porque o servidor valida com `@IsEmail()` e
   * um endereco malformado nao vira "e-mail ignorado": vira 400 no pedido
   * inteiro, com o cartao ja tokenizado e nenhuma tela que explique o que
   * houve.
   */
  for (const bom of [
    'maria@casa.com',
    'maria.souza+pedido@sub.dominio.com.br',
    'a@b.co',
    '  maria@casa.com  ',
  ]) {
    assert.equal(isValidEmail(bom), true, bom);
  }
  for (const ruim of [
    '',
    '   ',
    'maria',
    'maria@',
    '@casa.com',
    'maria@casa',
    'ma ria@casa.com',
    'maria@casa .com',
    'maria@@casa.com',
    'maria@casa.',
  ]) {
    assert.equal(isValidEmail(ruim), false, JSON.stringify(ruim));
  }
  // O teto de 120 e o `@MaxLength(120)` do DTO. Cortar aqui e o que impede o
  // endereco colado com lixo no fim de derrubar o pedido inteiro no servidor.
  assert.equal(isValidEmail(`${'a'.repeat(110)}@casa.com`), true);
  assert.equal(isValidEmail(`${'a'.repeat(120)}@casa.com`), false);
});

test('em TESTE o nome do titular e um comando de quatro letras, e ele passa', () => {
  /*
   * O PROVEDOR DECIDE O DESFECHO PELO NOME. `APRO` aprova, `FUND` recusa por
   * limite, `CALL` manda ligar para o banco, `OTHE` recusa generico — quatro
   * letras, sem sobrenome. A regra de producao exige duas palavras e cinco
   * caracteres, entao ela recusava TODOS os valores documentados.
   *
   * O efeito era um sandbox inutilizavel: dava para vincular a conta de teste,
   * abrir o formulario, e nao exercitar UM cenario sequer — parecendo defeito
   * do provedor. Esta prova e o que impede a trava de voltar.
   */
  const teste = 'TEST-chave-publica-de-teste';
  for (const comando of ['APRO', 'OTHE', 'FUND', 'CALL', 'SECU', 'EXPI']) {
    assert.equal(
      holderFieldError(
        { holder: comando, taxId: '123.456.789-09', email: '' },
        teste,
      ),
      null,
      comando,
    );
  }
  // Vazio continua sendo erro: o provedor precisa de alguma coisa para ler.
  assert.equal(
    holderFieldError({ holder: '  ', taxId: '123.456.789-09', email: '' }, teste)
      ?.field,
    'holder',
  );
  // O CPF continua conferido em teste — o CPF de teste do provedor tem
  // digitos verificadores validos, entao nao ha o que afrouxar aqui.
  assert.equal(isValidTaxId('12345678909'), true);
  assert.equal(
    holderFieldError({ holder: 'APRO', taxId: '111.111.111-11', email: '' }, teste)
      ?.field,
    'taxId',
  );
});

test('PRODUCAO segue exigindo sobrenome, MENOS para os 8 nomes-comando do MP', () => {
  /*
   * A decisao anterior ("sem chave TEST- a regra vale inteira") quebrou no
   * mundo real: conta de teste vinculada por OAuth emite chave `APP_USR-...`,
   * e o formulario recusava `APRO` com o sandbox legitimamente ligado
   * (27/08/2026). O allowlist e FECHADO: qualquer outro nome de uma palavra
   * continua invalido, entao a trava nao vira porta em loja de verdade.
   */
  for (const chave of ['APP_USR-chave-de-producao', '']) {
    assert.equal(
      holderFieldError({ holder: 'APRO', taxId: '123.456.789-09', email: '' }, chave),
      null,
      chave || '(sem chave)',
    );
    assert.equal(
      holderFieldError({ holder: 'MARIA', taxId: '123.456.789-09', email: '' }, chave)
        ?.field,
      'holder',
      chave || '(sem chave)',
    );
  }
  assert.equal(
    holderFieldError(
      { holder: 'MARIA SOUZA', taxId: '123.456.789-09', email: '' },
      'APP_USR-chave-de-producao',
    ),
    null,
  );
});

test('o piso por parcela e da LOJA, e ele corta a lista', () => {
  /*
   * Sem o piso, um pedido de R$ 60 apareceria como "12x de R$ 5,00" — o que
   * custa à loja doze tarifas de antecipação para receber sessenta reais.
   */
  const plano = installmentPlan(6_000, {
    maxInstallments: 12,
    minInstallmentCents: 2_000,
  });
  assert.deepEqual(
    plano.map((option) => option.count),
    [1, 2, 3],
  );
  assert.equal(plano[2].amountCents, 2_000);
});

test('a vista NUNCA some, mesmo abaixo do piso', () => {
  // O piso governa o PARCELAMENTO. Travar o pagamento inteiro por causa dele
  // seria recusar o pedido pequeno de uma loja que aceita cartão.
  const plano = installmentPlan(1_500, {
    maxInstallments: 12,
    minInstallmentCents: 5_000,
  });
  assert.deepEqual(
    plano.map((option) => option.count),
    [1],
  );
  assert.equal(plano[0].amountCents, 1_500);
});

test('nenhuma parcela oferecida cobra a mais do que o total', () => {
  /*
   * Esta loja não repassa juros, então TODA opção tem de somar exatamente o
   * total. A sobra da divisão vai na primeira parcela — a convenção do
   * mercado, e a única que não deixa o cliente pagando um centavo a mais.
   */
  for (const total of [10_000, 10_001, 9_999, 33_333, 100]) {
    for (const option of installmentPlan(total, {
      maxInstallments: 12,
      minInstallmentCents: 0,
    })) {
      assert.equal(option.totalCents, total);
      const resto = total - option.amountCents * option.count;
      assert.ok(
        resto >= 0 && resto < option.count,
        `${option.count}x de ${option.amountCents} nao fecha ${total}`,
      );
    }
  }
});

test('a parcela escolhida se corrige quando a sacola encolhe', () => {
  // O cliente escolheu 6x e tirou um item: sem esta correção ele enviaria uma
  // parcela que já não existe, e a recusa viria do provedor.
  const plano = installmentPlan(6_000, {
    maxInstallments: 12,
    minInstallmentCents: 2_000,
  });
  assert.equal(coerceInstallments(6, plano), 1);
  assert.equal(coerceInstallments(3, plano), 3);
});

test('loja que so paga a vista nao mostra seletor de parcelas', () => {
  const plano = installmentPlan(50_000, {
    maxInstallments: 1,
    minInstallmentCents: 0,
  });
  assert.equal(plano.length, 1);
  assert.equal(plano[0].count, 1);
});
