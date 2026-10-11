import {
  PERMISSION_GRANT_PATH,
  permissionLabel,
} from '../common/permission-label';
import { CHAT_CONCLUDE_INSTRUCTION, CHAT_SYSTEM_PROMPT } from './chat-prompt';

/**
 * O CONTRATO DO PROMPT. O texto e livre para melhorar, mas algumas frases
 * sao promessas de produto que um teste precisa segurar.
 */
describe('prompt da Sinapse', () => {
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

    it('ferramenta de preparar ausente nao vira "voce nao tem acesso"', () => {
      expect(CHAT_SYSTEM_PROMPT).toContain(
        'a ausência delas segue a regra 6, não é falta de permissão',
      );
      expect(CHAT_CONCLUDE_INSTRUCTION).toContain('"acoes_desligadas"');
    });
  });

  it('explica o contexto da pergunta e a ref do retrato ao vivo', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('"CONTEXTO DESTA PERGUNTA"');
    expect(CHAT_SYSTEM_PROMPT).toContain('live:agora');
  });
});
