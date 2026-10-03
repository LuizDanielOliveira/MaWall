import assert from 'node:assert/strict';
import test from 'node:test';
import { PRIVACY_NOTICE_VERSION, controllerIdentity } from './privacy-notice.ts';
import { noticePlainText, privacyNoticeSections } from './privacy-notice-text.ts';
import type { Store } from './api.ts';

/**
 * O QUE ESTES TESTES PROTEGEM (achado LGPD-05 em 02/09/2026; X12 em 02/10/2026).
 *
 * O aviso de privacidade desta loja nao pode voltar a ser uma frase solta: ele
 * precisa DIZER quem e o controlador, para que os dados servem, quem mais
 * participa, por quanto tempo ficam e como a pessoa exerce os direitos — e
 * precisa ter VERSAO, porque e ela que fica gravada no pedido e no cadastro e
 * prova QUAL texto esteve na tela.
 *
 * A VERSAO 2026-10-02 E O RASCUNHO APROVADO, PALAVRA POR PALAVRA
 * (`auditoria/loja-app-v5/correcoes-20261002/aviso-privacidade-v2026-10-02.md`).
 * O teste compara o texto INTEIRO: uma palavra trocada no codigo sem trocar a
 * versao faria o registro do aceite apontar para um texto que nunca existiu.
 * Mudar o texto e mudar a versao — e este teste junto, com o rascunho novo.
 */

const LOJA: Store = {
  name: 'Cantina do Bairro',
  addressLabel: 'Rua das Flores, 120 - Centro',
  contactPhone: '(11) 4002-8922',
} as unknown as Store;

/** O aviso inteiro em texto corrido: titulo, linhas e itens, um por linha. */
function plain(store: Store): string {
  const controller = controllerIdentity(store);
  assert.ok(controller);
  return privacyNoticeSections(controller).flatMap((section) => [
    section.title,
    ...(section.lead ? [noticePlainText(section.lead)] : []),
    ...(section.items ?? []).map((item) => `- ${noticePlainText(item)}`),
    ...(section.tail ? [noticePlainText(section.tail)] : []),
  ]).join('\n');
}

test('a versao do aviso e 2026-10-02, no formato que o servidor aceita', () => {
  // O servidor recusa qualquer outro formato (`CreatePublicOrderDto`). Um
  // texto livre aqui viraria 400 no envio, depois do formulario inteiro.
  assert.match(PRIVACY_NOTICE_VERSION, /^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/);
  assert.equal(PRIVACY_NOTICE_VERSION, '2026-10-02');
});

test('o controlador e o restaurante, com nome e endereco do perfil publico', () => {
  const controller = controllerIdentity(LOJA);
  assert.deepEqual(controller, {
    name: 'Cantina do Bairro',
    address: 'Rua das Flores, 120 - Centro',
    contactPhone: '(11) 4002-8922',
  });
});

test('perfil ainda carregando nao vira controlador inventado', () => {
  // `null` e melhor do que um nome generico: um aviso que identifica o
  // controlador como "a loja" nao identifica ninguem.
  assert.equal(controllerIdentity(null), null);
  assert.equal(controllerIdentity({ name: '   ' } as unknown as Store), null);
});

test('o aviso 2026-10-02 e o rascunho aprovado, palavra por palavra', () => {
  assert.equal(plain(LOJA), [
    'Quem cuida dos seus dados',
    'Quem trata seus dados é Cantina do Bairro, Rua das Flores, 120 - Centro. É o restaurante que recebe o seu pedido. O aplicativo da loja é fornecido pela MaWall, que opera o sistema em nome do restaurante.',
    'Para que usamos',
    '- Pedido: nome, telefone e endereço são usados para preparar, cobrar e entregar o pedido.',
    '- Conta: telefone e senha servem para você entrar. A conta guarda seus pedidos, endereços e pontos do Clube.',
    '- Clube: os pontos são calculados pelos pedidos que você faz com a conta.',
    '- Novidades e promoções: só se você marcar a opção no cadastro. Você pode desmarcar quando quiser, em Conta → Privacidade.',
    'Não vendemos seus dados.',
    'Quem mais participa',
    'Só o necessário para o pedido acontecer:',
    '- Mercado Pago: processa o pagamento online. Os dados do cartão são digitados direto no campo seguro do Mercado Pago. Se você salvar um cartão, quem guarda é o Mercado Pago. Nós guardamos só uma referência, nunca o número.',
    '- Cloudflare: faz a verificação anti-robô.',
    '- Mapbox: localiza o endereço de entrega.',
    '- Resend: envia o e-mail de recuperação de senha, quando você cadastrar um e-mail.',
    'Por quanto tempo',
    '- Pedidos: guardados pelo prazo da obrigação fiscal.',
    '- Conta e pontos: apagados depois de 24 meses sem nenhum pedido ou acesso.',
    '- Este aparelho: guarda nome, telefone e endereço por 30 dias, só se você marcar "Lembrar meus dados".',
    'Seus direitos',
    'Você pode ver, corrigir, levar ou apagar seus dados, e desmarcar as novidades:',
    '- pelo (11) 4002-8922;',
    '- em Conta → Privacidade → Excluir minha conta.',
    'Excluir a conta apaga os pontos do Clube.',
  ].join('\n'));
});

test('a frase que a versao 2026-09-02 tinha e que deixou de ser verdade nao volta', () => {
  // "Nao sao vendidos nem usados para propaganda" ficava ao lado da caixa de
  // novidades do cadastro. O aviso novo diz quando ha propaganda (so com a
  // caixa marcada) e que os dados nao sao vendidos.
  assert.doesNotMatch(plain(LOJA), /propaganda/);
  assert.match(plain(LOJA), /Não vendemos seus dados\./);
});

test('sem telefone nem endereco publicados, o aviso continua inteiro e sem buracos', () => {
  const text = plain({ name: 'Cantina do Bairro', addressLabel: null, contactPhone: null } as unknown as Store);
  // O canal do titular existe mesmo sem numero; nunca "undefined"/"null" nem
  // uma virgula orfa onde o endereco estaria.
  assert.match(text, /Quem trata seus dados é Cantina do Bairro\. É o restaurante/);
  assert.match(text, /- pelo canal de atendimento da loja;/);
  assert.doesNotMatch(text, /undefined|null|, \./);
});

test('o negrito do texto fixo nunca alcanca o que vem do cadastro da loja', () => {
  // Um asterisco no nome da loja e um asterisco — nao abre negrito no aviso.
  const controller = controllerIdentity({ name: 'Pizza *Top*', addressLabel: null, contactPhone: null } as unknown as Store);
  assert.ok(controller);
  const [first] = privacyNoticeSections(controller);
  assert.deepEqual(first.lead?.[1], ['Pizza *Top*', true]);
  assert.match(noticePlainText(first.lead!), /Pizza \*Top\*/);
});

test('m5 (UX da R1): o telefone da loja em "Seus direitos" vira link de ligar, sem mudar uma palavra do aviso', () => {
  const sections = privacyNoticeSections({ name: 'Cantina', address: null, contactPhone: '(11) 4002-8922' });
  const rights = sections.find((section) => section.title === 'Seus direitos')!;
  const phone = rights.items![0]!.find((segment) => typeof segment !== 'string')!;
  assert.deepEqual(phone, ['(11) 4002-8922', true, 'tel:+551140028922']);
  assert.equal(noticePlainText(rights.items![0]!), 'pelo (11) 4002-8922;');
  // Sem telefone publicado, nada de link: o canal de atendimento, em texto.
  const none = privacyNoticeSections({ name: 'Cantina', address: null, contactPhone: null }).find((section) => section.title === 'Seus direitos')!;
  assert.equal(none.items![0]![1]![2], undefined);
});
