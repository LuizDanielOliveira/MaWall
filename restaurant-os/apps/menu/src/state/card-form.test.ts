import assert from 'node:assert/strict';
import test from 'node:test';
import {
  brandShape,
  cardFieldError,
  coerceInstallments,
  detectBrand,
  expiryState,
  installmentPlan,
  isValidHolder,
  isValidTaxId,
  maskCardNumber,
  maskExpiry,
  maskTaxId,
  passesLuhn,
} from './card-form.ts';

/**
 * O que estes testes protegem: o cliente descobre o erro de digitação ANTES de
 * o cartão sair do aparelho.
 *
 * Toda validação que falta aqui vira a mesma cena: dezesseis dígitos
 * digitados, "Pagar" apertado, uma ida ao provedor e uma recusa sem motivo —
 * indistinguível, para quem está do outro lado, de "seu cartão não tem
 * limite". O cliente não tenta de novo: ele fecha a aba.
 *
 * Nenhum dos números abaixo é um cartão de verdade. São os PANs de teste
 * publicados pelas bandeiras, que passam no Luhn e não pertencem a ninguém.
 */

test('o Luhn pega o digito trocado, que e o erro real de digitacao', () => {
  assert.equal(passesLuhn('4111111111111111'), true);
  // Um dígito trocado no meio: a única diferença entre um cartão bom e uma
  // recusa que o cliente lê como "sem limite".
  assert.equal(passesLuhn('4111111111111112'), false);
  assert.equal(passesLuhn('5555555555554444'), true);
  assert.equal(passesLuhn('378282246310005'), true);
  assert.equal(passesLuhn(''), false);
  assert.equal(passesLuhn('4111'), false);
});

test('a bandeira decide quantos digitos tem o codigo de seguranca', () => {
  /*
   * O AMEX E O CASO QUE QUEBRA UM CAMPO FIXO DE TRES.
   *
   * Um `maxLength=3` recusa o quarto dígito em silêncio: o cliente digita
   * quatro, vê três, e a cobrança volta recusada. É a falha mais barata de
   * evitar e a mais cara de descobrir.
   */
  assert.equal(detectBrand('378282246310005'), 'amex');
  assert.equal(brandShape('378282246310005').cvcLength, 4);
  assert.equal(brandShape('4111111111111111').cvcLength, 3);

  assert.equal(detectBrand('4111111111111111'), 'visa');
  assert.equal(detectBrand('5555555555554444'), 'mastercard');
  // Faixa nova da Mastercard (2-series). Sem ela, um cartão emitido depois de
  // 2017 cai em `unknown`.
  assert.equal(detectBrand('2223003122003222'), 'mastercard');
  assert.equal(detectBrand('6362970000457013'), 'elo');
  assert.equal(detectBrand('6062825624254001'), 'hipercard');
  assert.equal(detectBrand('30569309025904'), 'diners');
});

test('bandeira desconhecida NAO bloqueia o pagamento', () => {
  /*
   * Bandeiras regionais nascem toda hora e a nossa tabela de prefixos envelhece
   * sozinha. Recusar aqui seria perder a venda por causa de uma lista
   * desatualizada — quem decide de verdade é o emissor.
   */
  const desconhecido = '9111111111111110';
  assert.equal(detectBrand(desconhecido), 'unknown');
  assert.equal(passesLuhn(desconhecido), true);
  assert.equal(
    cardFieldError(
      {
        number: desconhecido,
        expiry: '12/30',
        cvc: '123',
        holder: 'MARIA SOUZA',
        taxId: '11144477735',
      },
      new Date('2026-08-18T12:00:00Z'),
    ),
    null,
  );
});

test('o numero se agrupa como o cartao, inclusive no 4-6-5 do Amex', () => {
  assert.equal(maskCardNumber('4111111111111111'), '4111 1111 1111 1111');
  // Agrupar o Amex em 4-4-4-4 faz o cliente achar que digitou errado e apagar
  // tudo — e é o único cartão em que isso acontece.
  assert.equal(maskCardNumber('378282246310005'), '3782 822463 10005');
  assert.equal(maskCardNumber('4111 1111'), '4111 1111');
  // Colado do app do banco, com traços: aceita em vez de recusar.
  assert.equal(maskCardNumber('4111-1111-1111-1111'), '4111 1111 1111 1111');
  // Não deixa passar do comprimento da bandeira.
  assert.equal(maskCardNumber('41111111111111119999'), '4111 1111 1111 1111');
});

test('a validade poe a barra sozinha, porque o teclado do celular nao a tem', () => {
  assert.equal(maskExpiry('1'), '1');
  // `3` só pode ser março: completar poupa um toque e evita o `3/` que o
  // cliente lê como erro.
  assert.equal(maskExpiry('3'), '03/');
  assert.equal(maskExpiry('12'), '12');
  assert.equal(maskExpiry('1230'), '12/30');
  assert.equal(maskExpiry('12/30'), '12/30');
  assert.equal(maskExpiry('123099'), '12/30');
});

test('o cartao vale ate o ULTIMO dia do mes impresso', () => {
  const dentro = new Date('2026-08-18T12:00:00Z');
  /*
   * Recusar no dia 1º custaria um mês inteiro de validade de todo cliente — e
   * o mês corrente é justamente quando as pessoas trocam de cartão.
   */
  assert.equal(expiryState('08/26', dentro), 'ok');
  assert.equal(expiryState('08/26', new Date('2026-08-31T23:00:00Z')), 'ok');
  assert.equal(expiryState('08/26', new Date('2026-09-01T00:00:00Z')), 'past');
  assert.equal(expiryState('07/26', dentro), 'past');
  assert.equal(expiryState('13/30', dentro), 'malformed');
  assert.equal(expiryState('00/30', dentro), 'malformed');
  assert.equal(expiryState('1/30', dentro), 'malformed');
});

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
   * Um só, e não a lista inteira: pintar cinco erros de uma vez faz o cliente
   * reler o formulário todo, e o foco só cabe em um lugar. Acusar o CPF de um
   * cartão cujo número está errado é mandar corrigir a coisa errada.
   */
  const agora = new Date('2026-08-18T12:00:00Z');
  const tudoErrado = {
    number: '4111111111111112',
    expiry: '13/20',
    cvc: '1',
    holder: 'X',
    taxId: '1',
  };
  assert.equal(cardFieldError(tudoErrado, agora)?.field, 'number');
  assert.equal(
    cardFieldError({ ...tudoErrado, number: '4111111111111111' }, agora)?.field,
    'expiry',
  );
  assert.equal(
    cardFieldError(
      { ...tudoErrado, number: '4111111111111111', expiry: '12/30' },
      agora,
    )?.field,
    'cvc',
  );
  assert.equal(
    cardFieldError(
      {
        ...tudoErrado,
        number: '4111111111111111',
        expiry: '12/30',
        cvc: '123',
      },
      agora,
    )?.field,
    'holder',
  );
  assert.equal(
    cardFieldError(
      {
        number: '4111111111111111',
        expiry: '12/30',
        cvc: '123',
        holder: 'MARIA SOUZA',
        taxId: '11144477734',
      },
      agora,
    )?.field,
    'taxId',
  );
  assert.equal(
    cardFieldError(
      {
        number: '4111 1111 1111 1111',
        expiry: '12/30',
        cvc: '123',
        holder: 'MARIA SOUZA',
        taxId: '111.444.777-35',
      },
      agora,
    ),
    null,
  );
});

test('o CVV de tres digitos NAO passa num Amex', () => {
  // O caso que um campo fixo de três dígitos esconde: o cartão é bom, o código
  // está incompleto, e a recusa vem do emissor sem explicação.
  const amex = {
    number: '378282246310005',
    expiry: '12/30',
    cvc: '123',
    holder: 'MARIA SOUZA',
    taxId: '11144477735',
  };
  assert.equal(
    cardFieldError(amex, new Date('2026-08-18T12:00:00Z'))?.field,
    'cvc',
  );
  assert.equal(
    cardFieldError(
      { ...amex, cvc: '1234' },
      new Date('2026-08-18T12:00:00Z'),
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
