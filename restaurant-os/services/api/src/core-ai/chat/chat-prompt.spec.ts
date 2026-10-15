import {
  PERMISSION_GRANT_PATH,
  permissionLabel,
} from '../common/permission-label';
import {
  CHAT_CONCLUDE_INSTRUCTION,
  CHAT_CONTINUE_INSTRUCTION,
  CHAT_PROMPT_VERSION,
  CHAT_PRESENTATION_RULES,
  CHAT_SYSTEM_PROMPT,
} from './chat-prompt';
import {
  CHAT_CLAIM_ENTITIES_RULE,
  CHAT_CLAIM_NUMBERS_RULE,
  CHAT_CLAIM_REFS_RULE,
} from './chat-claim-contract';
import { CHAT_STRUCTURED_OUTPUT } from './chat-claims';

/**
 * O CONTRATO DO PROMPT. O texto e livre para melhorar, mas algumas frases
 * sao promessas de produto que um teste precisa segurar.
 */
describe('prompt da ALI', () => {
  it('mantem a identidade ALI em maiusculas ao retomar conversas antigas', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('Você é a ALI,');
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'Seu nome é ALI, sempre em maiúsculas, inclusive ao retomar conversas antigas',
    );
    expect(CHAT_SYSTEM_PROMPT).not.toMatch(/\bsinapse\b/i);
    expect(CHAT_PROMPT_VERSION).toBe('chat-v10-grounded-guidance');
  });
  it('teaches the exact evidence contract in the schema and every answer path', () => {
    for (const prompt of [
      CHAT_SYSTEM_PROMPT,
      CHAT_CONTINUE_INSTRUCTION,
      CHAT_CONCLUDE_INSTRUCTION,
    ]) {
      expect(prompt).toContain(CHAT_CLAIM_REFS_RULE);
      expect(prompt).toContain(CHAT_CLAIM_ENTITIES_RULE);
      expect(prompt).toContain(CHAT_CLAIM_NUMBERS_RULE);
    }
    const claim = CHAT_STRUCTURED_OUTPUT.schema.properties!.claims.items!;
    expect(claim.properties!.refs.description).toContain(CHAT_CLAIM_REFS_RULE);
    expect(claim.properties!.entities.description).toContain(
      CHAT_CLAIM_ENTITIES_RULE,
    );
    expect(claim.properties!.proposedFigures.description).toContain(
      CHAT_CLAIM_NUMBERS_RULE,
    );
  });
  it('shares presentation guidance without repeating the entire system prompt per tool round', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain(CHAT_PRESENTATION_RULES);
    for (const instruction of [
      CHAT_CONTINUE_INSTRUCTION,
      CHAT_CONCLUDE_INSTRUCTION,
    ]) {
      expect(instruction).toContain('Siga ORGANIZAÇÃO E PROFUNDIDADE');
      expect(instruction).not.toContain(CHAT_PRESENTATION_RULES);
    }
  });
  it('does not attribute missing receipts to staff or prescribe fictitious financial completion', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'Ausência de registro não prova recebimento fora do sistema nem omissão da equipe',
    );
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'Não apresente essas hipóteses como prováveis sem evidência específica',
    );
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'Diga o que foi registrado e o que segue desconhecido',
    );
    expect(CHAT_SYSTEM_PROMPT).toContain('de forma neutra, sem atribuir culpa');
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'nunca registrar pagamento ou liquidar conta apenas para fazer o relatório fechar',
    );
    for (const instruction of [
      CHAT_CONTINUE_INSTRUCTION,
      CHAT_CONCLUDE_INSTRUCTION,
    ]) {
      expect(instruction).toContain(
        'Falta de registro não autoriza presumir recebimento ou falha da equipe',
      );
      expect(instruction).toContain(
        'pagamentos realmente recebidos e confirmados',
      );
    }
  });
  it('prefers clear sequential procedures without forcing every answer into a template', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'Para procedimentos com várias ações, prefira passos curtos em sequência a um parágrafo corrido',
    );
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'verificações necessárias antes de alterar dados',
    );
    expect(CHAT_SYSTEM_PROMPT).toContain(
      'Não transforme toda resposta em um roteiro fixo',
    );
  });
  describe('o que ela consegue fazer, com honestidade', () => {
    it('em so leitura, nao culpa permissao nem manda procurar administrador', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain('a) SÓ LEITURA');
      expect(CHAT_SYSTEM_PROMPT).toContain('isso NÃO é falta de permissão');
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'nunca diga que a pessoa precisa de permissão ou de um administrador por causa disso',
      );
      // A frase antiga mandava "quem pode liberar (um administrador)" para
      // qualquer coisa que a Sinapse nao fazia.
      expect(CHAT_SYSTEM_PROMPT).not.toContain('(um administrador)');
      expect(CHAT_SYSTEM_PROMPT).not.toContain(
        'as ações estão desligadas ou a pessoa não tem a permissão',
      );
    });

    it('em so leitura, entrega a parte util: o plano e o caminho na tela', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'o plano pronto para executar e o caminho exato na tela',
      );
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'get_menu, get_inventory e get_system_guide juntos',
      );
    });

    it('sem a permissao de uma acao, diz qual falta e onde se libera', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'b) AÇÕES LIGADAS, mas a pessoa não pode confirmar',
      );
      expect(CHAT_SYSTEM_PROMPT).toContain(
        `"${permissionLabel('role.manage')}"`,
      );
      expect(CHAT_SYSTEM_PROMPT).toContain(PERMISSION_GRANT_PATH);
    });

    it('com a permissao e as acoes ligadas, prepara e a pessoa confirma', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'c) AÇÕES LIGADAS e a pessoa pode: você PREPARA, a pessoa CONFIRMA',
      );
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'NUNCA diga que algo foi criado ou mudado',
      );
    });

    it('em so leitura, o prato novo vira previa num cartao, nunca "criado"', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain('chame plan_dish');
      expect(CHAT_SYSTEM_PROMPT).toContain('mostra a PRÉVIA num cartão');
      expect(CHAT_CONCLUDE_INSTRUCTION).toContain('"previa_pronta"');
      expect(CHAT_CONCLUDE_INSTRUCTION).toContain(
        'nunca diga que o prato foi criado',
      );
    });

    it('ferramenta de preparar ausente nao vira "voce nao tem acesso"', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'a ausência delas segue a regra 6, não é falta de permissão',
      );
      expect(CHAT_CONCLUDE_INSTRUCTION).toContain('"acoes_desligadas"');
    });
  });

  describe('graficos', () => {
    it('ela mostra graficos: pede a serie e poe a ref em charts', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain('você MOSTRA gráficos na conversa');
      expect(CHAT_SYSTEM_PROMPT).toContain('get_chart_data');
      expect(CHAT_SYSTEM_PROMPT).toContain('ref do resultado em charts');
      expect(CHAT_SYSTEM_PROMPT).toContain('"Desde que a conta existe"');
      expect(CHAT_SYSTEM_PROMPT).toContain('de 1 a 3 claims que interpretam');
      expect(CHAT_CONCLUDE_INSTRUCTION).toContain('em charts');
    });

    it('nunca diz que nao desenha nem manda montar planilha', () => {
      // A resposta de 11/10/2026: "nao consigo desenhar graficos" e
      // "monte uma planilha". O prompt nao pode nem sugerir isso.
      for (const text of [CHAT_SYSTEM_PROMPT, CHAT_CONCLUDE_INSTRUCTION]) {
        expect(text).not.toMatch(/n[ãa]o consigo desenhar/i);
        expect(text).not.toMatch(/planilha|excel/i);
      }
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'Nunca diga que não sabe ou não pode mostrar gráficos',
      );
    });
  });

  it('mantem o orçamento de ferramentas e claims sem impor resposta superficial', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('de 3 a 5 rodadas de ferramentas');
    expect(CHAT_SYSTEM_PROMPT).not.toContain('UMA rodada');
    for (const instruction of [
      CHAT_CONCLUDE_INSTRUCTION,
      CHAT_CONTINUE_INSTRUCTION,
    ]) {
      expect(instruction).toContain('até 12 claims');
      expect(instruction).toMatch(/caloroso.*específico.*decidido/s);
      expect(instruction).not.toContain('uma ou duas frases cada');
    }
    expect(CHAT_CONCLUDE_INSTRUCTION).toMatch(/^Conclua agora, sem novas/);
    expect(CHAT_CONTINUE_INSTRUCTION).toContain(
      'peça agora as ferramentas que faltam',
    );
  });

  it('explica o contexto da pergunta e a ref do retrato ao vivo', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('"CONTEXTO DESTA PERGUNTA"');
    expect(CHAT_SYSTEM_PROMPT).toContain('live:agora');
  });
});
