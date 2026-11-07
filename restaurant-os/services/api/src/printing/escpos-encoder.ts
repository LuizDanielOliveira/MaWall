/**
 * M4 — encoder ESC/POS PURO para impressoras térmicas de 80mm (42 colunas).
 *
 * Gera bytes prontos para stream (WebSerial no navegador ou agente de rede).
 * Texto em codepage CP860 (português): acentos do pt-BR imprimem certo em
 * qualquer térmica compatível Epson; caractere fora do mapa vira '?'.
 */

export const ESC = 0x1b;
export const GS = 0x1d;

/** Colunas úteis do rolo de 80mm em fonte A. */
export const THERMAL_COLUMNS = 42;

/** CP860 (Portugal/Brasil) — só o que difere do ASCII. */
const CP860: Record<string, number> = {
  ç: 0x87,
  ê: 0x88,
  é: 0x82,
  â: 0x83,
  à: 0x85,
  Á: 0xa4,
  á: 0xa0,
  Â: 0x8f,
  À: 0x91,
  Ã: 0x8e,
  ã: 0x84,
  Ç: 0x80,
  É: 0x90,
  Ê: 0x89,
  í: 0xa1,
  Í: 0x8b,
  ó: 0xa2,
  Ó: 0x9f,
  ô: 0x93,
  Ô: 0x8c,
  õ: 0x94,
  Õ: 0x99,
  ú: 0xa3,
  Ú: 0x96,
  ü: 0x81,
  Ü: 0x9a,
  è: 0x8a,
  Ì: 0x98,
  ò: 0x95,
  ù: 0x97,
  ª: 0xa6,
  º: 0xa7,
  '°': 0xa7,
};

/**
 * SINAIS TIPOGRAFICOS QUE O CP860 NAO TEM (06/11/2026). O endereco do
 * cardapio digital chega como "Rua Jorge Occol, 380 · Casa B18 · Jardim
 * Flamboyant" e a termica imprimia "380 ? Casa B18 ? Jardim" nas observacoes
 * de TODO pedido de entrega do link. Cada sinal vira UM caractere ASCII
 * equivalente — um para um, para a quebra de linha medida antes do encoder
 * continuar exata.
 */
const TYPOGRAPHIC_ASCII: Record<string, string> = {
  '·': '-',
  '•': '-',
  '‧': '-',
  '–': '-',
  '—': '-',
  '‒': '-',
  '−': '-',
  '‘': "'",
  '’': "'",
  '‚': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '«': '"',
  '»': '"',
  '…': '.',
  '\u00a0': ' ',
  '\u2009': ' ',
  '\u202f': ' ',
};

export function encodeCp860(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0x3f;
    if (code < 0x80) {
      bytes.push(code);
    } else {
      bytes.push(CP860[char] ?? TYPOGRAPHIC_ASCII[char]?.charCodeAt(0) ?? 0x3f);
    }
  }
  return bytes;
}

/**
 * PERFIL SEGURO (01/11/2026). O MaWall Desktop instalado (0.1.0-beta.9)
 * confere cada byte contra uma lista fechada de comandos antes de entregar ao
 * spooler (`apps/desktop/src/security.cjs`, `decodeEscPos`): ESC @, ESC t 3,
 * ESC E, ESC a, ESC d, GS ! 0/0x11 e GS V B 0. O desenho de 31/10 (altura
 * dupla GS ! 1, faixa invertida GS B, QR GS ( k e logo GS v 0) caiu fora
 * dessa lista e TODA comanda passou a ser recusada antes do Windows — a
 * central marcava "incerto" e a fila de impressao automatica travava.
 *
 * No perfil seguro esses quatro recursos viram o equivalente aceito: a faixa
 * vira titulo em negrito entre "=", a altura dupla e o negrito ja chamado
 * junto, e o QR e o logo nao saem (o endereco da entrega continua por
 * extenso). O perfil completo fica para a NFC-e, cujo QR e obrigatorio.
 */
export type EscPosProfile = 'full' | 'safe';

export class EscPosBuilder {
  private readonly bytes: number[] = [];

  constructor(readonly profile: EscPosProfile = 'full') {}

  private get safe(): boolean {
    return this.profile === 'safe';
  }

  /** Reset + seleciona CP860 (ESC t 3 na tabela Epson). */
  init(): this {
    this.push(ESC, 0x40);
    this.push(ESC, 0x74, 0x03);
    return this;
  }

  raw(...values: number[]): this {
    this.push(...values);
    return this;
  }

  text(value: string): this {
    this.push(...encodeCp860(value));
    return this;
  }

  line(value = ''): this {
    this.text(value);
    this.push(0x0a);
    return this;
  }

  bold(on: boolean): this {
    this.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  /** Altura+largura dobradas (GS ! 0x11) ou normal (0x00). */
  doubleSize(on: boolean): this {
    this.push(GS, 0x21, on ? 0x11 : 0x00);
    return this;
  }

  /** Altura dobrada, largura normal (GS ! 0x01): destaca sem perder colunas. */
  doubleHeight(on: boolean): this {
    if (this.safe) return this;
    this.push(GS, 0x21, on ? 0x01 : 0x00);
    return this;
  }

  /** Texto branco sobre fundo preto (GS B). */
  invert(on: boolean): this {
    if (this.safe) return this;
    this.push(GS, 0x42, on ? 1 : 0);
    return this;
  }

  /** Barra de titulo: faixa preta nas 42 colunas com o texto centralizado. */
  bar(text: string): this {
    if (this.safe) {
      const title = ` ${text.slice(0, THERMAL_COLUMNS - 6)} `;
      const side = Math.max(
        Math.floor((THERMAL_COLUMNS - title.length) / 2),
        2,
      );
      const line = `${'='.repeat(side)}${title}`.padEnd(THERMAL_COLUMNS, '=');
      return this.align('left').bold(true).line(line).bold(false);
    }
    const label = text.slice(0, THERMAL_COLUMNS - 2);
    const left = Math.floor((THERMAL_COLUMNS - label.length) / 2);
    const padded = `${' '.repeat(left)}${label}`.padEnd(THERMAL_COLUMNS, ' ');
    return this.align('left')
      .invert(true)
      .bold(true)
      .line(padded)
      .bold(false)
      .invert(false);
  }

  align(mode: 'left' | 'center' | 'right'): this {
    const value = mode === 'center' ? 1 : mode === 'right' ? 2 : 0;
    this.push(ESC, 0x61, value);
    return this;
  }

  hr(char = '-'): this {
    return this.line(char.repeat(THERMAL_COLUMNS));
  }

  /** Coluna esquerda + direita preenchendo as 42 colunas. */
  row(left: string, right: string): this {
    const space = THERMAL_COLUMNS - right.length;
    const clippedLeft =
      left.length > Math.max(space - 1, 0)
        ? left.slice(0, Math.max(space - 1, 0))
        : left;
    const padding = Math.max(space - clippedLeft.length, 1);
    return this.line(`${clippedLeft}${' '.repeat(padding)}${right}`);
  }

  feed(lines = 1): this {
    this.push(ESC, 0x64, Math.max(0, Math.min(lines, 12)));
    return this;
  }

  /** Corte parcial (GS V 66 0) — padrão em guilhotinas Epson. */
  cut(): this {
    this.push(GS, 0x56, 0x42, 0x00);
    return this;
  }

  /** Pulso da gaveta (ESC p 0) — conector padrão RJ11. */
  drawerPulse(): this {
    this.push(ESC, 0x70, 0x00, 0x19, 0xfa);
    return this;
  }

  /**
   * QR Code nativo da termica (GS ( k, modelo 2, correcao M), centralizado.
   * O conteudo vai em bytes ASCII crus, sem CP860: e uma URL (o QR da NFC-e)
   * e um acento convertido mudaria o endereco. Caractere fora do ASCII
   * imprimivel e recusado em vez de virar outro endereco.
   */
  qr(data: string, moduleSize = 5): this {
    if (!/^[\x20-\x7e]+$/u.test(data)) {
      throw new Error('QR so com ASCII imprimivel');
    }
    if (this.safe) return this;
    const payload = [...data].map((char) => char.charCodeAt(0));
    const length = payload.length + 3;
    if (length > 7092) throw new Error('QR acima do limite do modelo 2');
    const size = Math.max(1, Math.min(16, Math.round(moduleSize)));
    this.align('center');
    // Modelo 2.
    this.push(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    // Tamanho do modulo.
    this.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, size);
    // Correcao de erro M.
    this.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);
    // Guarda os dados e imprime.
    this.push(
      GS,
      0x28,
      0x6b,
      length & 0xff,
      (length >> 8) & 0xff,
      0x31,
      0x50,
      0x30,
      ...payload,
    );
    this.push(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
    this.push(0x0a);
    return this;
  }

  /**
   * Imagem em pontos (GS v 0, modo normal): `bits` linha a linha, 8 pontos por
   * byte. Respeita o alinhamento corrente (ESC a) nas termicas Epson.
   */
  raster(widthDots: number, heightDots: number, bits: Uint8Array): this {
    const rowBytes = Math.ceil(widthDots / 8);
    if (bits.length !== rowBytes * heightDots) {
      throw new Error('Raster com tamanho inconsistente');
    }
    if (this.safe) return this;
    this.push(
      GS,
      0x76,
      0x30,
      0x00,
      rowBytes & 0xff,
      (rowBytes >> 8) & 0xff,
      heightDots & 0xff,
      (heightDots >> 8) & 0xff,
    );
    this.push(...bits);
    this.push(0x0a);
    return this;
  }

  build(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }

  private push(...values: number[]): void {
    for (const value of values) this.bytes.push(value & 0xff);
  }
}

/**
 * Quebra texto em linhas de até `width` colunas respeitando palavras.
 *
 * Quebra de linha EXPLÍCITA (`\n`) é respeitada: a nota do item de canal vem
 * como 'Nome\n+ opção\n- Sem x\nObs.: y', e o `split(/\s+/)` antigo achatava
 * tudo numa linha só — o "sem cebola" sumia no meio do nome do complemento.
 * A indentação de cada linha é preservada (até 8 colunas) para o recuo do
 * "  Obs:" continuar alinhado nas linhas seguintes.
 */
export function wrapText(text: string, width = THERMAL_COLUMNS): string[] {
  return text.split(/\r?\n/).flatMap((line) => wrapLine(line, width));
}

function wrapLine(text: string, width: number): string[] {
  const indent = Math.min(text.match(/^ */)?.[0].length ?? 0, 8);
  const usable = Math.max(width - indent, 1);
  const pad = ' '.repeat(indent);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length === 0) {
      current = word.slice(0, usable);
      continue;
    }
    if (current.length + 1 + word.length <= usable) {
      current += ` ${word}`;
    } else {
      lines.push(pad + current);
      current = word.slice(0, usable);
    }
  }
  if (current.length > 0) lines.push(pad + current);
  return lines;
}
