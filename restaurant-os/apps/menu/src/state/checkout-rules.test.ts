import assert from 'node:assert/strict';
import test from 'node:test';
import { changeLimitFor, submitBlock, validateChange } from './checkout-rules.ts';
import { money } from '../format.ts';
import { t } from '../strings.ts';

/**
 * O que estes testes protegem: NENHUM caminho de submit atravessa as travas do
 * botao. O botao ja bloqueia com `disabled` e com o slot do CTA, mas Enter e
 * submit programatico chegam ao handler direto — e o handler repete tudo por
 * `submitBlock`, que e puro e mora aqui justamente para ser provado por
 * comando (o gate de navegador nao alcanca esta loja).
 */

const BRL = { currency: 'BRL', locale: 'pt-BR' };

test('teto zero só aceita valor exato; limite exato passa e um centavo acima não', () => {
  for (const maxChangeCents of [0, 500, 10_000]) {
    const base = { needsChange: true, totalCents: 4_500, maxChangeCents, ...BRL };
    assert.equal(validateChange({ ...base, tendered: ((4_500 + maxChangeCents) / 100).toFixed(2).replace('.', ',') }), null);
    assert.notEqual(validateChange({ ...base, tendered: ((4_501 + maxChangeCents) / 100).toFixed(2).replace('.', ',') }), null);
  }
});

test('retirada usa política do caixa; entrega conserva teto e API N-1 é compatível', () => {
  const store = { maxChangeCents: 10_000, pickupMaxChangeCents: 0 };
  assert.equal(changeLimitFor(store, 'PICKUP'), 0);
  assert.equal(changeLimitFor(store, 'DELIVERY'), 10_000);
  assert.equal(changeLimitFor({ maxChangeCents: 500 }, 'PICKUP'), 500);
});

test('dinheiro sem escolha de troco bloqueia o envio', () => {
  // `needsChange === null` = o cliente escolheu dinheiro e NAO respondeu se
  // precisa de troco. Mandar assim faria o entregador sair sem saber quanto
  // levar — o servidor tambem recusa, mas descobrir la e descobrir depois de
  // digitar o formulario inteiro.
  assert.equal(
    validateChange({
      needsChange: null,
      tendered: '',
      totalCents: 5_000,
      maxChangeCents: 10_000,
      ...BRL,
    }),
    t.payment.changeRequired,
  );
});

test('as outras respostas do troco continuam com as regras do servidor', () => {
  const base = { totalCents: 5_000, maxChangeCents: 10_000, ...BRL };
  // "Levo o valor certo": nada a validar.
  assert.equal(validateChange({ needsChange: false, tendered: '', ...base }), null);
  // Precisa de troco com valor valido acima do total: passa.
  assert.equal(
    validateChange({ needsChange: true, tendered: '60,00', ...base }),
    null,
  );
  // Valor ilegivel, abaixo do total e troco acima do teto da filial: bloqueiam.
  assert.equal(
    validateChange({ needsChange: true, tendered: 'abc', ...base }),
    t.payment.changeInvalid,
  );
  assert.equal(
    validateChange({ needsChange: true, tendered: '40,00', ...base }),
    t.payment.changeTooLow(money(5_000, BRL)),
  );
  assert.equal(
    validateChange({
      needsChange: true,
      tendered: '200,00',
      ...base,
    }),
    t.payment.changeTooHigh(money(10_000, BRL)),
  );
});

/** Um envio que passaria em tudo — cada caso quebra UMA trava. */
function prontoParaEnviar() {
  return {
    availability: 'open' as const,
    hasStore: true,
    itemCount: 2,
    minimumReached: true,
    maximumBlocked: false,
    fulfillment: 'DELIVERY' as const,
    storeFulfillment: { pickup: true, delivery: true },
    addressReady: true,
    phoneValid: true,
    nameValid: true,
    changeError: null,
  };
}

test('formulario valido nao e bloqueado', () => {
  assert.equal(submitBlock(prontoParaEnviar()), null);
});

test('scheduling cannot turn an unknown or stale store into an available store', () => {
  for (const availability of ['unknown', 'stale'] as const) {
    assert.deepEqual(submitBlock({ ...prontoParaEnviar(), availability,
      scheduledForValidWindow: true }), { title: t.errors.storeUnavailable });
  }
});

test('Enter com a loja fechada (ou incerta) nao envia', () => {
  for (const availability of ['closed', 'unknown', 'stale'] as const) {
    assert.deepEqual(
      submitBlock({ ...prontoParaEnviar(), availability }),
      { title: t.errors.storeUnavailable },
      availability,
    );
  }
});

test('a loja fechada deixa passar o pedido AGENDADO, e so ele', () => {
  /*
   * A TERCEIRA PAREDE DO LADO DO CLIENTE (29/08/2026).
   *
   * O servidor inverteu a ordem e passou a aceitar o agendado para uma janela
   * futura aberta com a loja fechada. Do lado de ca havia tres paredes — o
   * campo escondido, o botao desabilitado e ESTA —, e qualquer uma delas de pe
   * mantinha a inversao inalcancavel.
   *
   * O CONTRAPESO E O SEGUNDO CASO: sem ele este teste provaria "loja fechada
   * aceita", que e o defeito oposto e pior. O pedido IMEDIATO com a loja
   * fechada continua batendo na parede, e e a mesma regra do servidor.
   */
  const fechada = { ...prontoParaEnviar(), availability: 'closed' as const };

  // Agendado para uma hora que passou nas travas da tela: atravessa.
  assert.equal(
    submitBlock({ ...fechada, scheduledForValidWindow: true }),
    null,
  );

  // Para agora, com a loja fechada: continua recusado, palavra por palavra.
  assert.deepEqual(submitBlock({ ...fechada, scheduledForValidWindow: false }), {
    title: t.errors.storeUnavailable,
  });
  // E ausente significa o que sempre significou — todo chamador anterior a
  // esta frente pede para agora.
  assert.deepEqual(submitBlock(fechada), {
    title: t.errors.storeUnavailable,
  });

  /*
   * O MOTIVO E O VERDADEIRO quando a pessoa ESTA agendando e errou a hora.
   *
   * "A loja esta fechada" ali manda conferir a coisa errada: ela sabe que esta
   * fechada — foi por isso que abriu o agendamento. O que ela precisa corrigir
   * e o horario, e e o horario que a frase tem de nomear.
   */
  assert.deepEqual(
    submitBlock({
      ...fechada,
      scheduledForValidWindow: false,
      scheduleError: t.schedule.tooSoon(30),
    }),
    { title: t.schedule.tooSoon(30) },
  );

  // A loja ABERTA nao muda em nada: o agendamento nunca foi a chave dela.
  assert.equal(
    submitBlock({ ...prontoParaEnviar(), scheduledForValidWindow: true }),
    null,
  );
});

test('Enter sem endereco confirmado na entrega nao envia', () => {
  assert.deepEqual(
    submitBlock({ ...prontoParaEnviar(), addressReady: false }),
    { title: t.checkout.needAddress },
  );
});

test('Enter abaixo do minimo (ou acima do teto) nao envia', () => {
  assert.deepEqual(
    submitBlock({ ...prontoParaEnviar(), minimumReached: false }),
    { title: t.errors.minimumOrder },
  );
  assert.deepEqual(
    submitBlock({ ...prontoParaEnviar(), maximumBlocked: true }),
    { title: t.errors.maximumOrder },
  );
});

test('sacola vazia e loja ausente respondem antes de qualquer campo', () => {
  assert.deepEqual(submitBlock({ ...prontoParaEnviar(), itemCount: 0 }), {
    title: t.errors.emptyOrder,
  });
  assert.deepEqual(submitBlock({ ...prontoParaEnviar(), hasStore: false }), {
    title: t.errors.emptyOrder,
  });
});

test('modalidade que a loja desligou nao atravessa', () => {
  assert.deepEqual(
    submitBlock({
      ...prontoParaEnviar(),
      storeFulfillment: { pickup: true, delivery: false },
    }),
    { title: t.errors.fulfillmentUnavailable },
  );
  assert.deepEqual(
    submitBlock({
      ...prontoParaEnviar(),
      fulfillment: 'PICKUP',
      storeFulfillment: { pickup: false, delivery: true },
    }),
    { title: t.errors.fulfillmentUnavailable },
  );
});

test('telefone e nome invalidos bloqueiam e apontam o campo do foco', () => {
  assert.deepEqual(
    submitBlock({ ...prontoParaEnviar(), phoneValid: false }),
    { title: t.errors.phone, focus: 'phone' },
  );
  assert.deepEqual(submitBlock({ ...prontoParaEnviar(), nameValid: false }), {
    title: t.errors.name,
    focus: 'name',
  });
});

test('o erro de troco do dinheiro fecha a lista de travas', () => {
  assert.deepEqual(
    submitBlock({
      ...prontoParaEnviar(),
      changeError: t.payment.changeRequired,
    }),
    { title: t.payment.changeRequired },
  );
});

test('a ordem das travas e a da tela: loja antes de campo', () => {
  // Nao adianta acusar o telefone de um pedido que a loja fechada nao vai
  // receber — o primeiro motivo mostrado tem de ser o que resolve mais.
  assert.deepEqual(
    submitBlock({
      ...prontoParaEnviar(),
      availability: 'closed',
      phoneValid: false,
      changeError: t.payment.changeRequired,
    }),
    { title: t.errors.storeUnavailable },
  );
});

/*
 * ===========================================================================
 * O ACEITE DO AVISO DE PRIVACIDADE (LGPD-05, 02/09/2026)
 * ===========================================================================
 *
 * Ate esta data a loja publica nao registrava nada: o unico texto de
 * privacidade era uma frase dentro de um disclosure fechado, e
 * `Customer.privacyConsentAt` era lido pelo relatorio do titular sem NUNCA ter
 * sido escrito por um servico de aplicacao.
 *
 * A trava mora aqui, e nao so no `disabled` do botao, pelo mesmo motivo de
 * todas as outras: Enter e submit programatico chegam ao handler direto.
 */

test('sem o aceite do aviso, o envio nao atravessa nem por Enter', () => {
  assert.deepEqual(
    submitBlock({ ...prontoParaEnviar(), privacyAccepted: false }),
    { title: t.errors.privacyConsent, focus: 'privacy' },
  );
});

test('com o aceite, o envio segue', () => {
  assert.equal(
    submitBlock({ ...prontoParaEnviar(), privacyAccepted: true }),
    null,
  );
});

test('chamador que nao conhece o campo continua vendendo', () => {
  // `undefined` NAO e "nao aceitou". Ler a ausencia como recusa transformaria
  // um bundle antigo (ou um chamador que esta funcao nao conhece) numa loja
  // que nao vende — o pior desfecho possivel para uma frente de privacidade.
  assert.equal(submitBlock(prontoParaEnviar()), null);
});

test('o aceite e a ULTIMA trava: campo errado e acusado antes', () => {
  // Mandar "aceite o aviso" a quem digitou o telefone errado faria a pessoa
  // marcar a caixa, tocar em enviar de novo e so entao descobrir o telefone.
  assert.deepEqual(
    submitBlock({
      ...prontoParaEnviar(),
      phoneValid: false,
      privacyAccepted: false,
    }),
    { title: t.errors.phone, focus: 'phone' },
  );
});
