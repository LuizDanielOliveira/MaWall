import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from '../app.module';
import {
  collectIdempotencyRoutes,
  IDEMPOTENCY_UNSAFE_METHODS,
} from './http-idempotency-route-inventory';

/**
 * O TESTE CHAMA O SERVICE, A PRODUCAO CHAMA A ROTA.
 *
 * Em 15/08/2026 o recebimento do garcom respondeu 409 em TODA tentativa, para
 * todos os tenants, com 4200 testes verdes. A causa nao estava no dinheiro:
 * o controller havia migrado para o kernel transacional, que particiona o
 * escopo do journal por filial (`branch:<filial>:<escopo>`), enquanto o
 * dominio ainda relia a propria linha pelo nome literal antigo. A rota morreu
 * antes de tocar em dinheiro e NENHUM teste percebeu, porque toda prova de
 * dinheiro do repositorio chamava `bills.registerPayment` — o metodo — e
 * nenhuma falava com o `BillsController`.
 *
 * Este contrato fecha a classe. Ele e DECLARATIVO: lista as rotas da
 * superficie de dinheiro contra a prova que as exerce e reprova quando
 *
 *   1. uma rota nova de dinheiro entra sem classificacao;
 *   2. uma rota que o controller entrega ao kernel a mao (execution `domain`)
 *      nao tem prova pelo caminho HTTP — inclusive quando ela CHEGA la por
 *      migracao, que e exatamente o movimento que matou o pagamento;
 *   3. a prova declarada nao existe, nao roda na suite com banco, nao
 *      constroi o controller/servico/kernel reais, ou nao afirma o escopo
 *      particionado que o kernel grava.
 *
 * A regra em uma frase: quem entrega o comando ao kernel dentro do controller
 * paga o preco de uma prova que atravessa o controller.
 */

/**
 * A superficie de DINHEIRO. Toda mutacao destes controllers precisa cair em
 * um dos tres mapas abaixo; nao existe rota de dinheiro sem classificacao.
 */
const MONEY_SURFACE_CONTROLLERS = new Set([
  'BillsController',
  'CashRegistersController',
  'PagSeguroWebhookController',
  'PaymentsController',
]);

type HttpCommandProof = {
  /** Escopo declarado na rota (o kernel o particiona por filial ao gravar). */
  scope: string;
  controller: string;
  handler: string;
  /** Servico de dominio que a prova precisa instanciar de verdade. */
  service: string;
  /** Spec que exerce a rota, relativo a `src/`. */
  proof: string;
};

/**
 * TIER 1 — o controller abre o comando no kernel a mao
 * (`runCriticalBranchCommand`, execution `domain`) e o dominio precisa
 * cooperar com o contexto que o kernel entrega. Foi aqui que o pagamento
 * morreu, e e aqui que a prova pelo controller e obrigatoria.
 */
const KERNEL_OWNED_MONEY_ROUTES: Record<string, HttpCommandProof> = {
  'POST /bills/:id/receipt-declarations': {
    scope: 'bill.receipt.declare',
    controller: 'BillsController',
    handler: 'declareReceipt',
    service: 'BillReceiptDeclarationsService',
    proof: 'bills/receipt-declarations.integration.spec.ts',
  },
  'POST /bills/:id/receipt-declarations/:declarationId/reject': {
    scope: 'bill.receipt.reject',
    controller: 'BillsController',
    handler: 'rejectReceipt',
    service: 'BillReceiptDeclarationsService',
    proof: 'bills/receipt-declarations.integration.spec.ts',
  },
  'POST /bills/:id/payments': {
    scope: 'bill.payment.register',
    controller: 'BillsController',
    handler: 'registerPayment',
    service: 'BillsService',
    proof: 'bills/waiter-payment-command.integration.spec.ts',
  },
  'POST /bills/:id/payments/:paymentId/reversals': {
    scope: 'bill.payment.reverse',
    controller: 'BillsController',
    handler: 'reversePayment',
    service: 'BillsService',
    proof: 'bills/bill-payment-reversal-command.integration.spec.ts',
  },
  'POST /cash-registers/open': {
    scope: 'cash-register.open',
    controller: 'CashRegistersController',
    handler: 'open',
    service: 'CashRegistersService',
    proof: 'cash-registers/cash-register-command.integration.spec.ts',
  },
  'POST /cash-registers/:id/movements': {
    scope: 'cash-register.movement.create',
    controller: 'CashRegistersController',
    handler: 'createMovement',
    service: 'CashRegistersService',
    proof: 'cash-registers/cash-register-command.integration.spec.ts',
  },
  'POST /cash-registers/:id/close': {
    scope: 'cash-register.close',
    controller: 'CashRegistersController',
    handler: 'close',
    service: 'CashRegistersService',
    proof: 'cash-registers/cash-register-command.integration.spec.ts',
  },
  'POST /cash-registers/:id/reopen': {
    scope: 'cash-register.reopen',
    controller: 'CashRegistersController',
    handler: 'reopen',
    service: 'CashRegistersService',
    proof: 'cash-registers/cash-register-command.integration.spec.ts',
  },
  /**
   * A cobranca Pix entrega o comando ao kernel A MAO porque a rota tem duas
   * metades com donos diferentes: a intencao duravel fecha com o recibo, e a
   * emissao do QR no PagBank acontece DEPOIS do commit. E exatamente por ser
   * `domain` que ela cai neste tier e paga a prova pela rota.
   */
  'POST /payments/bills/:billId/pix-charges': {
    scope: 'payment.pix-charge.create',
    controller: 'PaymentsController',
    handler: 'create',
    service: 'PaymentChargesService',
    proof: 'payments/pix-charge-lifecycle.integration.spec.ts',
  },
  /**
   * A cobranca na MAQUININHA entra neste tier pela mesma divisao estrutural da
   * Pix logo acima — recibo sobre a intencao duravel, provedor DEPOIS do commit
   * —, mas o que a fase 2 faz aqui e diferente em especie: ela nao emite um QR
   * que fica esperando, ela ACENDE um aparelho na frente do cliente.
   *
   * E por isso que a prova pela rota vale mais neste trilho do que em qualquer
   * outro. Um QR emitido duas vezes e um QR que ninguem le; uma intencao criada
   * duas vezes e uma maquininha pedindo o cartao de novo, e o cliente encosta
   * achando que a primeira falhou. Sao duas cobrancas reais, e ele so descobre
   * no extrato. So um teste que atravessa o controller ve isso: a convergencia
   * mora na costura entre o recibo do kernel (que devolve o mesmo `chargeId`) e
   * a fase 2 (que consulta em vez de criar quando ja ha intencao). Chamar o
   * servico direto pula exatamente a metade que decide.
   */
  'POST /payments/bills/:billId/terminal-charges': {
    scope: 'payment.terminal-charge.create',
    controller: 'PaymentsController',
    handler: 'createTerminalCharge',
    service: 'PaymentChargesService',
    proof: 'payments/terminal-charge-lifecycle.integration.spec.ts',
  },
  'POST /payments/charges/:id/terminal/review': {
    scope: 'payment.terminal-charge.review',
    controller: 'PaymentsController',
    handler: 'reviewTerminalCharge',
    service: 'TerminalOrderReviewService',
    proof: 'payments/terminal-order-review.integration.spec.ts',
  },
  'POST /payments/charges/:id/terminal/late-payment/adopt': {
    scope: 'payment.terminal-charge.late-adopt',
    controller: 'PaymentsController',
    handler: 'adoptLateTerminalPayment',
    service: 'TerminalOrderReviewService',
    proof: 'payments/terminal-order-review.integration.spec.ts',
  },
  'POST /payments/charges/:id/terminal/late-payment/refund': {
    scope: 'payment.terminal-charge.late-refund',
    controller: 'PaymentsController',
    handler: 'refundLateTerminalPayment',
    service: 'TerminalOrderReviewService',
    proof: 'payments/terminal-order-review.integration.spec.ts',
  },
  /**
   * O CARTAO DA POINT MINI NFC 2 (15/10/2026), com as metades na ordem inversa
   * da Pix e da maquininha integrada: a releitura no Mercado Pago vem ANTES do
   * kernel, fora de transacao, e o registro de sempre com o comprovante vem
   * dentro. A prova pela rota e a unica que ve o que importa aqui: o replay
   * devolve a mesma conta pelo recibo mesmo com o provedor fora do ar, e o
   * mesmo pagamento do provedor nunca prova duas contas.
   */
  'POST /payments/bills/:billId/card-machine-payments': {
    scope: 'payment.card-machine.register',
    controller: 'PaymentsController',
    handler: 'registerCardMachinePayment',
    service: 'CardMachinePaymentsService',
    proof: 'payments/card-machine-payment.integration.spec.ts',
  },
  /**
   * O ANEXO do comprovante da Mini a um "Debito na maquininha" que o caixa ja
   * anotou (PK-30, S184): as metades do vinculo, e nenhum dinheiro novo. A
   * prova pela rota ve o que importa: o replay devolve o mesmo anexo pelo
   * recibo, e o registro nunca ganha dois comprovantes.
   */
  'POST /payments/card-machine/inbox/:itemId/attach': {
    scope: 'payment.card-machine.attach',
    controller: 'PaymentsController',
    handler: 'attachCardMachineReceipt',
    service: 'CardMachinePaymentsService',
    proof: 'payments/card-machine-inbox.integration.spec.ts',
  },
};

/**
 * TIER 2 — quem abre a unidade de trabalho e o interceptor generico
 * (`HttpIdempotencyInterceptor`, execution `http`). O controller nao reescreve
 * o escopo, entao a divergencia que matou o pagamento nao tem onde nascer, e a
 * fronteira ja e provada uma vez em `http-idempotency.interceptor.spec.ts`.
 *
 * Este mapa NAO e uma anistia: no dia em que qualquer uma destas rotas passar
 * a chamar o kernel dentro do controller, o teste "as rotas entregues ao
 * kernel a mao sao exatamente as declaradas com prova" fica vermelho ate que a
 * prova pela rota exista. Essa e a migracao que precisa doer.
 */
const INTERCEPTOR_OWNED_MONEY_ROUTES: Record<string, string> = {
  'PATCH /bills/:id/close': 'bill.close',
  'PATCH /bills/:id/discount': 'bill.apply-discount',
  'PATCH /bills/:id/request-payment': 'bill.request-payment',
  'PATCH /bills/:id/resume': 'bill.resume',
  // Ajustes do pedido (10/11/2026): o servico da conta muda o total.
  'PATCH /bills/:id/service': 'bill.adjust-service',
  'POST /bills/session/:tableSessionId/recalculate':
    'bill.recalculate-by-session',
  'PUT /bills/:id/splits': 'bill.split',
  'POST /cash-registers/:id/link-payments': 'cash-register.link-payments',
  'POST /cash-registers/payments/ignore': 'cash-register.ignore-payments',
  'POST /cash-registers/payments/mark-reviewed-outside':
    'cash-register.mark-reviewed-outside',
  'POST /cash-registers/wallet/hold': 'cash-register.hold-in-wallet',
  'POST /cash-registers/wallet/settle': 'cash-register.settle-wallet',
  'POST /cash-registers/wallet/withdraw': 'cash-register.withdraw-wallet',
  // O estorno integrado pode ficar aqui porque o request nao fala com o PSP:
  // ele grava RefundIntent + outbox e termina. Quem cancela no PagBank e o
  // worker do PX-02, fora da transacao e depois do commit.
  'POST /payments/charges/:id/refund': 'payment.charge.refund',
  /*
   * As duas portas do estorno MORTO entram neste tier pelo mesmo argumento da
   * linha acima — o request nao fala com o PSP —, e cada uma o cumpre por um
   * motivo diferente, que precisa estar escrito porque os nomes assustam.
   *
   * `redrive` reposta a intencao no outbox e termina. Quem fala com o provedor
   * e o worker, fora da transacao e depois do commit: e literalmente o mesmo
   * desenho do estorno integrado que originou esta linha.
   *
   * `close` e a rota mais destrutiva deste controller em aparencia e a menos em
   * efeito: ela NAO move centavo nenhum. Declara que nao ha centavo a mover,
   * grava o desfecho `NOT_CAPTURED` que o dominio ja usava e fecha o aviso.
   * Nao existe chamada de provedor para o recibo do interceptor inverter.
   *
   * As duas nasceram em 29/08/2026 do defeito do aviso de estorno postado num
   * topico que nunca existiu: 16 eventos parados, nenhum entregue, e um alerta
   * na tela sem nenhuma acao possivel. Elas sao a saida que faltava.
   */
  'POST /payments/refund-intents/:id/close': 'payment.refund.dead-letter.close',
  'POST /payments/refund-intents/:id/redrive':
    'payment.refund.dead-letter.redrive',
  /*
   * As tres decisoes sobre um item da caixa de entrada da Point Mini (PK-30):
   * nenhuma fala com o provedor nem move centavo. "Nao e de conta" manda um
   * pagamento aprovado ao fechamento do caixa; "Desfazer" o traz de volta no
   * mesmo dia; "Nao vincular" segura o automatico. Todas por CAS sobre o
   * status lido, dentro da transacao do recibo.
   */
  'POST /payments/card-machine/inbox/:itemId/dismiss':
    'payment.card-machine.dismiss',
  'POST /payments/card-machine/inbox/:itemId/restore':
    'payment.card-machine.restore',
  'POST /payments/card-machine/inbox/:itemId/stop-auto':
    'payment.card-machine.stop-auto',
};

/**
 * TIER 3 — rotas de dinheiro fora do kernel por politica explicita, ja
 * revisadas em `http-idempotency-route-inventory.spec.ts`. Ficam declaradas
 * aqui para que a superficie de dinheiro seja COMPLETA: se uma delas perder o
 * skip e entrar no kernel, cai no tier certo e cobra a prova de la.
 */
const KERNEL_SKIPPED_MONEY_ROUTES: Record<string, string> = {
  // Reconsulta e varredura: o recibo HTTP guardaria a PRIMEIRA resposta e a
  // devolveria em todo replay, o que inverte o proposito das duas rotas. A
  // exatidao vem da chave DERIVADA `payment-charge:{id}` que o registerPayment
  // usa la dentro — a mesma para poll, webhook e reconciliador.
  'POST /payments/charges/:id/refresh': 'PROVIDER_CONVERGENCE',
  'POST /payments/charges/reconcile': 'PROVIDER_CONVERGENCE',
  // O poll da maquininha, e a leitura e a MESMA do `refresh` do Pix acima: um
  // recibo guardaria a primeira resposta e a devolveria em todo replay. Aqui o
  // custo dessa inversao e maior porque a janela e menor — o garcom pergunta
  // "e agora?" com o cliente em pe ao lado dele, e receberia o estado de trinta
  // segundos atras, que neste trilho e a diferenca entre "peca para encostar o
  // cartao" e "pronto".
  'POST /payments/charges/:id/terminal/refresh': 'PROVIDER_CONVERGENCE',
  /*
   * O cancelamento tem o MESMO rotulo do poll e um argumento mais forte: o
   * desfecho desta chamada e uma CORRIDA com o cliente, e nao uma consulta.
   *
   * Um recibo devolveria o veredito da primeira tentativa — "cancelei" — para
   * uma segunda feita depois de o cliente ja ter encostado o cartao. A tela
   * reabriria uma conta que tem dinheiro dentro, e o resultado e o pior estado
   * que este modulo consegue produzir: dinheiro na conta do lojista sem
   * cobranca correspondente. Ninguem procura o que nao esta registrado.
   *
   * Sem recibo, `ALREADY_PAID` chega inteiro ate o servico e leva ao mesmo
   * caminho de liquidacao do poll, pela mesma chave derivada
   * `payment-charge:{id}`.
   */
  'POST /payments/charges/:id/terminal/cancel': 'PROVIDER_CONVERGENCE',
  'POST /payments/webhooks/pagseguro': 'SIGNED_CALLBACK',
};

const API_ROOT = join(__dirname, '..', '..');
const SRC_ROOT = join(__dirname, '..');
const INTEGRATION_SUITE = 'test/jest-integration.json';

describe('financial HTTP command proof contract', () => {
  const moneyRoutes = collectIdempotencyRoutes(AppModule)
    .filter((route) => IDEMPOTENCY_UNSAFE_METHODS.has(route.method))
    .filter((route) => MONEY_SURFACE_CONTROLLERS.has(route.controller));
  const integrationTestMatch = readIntegrationTestMatch();
  const proofSources = new Map<string, string>();
  for (const command of Object.values(KERNEL_OWNED_MONEY_ROUTES)) {
    if (proofSources.has(command.proof)) continue;
    const absolute = join(SRC_ROOT, command.proof);
    proofSources.set(
      command.proof,
      existsSync(absolute) ? readFileSync(absolute, 'utf8') : '',
    );
  }

  it('enxerga a superficie de dinheiro pelo grafo real de modulos', () => {
    expect(moneyRoutes.length).toBeGreaterThanOrEqual(20);
    expect(
      [...new Set(moneyRoutes.map((route) => route.controller))].sort(),
    ).toEqual([...MONEY_SURFACE_CONTROLLERS].sort());
  });

  it('classifica toda mutacao de dinheiro: nenhuma rota nova entra muda', () => {
    const actual = Object.fromEntries(
      moneyRoutes.map((route) => [route.route, tierOf(route)]),
    );
    const expected: Record<string, string> = {};
    for (const route of Object.keys(KERNEL_OWNED_MONEY_ROUTES)) {
      expected[route] = 'KERNEL_OWNED';
    }
    for (const route of Object.keys(INTERCEPTOR_OWNED_MONEY_ROUTES)) {
      expected[route] = 'INTERCEPTOR_OWNED';
    }
    for (const route of Object.keys(KERNEL_SKIPPED_MONEY_ROUTES)) {
      expected[route] = 'KERNEL_SKIPPED';
    }

    expect(actual).toEqual(expected);
  });

  it('nunca declara a mesma rota em dois tiers', () => {
    const seen = new Map<string, number>();
    for (const route of [
      ...Object.keys(KERNEL_OWNED_MONEY_ROUTES),
      ...Object.keys(INTERCEPTOR_OWNED_MONEY_ROUTES),
      ...Object.keys(KERNEL_SKIPPED_MONEY_ROUTES),
    ]) {
      seen.set(route, (seen.get(route) ?? 0) + 1);
    }

    expect([...seen].filter(([, count]) => count > 1)).toEqual([]);
  });

  it('as rotas entregues ao kernel dentro do controller sao exatamente as declaradas com prova', () => {
    const actual = moneyRoutes
      .filter((route) => route.required?.execution === 'domain')
      .map((route) => route.route)
      .sort();

    // Uma rota que MIGRA de `http` para `domain` aparece aqui e derruba o
    // gate ate ganhar prova pela rota. Foi exatamente essa migracao, sem
    // prova, que matou o recebimento do garcom em producao.
    expect(actual).toEqual(Object.keys(KERNEL_OWNED_MONEY_ROUTES).sort());
  });

  it('mantem escopo, controller e handler declarados iguais aos da rota viva', () => {
    const actual = Object.fromEntries(
      moneyRoutes
        .filter((route) => route.route in KERNEL_OWNED_MONEY_ROUTES)
        .map((route) => [
          route.route,
          `${route.required?.scope}|${route.controller}.${route.handler}`,
        ]),
    );
    const expected = Object.fromEntries(
      Object.entries(KERNEL_OWNED_MONEY_ROUTES).map(([route, command]) => [
        route,
        `${command.scope}|${command.controller}.${command.handler}`,
      ]),
    );

    expect(actual).toEqual(expected);
  });

  it('cada rota do kernel tem prova que RODA na suite com banco real', () => {
    const violations: string[] = [];
    for (const [route, command] of Object.entries(KERNEL_OWNED_MONEY_ROUTES)) {
      const absolute = join(SRC_ROOT, command.proof);
      if (!existsSync(absolute)) {
        violations.push(`${route}: prova inexistente (${command.proof})`);
        continue;
      }
      if (!command.proof.endsWith('.integration.spec.ts')) {
        violations.push(
          `${route}: prova de dinheiro precisa rodar contra Postgres real (*.integration.spec.ts)`,
        );
      }
      if (!integrationTestMatch.has(`<rootDir>/${command.proof}`)) {
        violations.push(
          `${route}: prova nao registrada em ${INTEGRATION_SUITE} — um spec que nao roda nao e prova`,
        );
      }
    }

    expect(violations).toEqual([]);
  });

  it('cada prova atravessa o controller com o servico e o kernel REAIS', () => {
    const violations: string[] = [];
    for (const [route, command] of Object.entries(KERNEL_OWNED_MONEY_ROUTES)) {
      const source = proofSources.get(command.proof) ?? '';
      if (!source) continue;
      if (!source.includes(`new ${command.controller}(`)) {
        violations.push(
          `${route}: a prova nao constroi ${command.controller} — chamar o service nao exercita a rota`,
        );
      }
      if (!source.includes(`.${command.handler}(`)) {
        violations.push(
          `${route}: a prova nao chama o handler ${command.handler}`,
        );
      }
      if (!source.includes(`new ${command.service}(`)) {
        violations.push(
          `${route}: a prova nao constroi ${command.service} real — um duble esconde a costura kernel/dominio`,
        );
      }
      if (!source.includes('new IdempotencyService(')) {
        violations.push(
          `${route}: a prova nao usa o kernel real (IdempotencyService)`,
        );
      }
    }

    expect(violations).toEqual([]);
  });

  it('cada prova afirma o escopo PARTICIONADO que o kernel grava', () => {
    const violations: string[] = [];
    for (const [route, command] of Object.entries(KERNEL_OWNED_MONEY_ROUTES)) {
      const source = proofSources.get(command.proof) ?? '';
      if (!source) continue;
      // O fato exato que o defeito quebrou: a linha gravada e
      // `branch:<filial>:<escopo>`. Uma prova que nao le esse nome do banco
      // deixaria a divergencia passar de novo.
      if (!/branch:\$\{/.test(source)) {
        violations.push(
          `${route}: a prova nao afirma o prefixo de filial do escopo do journal`,
        );
      }
      if (!source.includes(command.scope)) {
        violations.push(
          `${route}: a prova nao afirma o escopo declarado ${command.scope}`,
        );
      }
      if (!source.includes('idempotencyKey.find')) {
        violations.push(`${route}: a prova nao le a linha do journal no banco`);
      }
    }

    expect(violations).toEqual([]);
  });
});

function tierOf(route: {
  required: { execution?: 'domain' | 'http' } | null;
  skip: unknown;
}) {
  if (route.required) {
    return route.required.execution === 'domain'
      ? 'KERNEL_OWNED'
      : 'INTERCEPTOR_OWNED';
  }
  if (route.skip) return 'KERNEL_SKIPPED';
  return 'UNCLASSIFIED';
}

function readIntegrationTestMatch(): Set<string> {
  const raw = readFileSync(join(API_ROOT, INTEGRATION_SUITE), 'utf8');
  const parsed = JSON.parse(raw) as { testMatch?: string[] };
  return new Set(parsed.testMatch ?? []);
}
