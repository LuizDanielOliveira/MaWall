import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * O SERVIDOR FALA A MESMA LINGUA DO CLIENTE.
 *
 * O app do dono e escrito contra `apps/web/src/dono/contract.ts`; o servidor
 * declara as mesmas formas em `owner.types.ts`. Este spec le os dois arquivos
 * e compara, tipo a tipo, o texto normalizado (sem comentario, espaco, aspas
 * ou separador). Renomear um campo de um lado so quebra aqui, e nao no
 * celular do dono.
 */
const SERVER = join(__dirname, 'owner.types.ts');
const CLIENT = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'apps',
  'web',
  'src',
  'dono',
  'contract.ts',
);

const SHARED = [
  'ChannelKey',
  'ChannelState',
  'Iso',
  'OwnerCan',
  'OwnerBootstrap',
  'OwnerStoreIssue',
  'OwnerNeedKind',
  'OwnerNeed',
  'OwnerHome',
  'OwnerStoreChannel',
  'OwnerStore',
  'OwnerStores',
];

function declarations(path: string): Map<string, string> {
  const source = readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const found = new Map<string, string>();
  const pattern = /export type (\w+)\s*=([\s\S]*?)(?=\nexport |\n\/\*|$)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    found.set(match[1], normalize(match[2]));
  }
  return found;
}

function normalize(text: string): string {
  return text
    .replace(/["']/g, "'")
    .replace(/[\s;,]/g, '')
    .replace(/^\|/, '');
}

describe('contrato do app do dono', () => {
  const server = declarations(SERVER);
  const client = declarations(CLIENT);

  it.each(SHARED)('%s e igual nos dois lados', (name) => {
    expect(client.get(name)).toBeDefined();
    expect(server.get(name)).toBe(client.get(name));
  });

  it('a linha de resultado da escrita e a do contrato', () => {
    const row = server.get('OwnerWriteResultRow') ?? '';
    const write = client.get('OwnerStoreWriteResult') ?? '';
    expect(write).toContain(`results:Array<${row}>`);
    expect(write).toContain('stores:OwnerStores');
  });
});
