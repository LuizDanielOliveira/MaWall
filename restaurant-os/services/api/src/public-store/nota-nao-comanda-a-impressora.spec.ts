import type { DocumentEnvelope } from '../documents/documents.types';
import {
  printableText,
  renderEnvelopeToEscPos,
} from '../printing/escpos-documents';
import { ITEM_NOTE_MAX, sanitizeText } from './sanitize';

/**
 * A OBSERVACAO DO CLIENTE NAO COMANDA A IMPRESSORA (S-26, Loja App v5).
 *
 * `paymentIntentNote` ("vou pagar com nota de 100", ou o chip "Credito/Debito"
 * da tela v5) e a nota por item ("sem cebola") sao texto livre de um estranho,
 * e o destino final deles e um builder ESC/POS em que 0x1B (ESC) e 0x1D (GS)
 * sao prefixos de comando — corte de papel, gaveta de dinheiro, reset. O
 * encoder (`encodeCp860`) repassa todo byte < 0x80 como esta, entao a defesa
 * precisa existir ANTES dele. Este arquivo prova as duas barreiras:
 *
 *   1. ENTRADA: `sanitizeText` (a mesma funcao que `PublicOrderService.create`
 *      aplica a `paymentIntentNote` e a `note` de cada item) troca C0/C1 por
 *      espaco e remove bidi/largura zero — o ticket nunca guarda o byte;
 *   2. SAIDA: a comanda de cozinha e o bloco de canal passam nome, nota e
 *      observacoes por `printableText`, entao mesmo uma nota que chegue ao
 *      `OrderItem.notes` por OUTRO caminho (PDV, canal do parceiro) nao vira
 *      comando: os bytes da comanda nao contem `ESC p` (gaveta) nem um `GS V`
 *      (corte) a mais do que o proprio documento emite.
 *
 * O KDS (apps/web) renderiza a nota por React sem `dangerouslySetInnerHTML`
 * (varredura de 30/09/2026: nenhuma ocorrencia em `apps/web/src` fora de um
 * teste de contrato), entao la a nota e texto por construcao.
 */

/** Sequencias que um ataque tentaria: gaveta, corte parcial, reset, fonte. */
const ESC = '\u001b';
const GS = '\u001d';
const GAVETA = `${ESC}p\u0000\u0019ú`;
const CORTE = `${GS}VB\u0000`;
const RESET = `${ESC}@`;
const NOTA_MALICIOSA = `sem cebola${GAVETA}${CORTE}${RESET} por favor`;

const branch = {
  name: 'Célula Zero',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

function comanda(notes: string | null, channel?: unknown): DocumentEnvelope {
  return {
    type: 'KITCHEN_TICKET',
    title: 'Comanda Cozinha',
    issuedAt: '2026-09-30T15:00:00.000Z',
    layout: 'thermal-80mm',
    branch,
    footer: [],
    data: {
      ticketCode: 'K-ABC123',
      station: 'Chapa',
      table: '12',
      orderCode: '#M-ABC123',
      attendant: 'João',
      sentAt: '2026-09-30T14:58:00.000Z',
      itemCount: 1,
      items: [
        {
          quantity: 1,
          name: 'X-Burger',
          notes,
          modifiers: [{ group: 'Ponto', name: 'Ao ponto' }],
        },
      ],
      ...(channel ? { channel } : {}),
    },
  };
}

/** Quantas vezes a sequencia de bytes aparece no documento. */
function ocorrencias(bytes: Uint8Array, sequencia: number[]): number {
  let total = 0;
  outer: for (let i = 0; i + sequencia.length <= bytes.length; i += 1) {
    for (let j = 0; j < sequencia.length; j += 1) {
      if (bytes[i + j] !== sequencia[j]) continue outer;
    }
    total += 1;
  }
  return total;
}

const ESC_P = [0x1b, 0x70];
const GS_V = [0x1d, 0x56];
const ESC_AT = [0x1b, 0x40];

/*
 * As classes de byte de controle sao o ASSUNTO deste arquivo. Ficam como texto
 * e viram RegExp pelo construtor porque o `no-control-regex` (com razao no
 * codigo comum) recusa esses bytes escritos num padrao literal. O padrao
 * resultante e o mesmo, caractere a caractere:
 *   C0 = U+0000..U+001F, DEL = U+007F, C1 = U+0080..U+009F.
 */
const C0 = '\\u0000-\\u001f';
const DEL = '\\u007f';
/** C0, DEL e C1: tudo o que `sanitizeText` troca por espaco. */
const QUALQUER_CONTROLE = new RegExp(`[${C0}${DEL}-\\u009f]`);
/** Largura zero e marcas de direcao (U+200B..U+200F, U+202A..U+202E). */
const INVISIVEIS = /[\u200b-\u200f\u202a-\u202e]/;

describe('S-26 — a nota do cliente nao comanda a impressora', () => {
  it('ENTRADA: sanitizeText tira ESC/GS/DEL e os invisiveis de paymentIntentNote e da nota do item', () => {
    for (const bruto of [
      NOTA_MALICIOSA,
      `Crédito${ESC}p\u0000`,
      'nota de 100\u007f\u0085',
      'sem\u202ecebola\u200b',
    ]) {
      const limpo = sanitizeText(bruto, ITEM_NOTE_MAX);
      expect(limpo).not.toMatch(QUALQUER_CONTROLE);
      expect(limpo).not.toMatch(INVISIVEIS);
    }
    // O texto que importa sobrevive; do comando sobram so as letras inertes
    // (`p`, `V`, `B`, `@`) — sem o byte de controle na frente elas sao texto.
    expect(sanitizeText(NOTA_MALICIOSA, ITEM_NOTE_MAX)).toMatch(
      /^sem cebola .*por favor$/,
    );
    expect(sanitizeText(`Crédito${ESC}p\u0000`, ITEM_NOTE_MAX)).toBe(
      'Crédito p',
    );
  });

  it('SAIDA: printableText preserva a quebra de linha e os acentos, e apaga C0/DEL/C1', () => {
    expect(printableText('Obs.: sem cebola\nbem passado')).toBe(
      'Obs.: sem cebola\nbem passado',
    );
    expect(printableText('Ação à Ç')).toBe('Ação à Ç');
    expect(printableText(`a${ESC}b${GS}c\u007fd\u0085e\r\nf`)).toBe(
      'a b c d e \nf',
    );
    expect(printableText(null)).toBe('');
    expect(printableText(undefined)).toBe('');
  });

  it('a comanda de cozinha com nota maliciosa nao emite gaveta, corte nem reset a mais', () => {
    const limpa = renderEnvelopeToEscPos(comanda('sem cebola por favor'));
    const suja = renderEnvelopeToEscPos(comanda(NOTA_MALICIOSA));

    // Gaveta: a comanda de cozinha NUNCA abre gaveta.
    expect(ocorrencias(limpa, ESC_P)).toBe(0);
    expect(ocorrencias(suja, ESC_P)).toBe(0);
    // Corte e reset: exatamente os que o proprio documento emite.
    expect(ocorrencias(suja, GS_V)).toBe(ocorrencias(limpa, GS_V));
    expect(ocorrencias(suja, ESC_AT)).toBe(ocorrencias(limpa, ESC_AT));
    // Nenhum byte de controle sobrevive fora dos comandos do builder: o texto
    // decodificado da nota tem os dois pedacos, e entre eles so espacos e as
    // letras inertes que sobraram dos comandos (`p`, `V`, `B`, `@`).
    const texto = Buffer.from(suja).toString('latin1');
    // (o `ú` da carga vira 0x96 no CP860 — por isso a classe exclui so os
    // bytes de controle, e nao lista os inertes um a um)
    expect(texto).toMatch(
      new RegExp(`Obs: sem cebola[^${C0}${DEL}]*por favor`),
    );
    // O corte legitimo do fim do documento continua la (e so ele — a contagem
    // acima ja provou); a gaveta nao aparece em lugar nenhum.
    expect(texto).not.toContain(GAVETA);
    expect(texto).not.toContain(RESET + ' por');
  });

  it('o nome do item e o complemento passam pelo mesmo filtro', () => {
    const envelope = comanda(null);
    (
      envelope.data as {
        items: Array<{
          name: string;
          modifiers: Array<{ group: string; name: string }>;
        }>;
      }
    ).items[0] = {
      name: `X-Burger${GAVETA}`,
      modifiers: [{ group: `Ponto${CORTE}`, name: `Ao ponto${RESET}` }],
      ...({ quantity: 1, notes: null } as object),
    };
    const limpa = renderEnvelopeToEscPos(comanda(null));
    const suja = renderEnvelopeToEscPos(envelope);
    expect(ocorrencias(suja, ESC_P)).toBe(0);
    expect(ocorrencias(suja, GS_V)).toBe(ocorrencias(limpa, GS_V));
    expect(ocorrencias(suja, ESC_AT)).toBe(ocorrencias(limpa, ESC_AT));
  });

  it('o bloco de canal (nome, endereco, observacoes do parceiro) tambem nao comanda a impressora', () => {
    const canal = {
      provider: 'IFOOD',
      displayId: '1234',
      customerName: `Fulano${GAVETA}`,
      customerPhone: null,
      localizer: null,
      pickupCode: null,
      deliveredBy: null,
      address: {
        line: `Rua A, 1${CORTE}`,
        complement: `Ap 2${RESET}`,
        neighborhood: 'Centro',
        reference: `Portão azul${GAVETA}`,
      },
      schedule: null,
      payment: [],
      benefits: [],
      customerDocument: null,
      deliveryObservations: `Deixar na portaria${GAVETA}`,
      orderObservations: `Sem talher${CORTE}`,
    };
    const limpa = renderEnvelopeToEscPos(
      comanda('ok', {
        ...canal,
        customerName: 'Fulano',
        address: null,
        deliveryObservations: 'x',
        orderObservations: 'y',
      }),
    );
    const suja = renderEnvelopeToEscPos(comanda('ok', canal));
    expect(ocorrencias(suja, ESC_P)).toBe(0);
    expect(ocorrencias(suja, GS_V)).toBe(ocorrencias(limpa, GS_V));
    expect(ocorrencias(suja, ESC_AT)).toBe(ocorrencias(limpa, ESC_AT));
    const texto = Buffer.from(suja).toString('latin1');
    expect(texto).toContain('Cliente: Fulano');
    expect(texto).toContain('Deixar na portaria');
    expect(texto).toContain('Sem talher');
  });
});
