/**
 * O guard leve do chat: as "fontes" clicáveis de uma resposta são os refs que
 * as ferramentas trouxeram E que a resposta de fato citou (ou refs de salão).
 * Testamos essa regra pura — o coração do "não invente, cite a evidência".
 */
function pickSources(
  toolRefs: Map<string, string>,
  answer: string,
): Array<{ ref: string; label: string }> {
  return [...toolRefs.entries()]
    .filter(([ref]) => answer.includes(ref) || ref.startsWith('salon:'))
    .slice(0, 8)
    .map(([ref, label]) => ({ ref, label }));
}

describe('chat sources (guard leve — Degrau 3)', () => {
  it('só vira fonte o ref citado na resposta', () => {
    const refs = new Map([
      ['table:a', 'Mesa 1'],
      ['table:b', 'Mesa 2'],
    ]);
    const sources = pickSources(refs, 'A Mesa 1 (table:a) precisa de atenção.');
    expect(sources).toEqual([{ ref: 'table:a', label: 'Mesa 1' }]);
  });

  it('ref de salão (agregado) sempre é fonte, mesmo sem citação literal', () => {
    const refs = new Map([['salon:b1', 'Ocupação']]);
    const sources = pickSources(refs, 'O salão está tranquilo.');
    expect(sources).toEqual([{ ref: 'salon:b1', label: 'Ocupação' }]);
  });

  it('resposta sem ref → nenhuma fonte inventada', () => {
    const refs = new Map([['table:a', 'Mesa 1']]);
    expect(pickSources(refs, 'Não há evidência suficiente.')).toHaveLength(0);
  });

  it('limita a 8 fontes', () => {
    const refs = new Map(
      Array.from(
        { length: 20 },
        (_, i) => [`salon:${i}`, `S${i}`] as [string, string],
      ),
    );
    expect(pickSources(refs, 'x').length).toBe(8);
  });
});
