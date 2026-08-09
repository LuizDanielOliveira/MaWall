/**
 * Gera o par de chaves VAPID que liga o aviso fora da tela.
 *
 * POR QUE ISTO E UM SCRIPT, e nao um passo de cadastro em algum site: Web Push
 * nao tem provedor. As chaves sao geradas AQUI, na maquina, e o servico de push
 * do proprio navegador (Google, Mozilla, Apple) aceita qualquer par valido. Nao
 * ha conta para criar, fatura para pagar nem termo para aceitar — e por isso ele
 * e o unico canal que alcanca uma pessoa fora do sistema hoje, com os provedores
 * de e-mail e WhatsApp ainda bloqueados.
 *
 * Uso, a partir de restaurant-os/:
 *   pnpm --filter api gerar:chaves-vapid
 *
 * Cole as duas linhas no .env do servidor (ou nas variaveis do Railway). A
 * PRIVADA e segredo: quem a tiver pode mandar aviso em nome do sistema para
 * qualquer aparelho inscrito. A publica vai para o navegador e nao protege nada.
 *
 * TROCAR O PAR DESCADASTRA TODO MUNDO. As inscricoes ja gravadas foram feitas
 * contra a chave publica antiga e param de funcionar — cada aparelho precisa se
 * inscrever de novo. Gere uma vez e guarde.
 */

import webpush from 'web-push';

const chaves = webpush.generateVAPIDKeys();

process.stdout.write(
  [
    '# Cole no .env do servidor. A privada e SEGREDO.',
    `VAPID_PUBLIC_KEY=${chaves.publicKey}`,
    `VAPID_PRIVATE_KEY=${chaves.privateKey}`,
    '# Contato de quem opera o servico (exigencia do protocolo VAPID).',
    '# Nao precisa ser uma caixa que recebe: e para o servico de push saber a',
    '# quem reclamar se este servidor abusar do canal.',
    'VAPID_SUBJECT=mailto:voce@seudominio.com',
    '',
  ].join('\n'),
);
