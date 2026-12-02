import type { ChannelKey } from './owner.types';

/**
 * As frases que o servidor entrega PRONTAS ao app do dono (`note` dos canais,
 * `title`/`detail` dos avisos e a mensagem de erro de cada canal na pausa).
 *
 * Regras da casa para texto de tela: frase curta, que caiba em 2 linhas a
 * 360 px, sem reticencias e sem jargao interno ("filial", "conexao", "marca
 * principal" nao aparecem; diz "loja", o nome da marca, "iFood").
 */

export const PARTNER_NAME: Record<Exclude<ChannelKey, 'online'>, string> = {
  ifood: 'iFood',
  ninetynine: '99Food',
};

/** "o iFood" / "a 99Food". */
function withArticle(channel: ChannelKey): string {
  return channel === 'ninetynine' ? 'a 99Food' : 'o iFood';
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const NOTE = {
  ninetynineNoDeadline: 'A 99Food só fecha até você reabrir.',
  partnerClosed: (channel: ChannelKey) =>
    channel === 'ninetynine'
      ? 'Fechada pela própria 99Food: abra no app da 99Food.'
      : 'Fechada pelo próprio iFood: abra no app do iFood.',
  partnerPenalty: (channel: ChannelKey) =>
    `Pausada pel${channel === 'ninetynine' ? 'a própria 99Food' : 'o próprio iFood'}: volta sozinha quando a pausa acabar.`,
  pausedOutside: (channel: ChannelKey) =>
    `Pausada fora do MaWall: reabra no app d${channel === 'ninetynine' ? 'a 99Food' : 'o iFood'}.`,
  partnerSilent: (channel: ChannelKey) =>
    `${capitalized(withArticle(channel))} não respondeu agora.`,
  partnerOff: (channel: ChannelKey) =>
    `${capitalized(withArticle(channel))} está desligad${channel === 'ninetynine' ? 'a' : 'o'} no MaWall: veja no painel.`,
  partnerNotAllowed: (channel: ChannelKey) =>
    `Pausar ${withArticle(channel)} por aqui não está liberado para você.`,
  onlineOff: 'Esta loja está desligada: ligue pelo painel.',
  onlineOutsideHours: 'Fora do horário de funcionamento.',
  onlineAllTogether: 'Todas as lojas online estão pausadas juntas.',
} as const;

/** As frases de erro de cada canal na resposta de pausar/reabrir. */
export const WRITE_ERROR = {
  storeNotFound: 'Esta loja não existe mais.',
  storeOff: 'Esta loja está desligada: ligue pelo painel.',
  notConnected: (channel: ChannelKey) =>
    channel === 'online'
      ? 'A loja online não está ligada.'
      : `${capitalized(withArticle(channel))} não está ligad${channel === 'ninetynine' ? 'a' : 'o'} nesta loja.`,
  notAllowed: (channel: ChannelKey) =>
    `Você não pode pausar ${channel === 'online' ? 'a loja online' : withArticle(channel)} por aqui.`,
  partnerClosed: (channel: ChannelKey) =>
    channel === 'ninetynine'
      ? 'A 99Food fechou a loja: abra no app da 99Food.'
      : 'O iFood fechou a loja: abra no app do iFood.',
  pausedOutside: (channel: ChannelKey) =>
    `Continua pausada fora do MaWall: reabra no app d${channel === 'ninetynine' ? 'a 99Food' : 'o iFood'}.`,
  overlapKept: (channel: ChannelKey, until: string | null) =>
    until
      ? `${capitalized(withArticle(channel))} não deixou trocar o prazo: segue pausada até ${until}.`
      : `${capitalized(withArticle(channel))} não deixou trocar o prazo: segue pausada.`,
  rateLimited: (channel: ChannelKey) =>
    `${capitalized(withArticle(channel))} aceita uma mudança por minuto. Tente de novo em 1 min.`,
  unconfirmed: (channel: ChannelKey) =>
    `${capitalized(withArticle(channel))} não confirmou. Confira antes de tentar de novo.`,
  blocked: (channel: ChannelKey) =>
    `${capitalized(withArticle(channel))} está bloquead${channel === 'ninetynine' ? 'a' : 'o'} no MaWall agora.`,
  unsupported: (channel: ChannelKey) =>
    `${capitalized(withArticle(channel))} não aceita pausa por aqui.`,
  partnerFailed: (channel: ChannelKey) =>
    `${capitalized(withArticle(channel))} não aceitou agora. Tente de novo.`,
  branchPause:
    'Todas as lojas online estão pausadas juntas: reabra todas de uma vez.',
  onlineFailed: 'A loja online não mudou agora. Tente de novo.',
} as const;

export const UNTIL_CLOSE_WITHOUT_HOURS =
  'Sem horário de fechamento hoje: escolha um prazo.';
