import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_PROVIDER_ERROR_CODES } from '../providers/ai-provider.errors';
import { MOTIVO_DO_FALLBACK } from './assistant-chat.service';
import { ONDE_CONSERTAR } from '../providers/ai-fallback-reason';

it('does not attribute reservation failures to a removed account allowance', () => {
  expect(MOTIVO_DO_FALLBACK.quota_denied).toMatch(/autorizar e registrar/);
  expect(MOTIVO_DO_FALLBACK.quota_denied).not.toMatch(
    /orçamento|cota|limite por/,
  );
  expect(ONDE_CONSERTAR.quota_denied?.label).not.toMatch(/custo/);
  expect(MOTIVO_DO_FALLBACK.budget_exceeded).toMatch(/limite antigo/);
  expect(ONDE_CONSERTAR.budget_exceeded).toBeNull();
});

/**
 * A Sinapse responde sem LLM em varias situacoes diferentes. Ate 10/08/2026
 * todas produziam a MESMA frase — "IA textual indisponivel (sem chave de LLM)"
 * — inclusive a mais comum delas, em que a chave existia e o que faltava era a
 * flag do tenant. O dono conferia a variavel de ambiente, achava a chave la, e
 * concluia que o sistema estava quebrado.
 *
 * Estes testes existem para que a frase continue apontando para o lugar certo
 * mesmo depois de alguem mexer nos codigos de erro ou nos rotulos da interface.
 */
describe('motivo do fallback da Sinapse', () => {
  it('cobre todos os codigos de erro do provedor, sem sobra nem falta', () => {
    // O `Record` ja obriga isto em tempo de compilacao. O teste cobre o buraco
    // que o compilador nao ve: uma chave a MAIS, sobrevivente de um codigo que
    // foi removido, que ficaria no arquivo para sempre sem ninguem notar.
    expect(Object.keys(MOTIVO_DO_FALLBACK).sort()).toEqual(
      [...AI_PROVIDER_ERROR_CODES].sort(),
    );
  });

  it('nunca repete a frase generica antiga em nenhum codigo', () => {
    for (const [codigo, frase] of Object.entries(MOTIVO_DO_FALLBACK)) {
      expect(frase).not.toMatch(/sem chave de LLM/i);
      // Uma frase curta demais e sinal de que voltou a ser um rotulo vago.
      expect(frase.length).toBeGreaterThan(30);
      expect(codigo).toBeTruthy();
    }
  });

  it('distingue desligado-pela-conta de servidor-sem-provedor', () => {
    // Estas duas eram exatamente as que colapsavam. `disabled` acontece com a
    // chave configurada; `misconfigured` acontece sem ela. Mandar o dono para o
    // mesmo lugar nos dois casos e o defeito original.
    expect(MOTIVO_DO_FALLBACK.disabled).not.toEqual(
      MOTIVO_DO_FALLBACK.misconfigured,
    );
    expect(MOTIVO_DO_FALLBACK.disabled).toMatch(/Administração/);
    expect(MOTIVO_DO_FALLBACK.disabled).not.toMatch(/API_KEY/);
    expect(MOTIVO_DO_FALLBACK.misconfigured).toMatch(/ANTHROPIC_API_KEY/);
  });

  it('manda repor credito no provedor que esta no ar, e nao no antigo', () => {
    // A frase de saldo zerado e a unica que manda o dono para FORA do sistema.
    // Apontar para a conta do fornecedor errado e pior que nao apontar nada.
    expect(MOTIVO_DO_FALLBACK.credit_exhausted).toMatch(/Claude/);
    expect(MOTIVO_DO_FALLBACK.credit_exhausted).not.toMatch(/OpenAI/);
    expect(ONDE_CONSERTAR.credit_exhausted?.href).toMatch(
      /^https:\/\/platform\.claude\.com\//,
    );
  });

  it('aponta para uma aba e um item que existem no catalogo pt-BR', () => {
    // A frase manda o dono a um caminho de menu. Se a interface renomear a aba
    // ou o item, o caminho vira instrucao falsa — o mesmo defeito de novo, so
    // que mais dificil de achar. Entao o rotulo real e lido do catalogo.
    //
    // O namespace `admin` (abas e itens da Administracao) mora na PARTE
    // `settings` do catalogo desde 03/09/2026, quando o nucleo passou do teto
    // do gate de bundle (ver LOCALE_PARTS em apps/web/src/i18n/index.ts).
    const catalogo = readFileSync(
      join(
        __dirname,
        '..',
        '..',
        '..',
        '..',
        '..',
        'apps',
        'web',
        'src',
        'i18n',
        'locales',
        'parts',
        'pt-BR.settings.ts',
      ),
      'utf8',
    );

    // Guarda contra teste vazio: se o caminho mudar e a leitura devolver algo
    // inesperado, as buscas abaixo passariam por acidente em string vazia.
    expect(catalogo).toContain('AI_LLM_ENABLED');

    const caminho = MOTIVO_DO_FALLBACK.disabled;
    const [, aba, item] =
      caminho.match(/Administração › (.+?) › (.+?)\./) ?? [];
    expect(aba).toBeDefined();
    expect(item).toBeDefined();

    expect(catalogo).toContain(`flags: "${aba}"`);
    expect(catalogo).toContain(`title: "${item}"`);
  });
});
