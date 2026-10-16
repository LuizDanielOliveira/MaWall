import { buildGroundedSalvage, chatSelfReviewNote } from './chat-self-review';
import type { ChatWebSource } from './chat-web-research';

describe('chat self review', () => {
  it('a nota lista cada recusa com o motivo e diz se ainda pode buscar', () => {
    const note = chatSelfReviewNote(
      [
        {
          text: 'A Cantina Bella cobra R$ 40.',
          reason: 'o número "R$ 40" está sem figure',
        },
      ],
      { truthGuardRefused: 1, toolsAllowed: true },
    );
    expect(note).toContain(
      '1. "A Cantina Bella cobra R$ 40." — o número "R$ 40" está sem figure',
    );
    expect(note).toContain('2. algum número do texto não bate');
    expect(note).toContain('Não desista da pergunta');
    expect(note).toContain('ainda pode chamar as ferramentas');
    expect(
      chatSelfReviewNote([{ text: '', reason: 'JSON inválido' }], {
        truthGuardRefused: 0,
        toolsAllowed: false,
      }),
    ).toContain('Responda agora, sem novas ferramentas.');
  });

  it('o resgate mostra o trecho literal das paginas citadas antes das so achadas', () => {
    const sources: ChatWebSource[] = [
      {
        ref: 'web:2',
        site: 'instagram.com',
        titulo: 'Bar do Zé (@bardoze) • Instagram',
        url: 'https://www.instagram.com/bardoze/',
        trechos: [],
        idade: null,
        perfil: '@bardoze',
        soResultado: true,
      },
      {
        ref: 'web:1',
        site: 'guia.com.br',
        titulo: 'Onde comer',
        url: 'https://guia.com.br/a',
        trechos: ['Cantina Bella, massas na Nova Sorocaba.'],
        idade: null,
      },
    ];
    const salvage = buildGroundedSalvage(sources)!;
    expect(salvage.refs).toEqual(['web:1', 'web:2']);
    expect(salvage.answer).toContain(
      '- **Onde comer** (guia.com.br)\n  “Cantina Bella, massas na Nova Sorocaba.”',
    );
    expect(salvage.answer).toContain(
      '- **Bar do Zé (@bardoze) • Instagram** (instagram.com · @bardoze)',
    );
    expect(buildGroundedSalvage([])).toBeNull();
  });
});
