import type { ChatWebSource } from './chat-web-research';

/**
 * A ALI CONFERE A PROPRIA RESPOSTA ANTES DE ENTREGAR.
 *
 * O validador de claims recusa toda frase com nome ou numero sem lastro. Isso
 * protege contra invencao, mas a resposta inteira virava "Nao ha evidencia
 * suficiente" quando o modelo so tinha errado o caminho de uma entity (medido
 * em 16/10/2026: pesquisa de concorrentes com fontes boas, nenhuma claim
 * aceita). Agora a primeira resposta que perde claims volta UMA vez para o
 * modelo, com o motivo de cada recusa, e ele corrige (ou busca o que faltou,
 * se ainda couber uma rodada). So depois disso vale o resgate abaixo.
 */

export const CHAT_SELF_REVIEW_LIMIT = 1;
/** Sem esse tempo ate o prazo, corrigir nao cabe: entrega o que passou. */
export const CHAT_SELF_REVIEW_MIN_MS = 12_000;
const REVIEW_ITEMS = 6;

export function chatSelfReviewNote(
  refused: ReadonlyArray<{ text: string; reason: string }>,
  input: { truthGuardRefused: number; toolsAllowed: boolean },
): string {
  const lines = refused
    .slice(0, REVIEW_ITEMS)
    .map((item, index) =>
      item.text
        ? `${index + 1}. "${item.text}" — ${item.reason}`
        : `${index + 1}. ${item.reason}`,
    );
  if (input.truthGuardRefused > 0)
    lines.push(
      `${lines.length + 1}. algum número do texto não bate com o valor da fonte citada; copie o número exatamente como está no dado`,
    );
  return (
    'REVISÃO DA SUA RESPOSTA: o servidor recusaria estas claims e a pessoa ' +
    'ficaria sem resposta:\n' +
    lines.join('\n') +
    '\n\nReescreva a resposta INTEIRA corrigindo cada uma: declare a entity ' +
    'ou figure com a ref e o caminho exato onde o texto está (em fonte web: ' +
    '/titulo, /perfil ou /trechos/N), ou tire do texto o nome ou número que ' +
    'não tem fonte. Não desista da pergunta: entregue tudo o que as fontes ' +
    'sustentam (nomes, onde ficam, o que cada página diz) e, numa suggestion, ' +
    'o próximo passo concreto. ' +
    (input.toolsAllowed
      ? 'Se faltar um dado para responder bem, você ainda pode chamar as ferramentas que faltam.'
      : 'Responda agora, sem novas ferramentas.')
  );
}

/**
 * RESGATE: nada passou na validacao, mas a pesquisa trouxe paginas. Mostra o
 * que cada pagina diz, com o trecho literal, em vez de uma frase vazia. Tudo
 * aqui sai da fonte, nada do modelo.
 */
export function buildGroundedSalvage(
  sources: readonly ChatWebSource[],
): { answer: string; refs: string[] } | null {
  const picked = [
    ...sources.filter((source) => source.trechos.length > 0),
    ...sources.filter((source) => source.trechos.length === 0),
  ].slice(0, 8);
  if (picked.length === 0) return null;
  const items = picked.map((source) => {
    const label = [source.site, source.perfil].filter(Boolean).join(' · ');
    const head = `- **${source.titulo}**${label ? ` (${label})` : ''}`;
    const excerpt = source.trechos[0];
    return excerpt ? `${head}\n  “${excerpt}”` : head;
  });
  return {
    answer:
      'Não consegui fechar uma análise conferida desta vez, mas a pesquisa ' +
      'trouxe isto — abra as fontes abaixo para ver cada página:\n\n' +
      items.join('\n'),
    refs: picked.map((source) => source.ref),
  };
}
