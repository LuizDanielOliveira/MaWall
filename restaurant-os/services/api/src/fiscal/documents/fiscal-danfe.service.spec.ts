import { EscPosBuilder } from '../../printing/escpos-encoder';
import {
  approximateTaxesFromXml,
  decimalToCents,
  formatCnpj,
  formatCpf,
  groupAccessKey,
} from './fiscal-danfe.service';

describe('o DANFE NFC-e (F5): conversores e o QR da termica', () => {
  it('le o decimal da Focus em centavos sem erro de ponto flutuante', () => {
    expect(decimalToCents('25.00')).toBe(2500);
    expect(decimalToCents('0.1')).toBe(10);
    expect(decimalToCents('19.99')).toBe(1999);
    expect(decimalToCents('3')).toBe(300);
    expect(decimalToCents(undefined)).toBe(0);
    expect(decimalToCents('abc')).toBe(0);
  });

  it('formata chave em blocos de 4, CNPJ e CPF', () => {
    expect(groupAccessKey('35261011222333000181650010000048071123456789')).toBe(
      '3526 1011 2223 3300 0181 6500 1000 0048 0711 2345 6789',
    );
    expect(formatCnpj('11222333000181')).toBe('11.222.333/0001-81');
    expect(formatCpf('12345678909')).toBe('123.456.789-09');
  });

  it('acha os tributos aproximados no total do XML autorizado', () => {
    const xml = Buffer.from(
      '<nfeProc><NFe><infNFe><det><imposto><vTotTrib>1.00</vTotTrib></imposto></det>' +
        '<total><ICMSTot><vNF>25.00</vNF><vTotTrib>3.45</vTotTrib></ICMSTot></total></infNFe></NFe></nfeProc>',
    );
    expect(approximateTaxesFromXml(xml)).toBe(345);
    expect(approximateTaxesFromXml(Buffer.from('<nfeProc/>'))).toBeNull();
  });

  it('o QR sai no comando GS ( k do modelo 2, com o tamanho e os dados exatos', () => {
    const url = 'https://nfce.sp.gov.br/qrcode?p=1|2|3';
    const bytes = Array.from(new EscPosBuilder().qr(url, 5).build());
    const at = (needle: number[]) =>
      bytes.findIndex((_, index) =>
        needle.every((value, offset) => bytes[index + offset] === value),
      );
    expect(
      at([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    ).toBeGreaterThanOrEqual(0);
    expect(
      at([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 5]),
    ).toBeGreaterThanOrEqual(0);
    const length = url.length + 3;
    const store = at([
      0x1d,
      0x28,
      0x6b,
      length & 0xff,
      length >> 8,
      0x31,
      0x50,
      0x30,
    ]);
    expect(store).toBeGreaterThanOrEqual(0);
    expect(
      String.fromCharCode(...bytes.slice(store + 8, store + 8 + url.length)),
    ).toBe(url);
    expect(
      at([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
    ).toBeGreaterThan(store);
  });

  it('recusa conteudo fora do ASCII no QR em vez de imprimir outro endereco', () => {
    expect(() => new EscPosBuilder().qr('https://exemplo.com/ç')).toThrow();
  });
});
