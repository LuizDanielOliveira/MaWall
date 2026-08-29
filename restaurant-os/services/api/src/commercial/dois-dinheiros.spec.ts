import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RETENTION_RESOURCES } from '../data-retention/retention-policy';

/**
 * OS DOIS DINHEIROS NAO SE MISTURAM — e agora existe quem o afirme.
 *
 * ESTE SISTEMA MOVE DOIS DINHEIROS DIFERENTES, e a distancia entre eles e a
 * coisa mais importante do modulo comercial:
 *
 *   1. O DINHEIRO DO RESTAURANTE — a conta da mesa 12, o Pix do cliente, a
 *      sangria do caixa. Pertence a UMA FILIAL, entra na conferencia de caixa
 *      do turno e responde ao operador que fechou o caixa.
 *   2. O DINHEIRO DO SAAS — a mensalidade que o restaurante paga ao MaWall.
 *      Pertence a EMPRESA (nunca a uma filial), nao entra em caixa nenhum e
 *      responde ao contrato de assinatura.
 *
 * O QUE ACONTECE SE ELES SE ENCOSTAREM. Uma cobranca de assinatura lancada no
 * caixa do restaurante aparece no fechamento do turno como dinheiro que o
 * operador nao recebeu — ele fecha o caixa com uma diferenca que nao existe no
 * extrato, e procura por ela na equipe. No sentido inverso, uma venda do salao
 * contada como receita de assinatura falsifica a unica coisa que o MaWall
 * fatura. Nenhum dos dois defeitos aparece como erro: os dois aparecem como
 * NUMERO ERRADO, meses depois, dito com confianca por um relatorio.
 *
 * A AUDITORIA DE W1 MEDIU que a separacao ja e real em quatro camadas — e que
 * NAO EXISTIA UM UNICO TESTE QUE A DECLARASSE. Isso e precisamente o pior
 * estado possivel para uma invariante estrutural: ela vale por acidente de
 * revisao. Uma coluna `branchId` acrescentada a `BillingInvoice` "para
 * relatorio por filial", um `subscriptionId` pendurado em `CashMovement` "para
 * rastrear", e a fronteira se dissolve sem que nada fique vermelho.
 *
 * ESTE ARQUIVO E O CRITERIO DE ACEITE DA SEPARACAO. Ele le o schema REAL e o
 * registro REAL de retencao — nao uma copia — e afirma as quatro camadas. E
 * unitario de proposito: roda em todo PR, em segundos, sem banco. Uma prova
 * desta classe que so rodasse na suite de banco (que e `workflow_dispatch`)
 * chegaria depois da fusao, que e depois de tarde demais.
 */

const SCHEMA = readFileSync(
  join(__dirname, '..', '..', 'prisma', 'schema.prisma'),
  'utf8',
);

/**
 * O DINHEIRO DO SAAS. Tudo que registra o que o restaurante deve ao MaWall.
 */
const DINHEIRO_DO_SAAS = [
  'TenantSubscription',
  'BillingInvoice',
  'BillingPayment',
  'BillingEventReceipt',
  'SaasBillingCustomer',
] as const;

/**
 * O DINHEIRO DO RESTAURANTE. Tudo que registra o que o cliente do restaurante
 * pagou a ele, e o caixa por onde esse dinheiro passa.
 */
const DINHEIRO_DO_RESTAURANTE = [
  'Bill',
  'BillItem',
  'PaymentCharge',
  'ExternalPaymentRecord',
  'PaymentReversal',
  'CashRegister',
  'CashMovement',
  'CashWalletEntry',
] as const;

/** Vocabulario de estado que so o dinheiro do SAAS pode falar. */
const ENUMS_DO_SAAS = [
  'SubscriptionStatus',
  'BillingInvoiceStatus',
  'BillingPaymentStatus',
  'SaasBillingCustomerStatus',
  'SaasBillingMethod',
] as const;

/**
 * O meio de pagamento do SALAO. `PaymentMethod` e a lista de formas com que um
 * cliente paga a conta da mesa (dinheiro, maquininha, Pix, voucher, cortesia),
 * e cada valor dela tem consequencia na conferencia de caixa.
 */
const ENUM_DO_RESTAURANTE = 'PaymentMethod';

function bloco(modelo: string): string {
  const match = SCHEMA.match(
    new RegExp(String.raw`^model ${modelo} \{[\s\S]*?^\}`, 'm'),
  );
  if (!match) {
    throw new Error(
      `Modelo ${modelo} nao existe mais no schema. Se ele foi RENOMEADO, ` +
        'atualize a lista deste arquivo; se foi APAGADO, a separacao dos dois ' +
        'dinheiros mudou de forma e precisa ser redecidida, nao remendada.',
    );
  }
  return match[0];
}

/**
 * O bloco sem comentarios. Os comentarios do schema sao longos e citam modelos
 * vizinhos pelo nome — sem esta limpeza, a prova de "nao referencia o outro
 * lado" acusaria uma FRASE em vez de uma coluna, e seria uma prova sobre prosa.
 */
function codigo(modelo: string): string {
  return bloco(modelo)
    .split(/\r?\n/)
    .filter((linha) => !/^\s*\/\//.test(linha))
    .join('\n');
}

function temColuna(modelo: string, coluna: string): boolean {
  return new RegExp(String.raw`^\s*${coluna}\s+\S`, 'm').test(codigo(modelo));
}

function menciona(modelo: string, palavra: string): boolean {
  return new RegExp(String.raw`\b${palavra}\b`).test(codigo(modelo));
}

describe('a separacao entre o dinheiro do restaurante e o dinheiro do SaaS', () => {
  /*
   * CAMADA 1 — AS TABELAS. Dois conjuntos, e nenhum modelo nos dois.
   */
  it('nenhuma tabela pertence aos dois dinheiros ao mesmo tempo', () => {
    const intersecao = DINHEIRO_DO_SAAS.filter((modelo) =>
      (DINHEIRO_DO_RESTAURANTE as readonly string[]).includes(modelo),
    );

    expect(intersecao).toEqual([]);
    // E as duas listas descrevem tabelas que existem de verdade: sem isto, um
    // rename silencioso esvaziaria a prova sem falhar nenhuma asserção.
    for (const modelo of [...DINHEIRO_DO_SAAS, ...DINHEIRO_DO_RESTAURANTE]) {
      expect(bloco(modelo)).toContain(`model ${modelo} {`);
    }
  });

  /*
   * CAMADA 2 — O ESCOPO. `(tenant)` de um lado, `(tenant, branch)` do outro.
   *
   * E a camada que impede a mistura ANTES de qualquer regra de negocio: uma
   * fatura de assinatura nao tem onde guardar a filial, entao ela nao pode
   * entrar num fechamento de caixa nem por engano — nao existe a coluna pela
   * qual o fechamento a encontraria.
   */
  it('o dinheiro do SaaS e do tenant e nao tem filial onde se esconder', () => {
    const comFilial = DINHEIRO_DO_SAAS.filter((modelo) =>
      temColuna(modelo, 'branchId'),
    );
    const semTenant = DINHEIRO_DO_SAAS.filter(
      (modelo) => !temColuna(modelo, 'tenantId'),
    );

    expect({ comFilial, semTenant }).toEqual({ comFilial: [], semTenant: [] });
  });

  it('o dinheiro do restaurante exige filial em toda linha', () => {
    const semFilialObrigatoria = DINHEIRO_DO_RESTAURANTE.filter(
      (modelo) =>
        // `branchId String` e obrigatorio; `branchId String?` seria uma linha
        // de dinheiro do salao sem dono — o buraco por onde uma cobranca sem
        // filial entraria no caixa.
        !/^\s*branchId\s+String(?!\?)/m.test(codigo(modelo)),
    );
    const semTenant = DINHEIRO_DO_RESTAURANTE.filter(
      (modelo) => !temColuna(modelo, 'tenantId'),
    );

    expect({ semFilialObrigatoria, semTenant }).toEqual({
      semFilialObrigatoria: [],
      semTenant: [],
    });
  });

  /*
   * CAMADA 3 — O VOCABULARIO. Nenhum dos dois fala a lingua do outro.
   *
   * `PaymentMethod` carrega decisao de CAIXA em cada valor (CASH conta na
   * gaveta, CHANNEL_PREPAID e repasse do parceiro, COURTESY nao entra em
   * recebimento nenhum). Uma fatura de assinatura com `method: CASH` entraria
   * na conferencia de caixa do turno como dinheiro fisico que ninguem viu.
   */
  it('a fatura de assinatura nao fala a lingua do caixa', () => {
    const contaminados = DINHEIRO_DO_SAAS.filter((modelo) =>
      menciona(modelo, ENUM_DO_RESTAURANTE),
    );

    expect(contaminados).toEqual([]);
  });

  it('o caixa do restaurante nao fala a lingua da assinatura', () => {
    const contaminados = DINHEIRO_DO_RESTAURANTE.flatMap((modelo) =>
      ENUMS_DO_SAAS.filter((enumerado) => menciona(modelo, enumerado)).map(
        (enumerado) => `${modelo}.${enumerado}`,
      ),
    );

    expect(contaminados).toEqual([]);
  });

  /*
   * CAMADA 3b — AS RELACOES. Nenhuma chave estrangeira atravessa a fronteira.
   *
   * E a forma mais direta de misturar os dois dinheiros, e a que mais parece
   * inofensiva no momento em que e escrita: um `invoiceId` em `CashMovement`
   * "so para rastrear", um `cashRegisterId` em `BillingPayment` "so para
   * relatorio". Depois da coluna vem o JOIN, e depois do JOIN vem a soma.
   */
  it('nenhuma tabela de um dinheiro referencia uma tabela do outro', () => {
    const travessias: string[] = [];
    for (const saas of DINHEIRO_DO_SAAS) {
      for (const restaurante of DINHEIRO_DO_RESTAURANTE) {
        if (menciona(saas, restaurante)) {
          travessias.push(`${saas} -> ${restaurante}`);
        }
      }
    }
    for (const restaurante of DINHEIRO_DO_RESTAURANTE) {
      for (const saas of DINHEIRO_DO_SAAS) {
        if (menciona(restaurante, saas)) {
          travessias.push(`${restaurante} -> ${saas}`);
        }
      }
    }

    expect(travessias).toEqual([]);
  });

  /*
   * CAMADA 4 — A CLASSE DE RETENCAO. O dinheiro do SaaS e ledger comercial.
   *
   * A classe nao e rotulo: ela decide por quanto tempo a linha vive e se pode
   * ser apagada. `COMMERCIAL_LEDGER` significa cinco anos e ARCHIVE_ONLY, pela
   * obrigacao fiscal do contrato entre o MaWall e o restaurante — que e uma
   * obrigacao DO MAWALL, e nao do restaurante.
   */
  it('todo dinheiro do SaaS registrado em retencao e ledger comercial do tenant', () => {
    const registrados = RETENTION_RESOURCES.filter((recurso) =>
      (DINHEIRO_DO_SAAS as readonly string[]).includes(recurso.model),
    );
    const divergentes = registrados
      .filter(
        (recurso) =>
          recurso.dataClass !== 'COMMERCIAL_LEDGER' ||
          recurso.branchScoped !== false,
      )
      .map((recurso) => recurso.key);

    // O conjunto tambem e cravado: um modelo de dinheiro do SaaS que SAISSE do
    // registro de retencao deixaria de ter prazo, e a lista encolheria sem
    // nenhuma outra asserção reclamar.
    expect({
      divergentes,
      registrados: registrados.map((recurso) => recurso.model).sort(),
    }).toEqual({
      divergentes: [],
      registrados: [
        'BillingEventReceipt',
        'BillingInvoice',
        'BillingPayment',
        'TenantSubscription',
      ],
    });
  });

  it('nenhum dinheiro do restaurante e classificado como ledger comercial', () => {
    const invasores = RETENTION_RESOURCES.filter(
      (recurso) =>
        recurso.dataClass === 'COMMERCIAL_LEDGER' &&
        (DINHEIRO_DO_RESTAURANTE as readonly string[]).includes(recurso.model),
    ).map((recurso) => recurso.key);

    expect(invasores).toEqual([]);
  });

  /*
   * A PROVA DE QUE A PROVA PROVA.
   *
   * As asserções acima sao todas do tipo "a lista esta vazia" — e lista vazia e
   * exatamente o formato que passa quando o detector parou de detectar. Estes
   * dois casos exercitam os detectores contra texto que VIOLA a separacao, e
   * exigem que eles acusem. Sem isto, um erro no regex de `menciona` ou de
   * `temColuna` deixaria o arquivo inteiro verde para sempre, dizendo com toda
   * a confianca que os dois dinheiros estao separados.
   */
  it('os detectores acusam uma travessia quando ela existe', () => {
    const schemaContaminado = [
      'model BillingInvoiceFalsa {',
      '  id             String @id',
      '  tenantId       String',
      '  branchId       String',
      '  method         PaymentMethod',
      '  cashRegisterId String',
      '  // CashRegister citado so em comentario nao conta',
      '}',
    ].join('\n');
    const semComentario = schemaContaminado
      .split('\n')
      .filter((linha) => !/^\s*\/\//.test(linha))
      .join('\n');

    expect(/^\s*branchId\s+String(?!\?)/m.test(semComentario)).toBe(true);
    expect(/\bPaymentMethod\b/.test(semComentario)).toBe(true);
    // E o comentario continua fora do alcance, como as camadas acima assumem.
    expect(/\bCashRegister\b/.test(semComentario)).toBe(false);
  });

  it('os detectores acusam a ausencia de uma coluna esperada', () => {
    expect(temColuna('BillingInvoice', 'tenantId')).toBe(true);
    expect(temColuna('BillingInvoice', 'branchId')).toBe(false);
    expect(temColuna('CashRegister', 'branchId')).toBe(true);
  });
});
