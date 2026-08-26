import assert from 'node:assert/strict';
import test from 'node:test';
import {
  coerceInstallments,
  holderFieldError,
  installmentPlan,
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
    holderFieldError({ holder: 'X', taxId: '1' })?.field,
    'holder',
  );
  assert.equal(
    holderFieldError({ holder: 'MARIA SOUZA', taxId: '11144477734' })?.field,
    'taxId',
  );
  assert.equal(
    holderFieldError({ holder: 'MARIA SOUZA', taxId: '111.444.777-35' }),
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
