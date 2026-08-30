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
    const redigido = redactPersonalData({
      phone: null,
      status: null,
    }) as Record<string, unknown>;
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

  /*
   * O SEGUNDO DEFEITO: NOME COMPOSTO ATRAVESSAVA INTEIRO.
   *
   * Os casos acima nasceram de uma rede que so casava nome EXATO. Bastava o
   * campo se chamar `ownerEmail` em vez de `email` para o valor passar — foi
   * assim que a rede foi furada, gravando um e-mail de teste e vendo que ele
   * chegava ao banco. Os testes daqui para baixo reprovam contra aquela rede.
   *
   * Todo valor abaixo e SINTETICO.
   */
  describe('nome composto de campo', () => {
    it('nao deixa e-mail atravessar so por o campo ter nome composto', () => {
      const redigido = redactPersonalData({
        ownerEmail: 'dono@exemplo.invalido',
        actorEmail: 'operador@exemplo.invalido',
        subjectEmail: 'titular@exemplo.invalido',
        tenantId: 't-1',
      }) as Record<string, unknown>;

      expect(redigido.ownerEmail).toBe(AUDIT_REDACTED);
      expect(redigido.actorEmail).toBe(AUDIT_REDACTED);
      expect(redigido.subjectEmail).toBe(AUDIT_REDACTED);
      expect(redigido.tenantId).toBe('t-1');
    });

    it('pega o endereco do cliente, que o schema guarda um pedaco por coluna', () => {
      /*
       * A lista exata tinha `address`, `street` e `zipcode`. O schema escreve
       * `addressStreet`, `addressNumber`, `addressPostalCode` — nenhuma das
       * colunas reais casava com nenhuma das entradas da lista.
       */
      const redigido = redactPersonalData({
        addressStreet: 'Rua Sintetica de Teste',
        addressNumber: '1234',
        addressComplement: 'Bloco Z',
        addressDistrict: 'Bairro Sintetico',
        addressCity: 'Cidade Sintetica',
        addressState: 'ZZ',
        addressPostalCode: '00000-000',
        addressReference: 'ao lado do nada',
        addressLine: 'Rua Sintetica de Teste, 1234',
        distanceMeters: 1200,
      });
      const serializado = JSON.stringify(redigido);

      for (const vazamento of [
        'Rua Sintetica',
        '1234',
        'Bloco Z',
        'Bairro Sintetico',
        'Cidade Sintetica',
        '00000-000',
        'ao lado do nada',
      ]) {
        expect(serializado).not.toContain(vazamento);
      }
      expect(serializado).toContain('1200');
    });

    it('pega geolocalizacao de nome composto, que e a porta de alguem', () => {
      const redigido = redactPersonalData({
        arrivedLatitude: -23.000001,
        arrivedLongitude: -46.000002,
        lastLatitude: -23.000003,
        lastLongitude: -46.000004,
        distanceMeters: 900,
      }) as Record<string, unknown>;

      expect(redigido.arrivedLatitude).toBe(AUDIT_REDACTED);
      expect(redigido.arrivedLongitude).toBe(AUDIT_REDACTED);
      expect(redigido.lastLatitude).toBe(AUDIT_REDACTED);
      expect(redigido.lastLongitude).toBe(AUDIT_REDACTED);
      expect(redigido.distanceMeters).toBe(900);
    });

    it('pega documento, telefone e nota do titular com nome composto', () => {
      const redigido = redactPersonalData({
        customerDocument: '00000000000',
        customerPhoneLocalizer: '9999',
        courierName: 'Entregador Sintetico',
        fulfillmentNote: 'apartamento 000, interfone quebrado',
        customerNote: 'sem cebola, alergia sintetica',
        deliveryProofNote: 'entregue na portaria para pessoa sintetica',
        totalCents: 4200,
      });
      const serializado = JSON.stringify(redigido);

      for (const vazamento of [
        '00000000000',
        '9999',
        'Entregador Sintetico',
        'interfone quebrado',
        'alergia sintetica',
        'pessoa sintetica',
      ]) {
        expect(serializado).not.toContain(vazamento);
      }
      expect(serializado).toContain('4200');
    });

    it('le o nome do campo em qualquer convencao de escrita', () => {
      const redigido = redactPersonalData({
        owner_email: 'a@exemplo.invalido',
        'OWNER-PHONE': '+550000000000',
        HTTPRequestIp: '203.0.113.7',
      }) as Record<string, unknown>;

      expect(redigido.owner_email).toBe(AUDIT_REDACTED);
      expect(redigido['OWNER-PHONE']).toBe(AUDIT_REDACTED);
      expect(redigido.HTTPRequestIp).toBe(AUDIT_REDACTED);
    });

    it('entende o radical em portugues, que e como metade do schema fala', () => {
      const redigido = redactPersonalData({
        telefoneContato: '+550000000001',
        enderecoEntrega: 'Rua Sintetica',
        documentoTitular: '00000000000',
        dataNascimento: '1900-01-01',
        cepEntrega: '00000-000',
        bairroEntrega: 'Bairro Sintetico',
        valorCentavos: 1500,
      }) as Record<string, unknown>;

      for (const chave of [
        'telefoneContato',
        'enderecoEntrega',
        'documentoTitular',
        'dataNascimento',
        'cepEntrega',
        'bairroEntrega',
      ]) {
        expect(redigido[chave]).toBe(AUDIT_REDACTED);
      }
      expect(redigido.valorCentavos).toBe(1500);
    });
  });

  /*
   * O OUTRO LADO DA MESMA MOEDA — E ELE CUSTA IGUAL.
   *
   * Redigir demais estraga a trilha em silencio: ninguem reclama de um campo
   * que virou `<redigido>` ate o dia em que precisa dele para provar o que
   * aconteceu. Cada teste daqui para baixo fixa uma excecao que foi decidida
   * olhando a lista real de campos gravados, e todos reprovam contra a versao
   * ingenua do radical (substring, sem excecao) que era o caminho obvio.
   */
  describe('o que a regra se recusa a redigir', () => {
    it('nao redige o campo que JA e o pseudonimo', () => {
      /*
       * `emailRef` e `ipRef` saem de `pseudonymousOperationalRef`, e
       * `sourceIpHash` e hash com sal. Sao a forma segura que alguem construiu
       * de proposito, e sao o unico jeito de a trilha de autenticacao responder
       * "as mesmas falhas vieram da mesma conta". Pior: a perda seria invisivel
       * — `<redigido>` continua sendo `string`, e a assercao que existe hoje
       * sobre esses campos (`typeof ... === 'string'`) seguiria verde.
       */
      const redigido = redactPersonalData({
        emailRef: 'ref_sintetica_1',
        ipRef: 'ref_sintetica_2',
        actorEmailRef: 'ref_sintetica_3',
        subjectEmailRef: 'ref_sintetica_4',
        requestedIpRef: 'ref_sintetica_5',
        sourceIpHash: 'hash_sintetico',
      }) as Record<string, unknown>;

      expect(redigido.emailRef).toBe('ref_sintetica_1');
      expect(redigido.ipRef).toBe('ref_sintetica_2');
      expect(redigido.actorEmailRef).toBe('ref_sintetica_3');
      expect(redigido.subjectEmailRef).toBe('ref_sintetica_4');
      expect(redigido.requestedIpRef).toBe('ref_sintetica_5');
      expect(redigido.sourceIpHash).toBe('hash_sintetico');
    });

    it('nao apaga a CONTAGEM do recibo de eliminacao do titular', () => {
      /*
       * Estes quatro numeros sao o recibo que prova que o direito do titular
       * foi cumprido — e "por telefone" e o criterio da conta, nunca o
       * telefone. Um recibo com `<redigido>` no lugar do numero deixa de
       * provar qualquer coisa.
       */
      const redigido = redactPersonalData({
        deletedNotes: 3,
        deliveryOrdersByPhone: 2,
        publicOrderTicketsByPhone: 1,
        remainingDeliveriesByPhone: 0,
        maxRedemptionsPerPhone: 5,
      }) as Record<string, unknown>;

      expect(redigido.deletedNotes).toBe(3);
      expect(redigido.deliveryOrdersByPhone).toBe(2);
      expect(redigido.publicOrderTicketsByPhone).toBe(1);
      expect(redigido.remainingDeliveriesByPhone).toBe(0);
      expect(redigido.maxRedemptionsPerPhone).toBe(5);
    });

    it('nao redige a explicacao que a trilha da de si mesma', () => {
      /*
       * `descrIPtion`, `scrIPt` e `previousSubscrIPtionId` sao tres campos
       * reais desta trilha, e os tres contem `ip`. Substring redigiria
       * justamente o texto que explica o que aconteceu.
       */
      const redigido = redactPersonalData({
        description: 'conexao do canal reaberta',
        script: 'segregate-cash-duty',
        previousSubscriptionId: 'sub-1',
        recipientId: 'rec-1',
        equipmentId: 'eq-1',
      }) as Record<string, unknown>;

      expect(redigido.description).toBe('conexao do canal reaberta');
      expect(redigido.script).toBe('segregate-cash-duty');
      expect(redigido.previousSubscriptionId).toBe('sub-1');
      expect(redigido.recipientId).toBe('rec-1');
      expect(redigido.equipmentId).toBe('eq-1');
    });

    it('nao apaga O QUE FOI PEDIDO, que e o que a trilha existe para mostrar', () => {
      /*
       * `nameSnapshot` e `groupNameSnapshot` chegam a `AuditLog.after` pelo
       * caminho de item de pedido: sao "Sem cebola" e "Ponto da carne". Junto
       * vem `productName`, e no resto da trilha `roleName`, `sourceJobName` e
       * `tenantName`. Por isso `name` NAO e radical.
       */
      const redigido = redactPersonalData({
        nameSnapshot: 'Sem cebola',
        groupNameSnapshot: 'Ponto da carne',
        productName: 'Hamburguer',
        roleName: 'GERENTE',
        sourceJobName: 'payment.reconcile',
        tenantName: 'Restaurante Sintetico',
        displayName: 'Balcao 3',
        filename: 'relatorio.pdf',
      }) as Record<string, unknown>;

      expect(redigido.nameSnapshot).toBe('Sem cebola');
      expect(redigido.groupNameSnapshot).toBe('Ponto da carne');
      expect(redigido.productName).toBe('Hamburguer');
      expect(redigido.roleName).toBe('GERENTE');
      expect(redigido.sourceJobName).toBe('payment.reconcile');
      expect(redigido.tenantName).toBe('Restaurante Sintetico');
      expect(redigido.displayName).toBe('Balcao 3');
      expect(redigido.filename).toBe('relatorio.pdf');
    });

    it('distingue QUAL documento de o documento de alguem', () => {
      const redigido = redactPersonalData({
        documentType: 'NFCE',
        documentNumber: '00000000000',
        emailCount: 2,
        hasEmail: true,
        hasPhone: false,
      }) as Record<string, unknown>;

      expect(redigido.documentType).toBe('NFCE');
      expect(redigido.documentNumber).toBe(AUDIT_REDACTED);
      expect(redigido.emailCount).toBe(2);
      expect(redigido.hasEmail).toBe(true);
      expect(redigido.hasPhone).toBe(false);
    });

    it('nao confunde imposto com CPF nem arquivo compactado com CEP', () => {
      // `tax` sozinho casaria dinheiro; `zip` sozinho casaria arquivo. Por isso
      // `taxid` e `zipcode` so valem colados.
      const redigido = redactPersonalData({
        taxRate: 10,
        taxCents: 350,
        zipPath: '/tmp/backup.zip',
        taxId: '00000000000000',
        zipCode: '00000-000',
      }) as Record<string, unknown>;

      expect(redigido.taxRate).toBe(10);
      expect(redigido.taxCents).toBe(350);
      expect(redigido.zipPath).toBe('/tmp/backup.zip');
      expect(redigido.taxId).toBe(AUDIT_REDACTED);
      expect(redigido.zipCode).toBe(AUDIT_REDACTED);
    });

    it('decide o mesmo com e sem cache, para o mesmo nome repetido', () => {
      // A decisao e memorizada por nome porque isto e caminho quente. O que a
      // memorizacao nao pode fazer e mudar a resposta na segunda vez.
      const primeira = redactPersonalData({
        ownerEmail: 'a@exemplo.invalido',
        roleName: 'GERENTE',
      }) as Record<string, unknown>;
      const segunda = redactPersonalData({
        ownerEmail: 'b@exemplo.invalido',
        roleName: 'CAIXA',
      }) as Record<string, unknown>;

      expect(primeira.ownerEmail).toBe(AUDIT_REDACTED);
      expect(segunda.ownerEmail).toBe(AUDIT_REDACTED);
      expect(primeira.roleName).toBe('GERENTE');
      expect(segunda.roleName).toBe('CAIXA');
    });
  });
});
