import { AuditLogService } from './audit.service';
import {
  AUDIT_REDACTED,
  redactAuditPayload,
  redactPersonalData,
} from './audit-personal-data-redaction';

/**
 * APAGAR O CLIENTE PRECISA APAGAR O CLIENTE.
 *
 * Este arquivo nao testa um redator de strings. Ele testa a afirmacao de que o
 * direito de eliminacao do titular alcanca todo lugar onde o dado dele foi
 * parar — e o lugar que ninguem estava olhando era a trilha de auditoria.
 *
 * O defeito real: `customer.created` e `customer.updated` gravavam a LINHA
 * INTEIRA do cliente em `AuditLog.before`/`after`. `AuditLog` e `ARCHIVE_ONLY`
 * por 1.825 dias e `purge()` recusa a classe inteira por politica. O titular
 * pedia eliminacao, a API respondia 200, a linha do `Customer` sumia — e o
 * nome, o telefone e o e-mail dele ficavam cinco anos numa tabela que nenhum
 * caminho deste sistema consegue apagar. Nao havia sintoma nenhum.
 */

describe('a trilha de auditoria e o dado pessoal', () => {
  /** O `Customer` como `customers.service.ts` o entregava a auditoria. */
  const clienteInteiro = {
    id: 'cus-1',
    tenantId: 't-1',
    branchId: 'b-1',
    name: 'Maria Aparecida de Souza',
    phone: '11988887777',
    email: 'maria@exemplo.com.br',
    status: 'ACTIVE',
    birthDate: '1984-03-11T00:00:00.000Z',
    preferences: { alergia: 'amendoim', mesaPreferida: '12' },
    createdAt: '2026-01-02T10:00:00.000Z',
  };

  it('nao deixa NENHUM dado pessoal do cliente atravessar', () => {
    const redigido = redactPersonalData(clienteInteiro) as Record<
      string,
      unknown
    >;
    const serializado = JSON.stringify(redigido);

    /*
     * A assercao e sobre os BYTES, e nao sobre as chaves. Uma verificacao
     * campo a campo passaria verde no dia em que a redacao movesse o valor
     * para dentro de outro galho — que e como este tipo de defeito costuma
     * voltar.
     */
    for (const vazamento of [
      'Maria Aparecida',
      '11988887777',
      'maria@exemplo.com.br',
      '1984-03-11',
      'amendoim',
    ]) {
      expect(serializado).not.toContain(vazamento);
    }
  });

  it('mantem a trilha respondendo o que uma trilha responde', () => {
    /*
     * O ponto que separa esta correcao de "apagar a auditoria": quem confere a
     * trilha precisa ver QUE o telefone mudou. `phone: "<redigido>"` responde a
     * pergunta inteira; o numero anterior nao e auditoria, e uma copia do dado
     * pessoal com outro nome.
     */
    const redigido = redactPersonalData(clienteInteiro) as Record<
      string,
      unknown
    >;

    expect(redigido.id).toBe('cus-1');
    expect(redigido.tenantId).toBe('t-1');
    expect(redigido.status).toBe('ACTIVE');
    expect(redigido.createdAt).toBe('2026-01-02T10:00:00.000Z');
    expect(redigido.phone).toBe(AUDIT_REDACTED);
    expect(redigido.name).toBe(AUDIT_REDACTED);
    // A CHAVE sobrevive: some o valor, nao a evidencia de que o campo existe.
    expect(Object.keys(redigido).sort()).toEqual(
      Object.keys(clienteInteiro).sort(),
    );
  });

  it('redige campo pessoal NULO tambem', () => {
    /*
     * `phone: null` diz "esta pessoa nao tem telefone", que e informacao sobre
     * ela. E um `null` que passa e um campo que a proxima leitura considera
     * ja tratado.
     */
    const redigido = redactPersonalData({ phone: null, status: null }) as Record<
      string,
      unknown
    >;
    expect(redigido.phone).toBe(AUDIT_REDACTED);
    expect(redigido.status).toBeNull();
  });

  it('alcanca dado pessoal aninhado, que e onde ele costuma se esconder', () => {
    const redigido = redactPersonalData({
      pedido: {
        id: 'ord-1',
        entrega: {
          address: 'Rua das Flores, 123',
          zipCode: '01310-100',
          contato: { name: 'Joao', phone: '11977776666' },
        },
      },
    });
    const serializado = JSON.stringify(redigido);

    expect(serializado).not.toContain('Rua das Flores');
    expect(serializado).not.toContain('01310-100');
    expect(serializado).not.toContain('11977776666');
    expect(serializado).toContain('ord-1');
  });

  it('nao confunde nome de campo tecnico com dado pessoal', () => {
    /*
     * A comparacao e por nome EXATO. Prefixo casaria `status` dentro de
     * `statusPhone`; substring casaria `name` dentro de `filename`, e um nome
     * de arquivo redigido esconderia justamente o que a trilha mostra.
     */
    const redigido = redactPersonalData({
      filename: 'relatorio.pdf',
      displayName: 'Balcao 3',
      nameId: 'abc',
      hasEmail: true,
    }) as Record<string, unknown>;

    expect(redigido.filename).toBe('relatorio.pdf');
    expect(redigido.displayName).toBe('Balcao 3');
    expect(redigido.nameId).toBe('abc');
    expect(redigido.hasEmail).toBe(true);
  });

  it('nao percorre estrutura sem fundo', () => {
    // Um objeto ciclico chegaria aqui so por engano, mas um `RangeError` dentro
    // da gravacao de auditoria derrubaria a operacao que estava sendo auditada
    // — a trilha nunca pode ser a causa da falha do que ela observa.
    const fundo: Record<string, unknown> = {};
    let cursor = fundo;
    for (let i = 0; i < 40; i += 1) {
      cursor.filho = {};
      cursor = cursor.filho as Record<string, unknown>;
    }
    cursor.phone = '11988887777';

    const serializado = JSON.stringify(redactPersonalData(fundo));
    expect(serializado).not.toContain('11988887777');
  });

  it('recusa uma lista longa inteira em vez de tratar so o comeco', () => {
    // Redigir os primeiros e deixar o resto passar seria pior que recusar:
    // daria a aparencia de tratamento.
    const despejo = Array.from({ length: 501 }, (_, i) => ({
      phone: `1199999${String(i).padStart(4, '0')}`,
    }));
    expect(redactPersonalData(despejo)).toBe(AUDIT_REDACTED);
  });

  it('deixa passar o que nao foi informado', () => {
    expect(redactAuditPayload(undefined)).toBeUndefined();
  });

  /*
   * A PROVA QUE FECHA O DEFEITO ORIGINAL.
   *
   * As acima cobrem o redator. Esta cobre o CAMINHO: o que efetivamente chega
   * ao banco quando alguem grava trilha pelo servico. Sem ela, o redator
   * poderia estar correto e desconectado — que e exatamente o estado em que
   * `RetentionService` passou meses.
   */
  it('o que chega ao banco pela auditoria ja vem redigido', async () => {
    const criadas: Array<Record<string, unknown>> = [];
    const tx = {
      auditLog: {
        create: jest.fn(async (args: { data: Record<string, unknown> }) => {
          criadas.push(args.data);
          return args.data;
        }),
      },
    };
    const service = new AuditLogService(tx as never);

    await service.createWithin(tx as never, {
      tenantId: 't-1',
      branchId: 'b-1',
      userId: 'u-1',
      action: 'customer.updated',
      entity: 'Customer',
      entityId: 'cus-1',
      before: clienteInteiro,
      after: { ...clienteInteiro, phone: '11955554444' },
      metadata: { customerId: 'cus-1', email: 'maria@exemplo.com.br' },
    });

    const gravado = JSON.stringify(criadas[0]);
    expect(criadas).toHaveLength(1);
    for (const vazamento of [
      'Maria Aparecida',
      '11988887777',
      '11955554444',
      'maria@exemplo.com.br',
      'amendoim',
    ]) {
      expect(gravado).not.toContain(vazamento);
    }
    // E a trilha continua sendo trilha.
    expect(criadas[0].action).toBe('customer.updated');
    expect(criadas[0].entityId).toBe('cus-1');
    expect(criadas[0].userId).toBe('u-1');
  });
});
