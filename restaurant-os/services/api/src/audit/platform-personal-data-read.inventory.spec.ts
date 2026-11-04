import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import type { ConfigService } from '@nestjs/config';
import { AppModule } from '../app.module';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { httpRouteTemplate } from '../auth/route-template';
import {
  TenantContextService,
  readSystemScopeAudits,
  resetSystemScopeAudits,
} from '../database/tenant-context.service';
import {
  collectModuleControllers,
  collectModuleRoutes,
} from '../testing/module-route-graph';

/**
 * INVENTARIO DA LEITURA DE DADO PESSOAL EM `/platform`.
 *
 * O QUE ESTA LISTA IMPEDE. O dono da plataforma abre a conta de um cliente e le
 * nome, e-mail, cargo e situacao de cada funcionario. Ate 30/08/2026 isso nao
 * deixava linha nenhuma — e o que protege o dono nao e limitar o acesso dele, e
 * poder provar depois o que foi acessado. Duas rotas passaram a registrar; o
 * risco que sobra e o da TERCEIRA, que alguem acrescenta daqui a seis meses sem
 * lembrar que existe registro.
 *
 * Por isso a comparacao e de CONJUNTO INTEIRO, contra o grafo real de
 * `imports` do `AppModule` — a mesma travessia dos contratos de rota. Uma rota
 * nova de `/platform` reprova este arquivo ate alguem escrever, aqui, em qual
 * dos dois lados ela cai e por que. Classificar deixa de ser lembranca e passa
 * a ser condicao de merge.
 */

const routes = collectModuleRoutes(AppModule);
const platformRoutes = routes.filter((route) =>
  route.path.startsWith('/platform'),
);
const platformReads = platformRoutes.filter((route) => route.verb === 'GET');

/**
 * AS LEITURAS QUE DEVOLVEM DADO DE UMA PESSOA. Estas escrevem `AuditLog`.
 */
const LEITURAS_COM_DADO_PESSOAL: readonly string[] = [
  'GET /platform/provision-runs/:onboardingRunId',
  'GET /platform/tenants/:id',
  'GET /platform/tenants/:tenantId/branches/:branchId/terminal-orders-grants',
];

/**
 * AS DEMAIS LEITURAS DE `/platform`, cada uma com o motivo de NAO registrar.
 *
 * "Nao registra" e uma decisao tao revisavel quanto "registra", e por isso ela
 * tambem e escrita. O criterio e um so: a resposta identifica uma PESSOA?
 * Contagem, dinheiro, estado de fila e saude de integracao nao identificam.
 */
const LEITURAS_SEM_DADO_PESSOAL: Readonly<Record<string, string>> = {
  'GET /platform/overview':
    'Contagens agregadas da plataforma inteira (contas, usuarios, filiais, sessoes e caixas abertos). Numeros, nenhum nome.',
  'GET /platform/tenants':
    'Nome comercial, slug e contagens por conta, mais o estado da assinatura. LIMITROFE de proposito: a razao social de um MEI pode ser o nome do dono. Fica de fora porque e o indice que o console carrega e revalida a cada foco de janela — registra-lo transformaria abrir a tela em centenas de linhas por dia sobre TODOS os clientes de uma vez, que e ruido, nao rastro. O acesso ao dado da PESSOA acontece um cliente por vez, na gaveta, e la ele e registrado.',
  'GET /platform/tenants/:id/lifecycle':
    'Previa do encerramento: contagens de trabalho vivo, bloqueios legais e os avisos de cada degrau. Conta quantos usuarios estao ativos, nunca quem sao.',
  'GET /platform/tenants/:tenantId/commercial/subscription':
    'Situacao comercial da conta: plano, ciclo, carencia. Dinheiro do cliente, nao dado de pessoa.',
  'GET /platform/tenants/:tenantId/commercial/usage':
    'Consumo do plano contra os limites contratados. Numeros.',
  'GET /platform/tenants/:tenantId/commercial/billing':
    'Livro de cobrancas da mensalidade do MaWall: valores, status e ids do provedor.',
  'GET /platform/tenants/:tenantId/onboarding':
    'Progresso das etapas de implantacao da conta. Estado de checklist.',
  'GET /platform/tenants/:tenantId/integrations/data-health':
    'Saude das conexoes de integracao: versao de adapter, contagens de registros e ultimo erro. Nenhum dado de cliente final atravessa.',
  'GET /platform/tenants/:tenantId/integrations/ifood-production-grants':
    'Grant de pedidos do iFood por loja: aplicativo, loja e marca (identificadores de empresa), revisao, validade, as evidencias que a propria plataforma escreveu ao emitir, a dispensa da sonda de merchants (motivo e instante), o desfecho da sonda com a primeira leitura que confirmou a autorizacao da loja e a previa da renovacao em lote. Nenhum cliente final, funcionario, quem emitiu ou segredo atravessa.',
  'GET /platform/commercial/plans':
    'Catalogo de planos da plataforma. Nao pertence a conta nenhuma.',
  'GET /platform/background-jobs/dead-letter':
    'Fila de mortos por grupo: identidade do job, contagem e digital do erro. A DLQ nunca carrega payload nem stack (`dead-letter-classifier.ts`).',
  'GET /platform/background-jobs/dead-letter/summary':
    'Contagem e classificacao da fila inteira. So numeros e vereditos.',
  'GET /platform/background-jobs/dead-letter/:id/preview':
    'Envelopes de um grupo antes de decidir: id, estado, tipo e digital do erro. O `select` nao traz payload.',
  'GET /platform/outbox/dead-letter':
    'Eventos de outbox parados: tipo, agregado, tentativas e ultimo erro SANITIZADO. O `select` nao traz `payload`.',
};

describe('inventario de leitura de dado pessoal em /platform', () => {
  it('enxerga as rotas de /platform pelo grafo real do AppModule', () => {
    expect(platformRoutes.length).toBeGreaterThan(30);
    expect(platformReads.length).toBeGreaterThan(10);
  });

  it('classifica TODA leitura de /platform, sem sobra nem falta', () => {
    /*
     * MUTACAO QUE ISTO PEGA: uma rota nova de `/platform` que devolva dado de
     * pessoa e nasca sem `@PlatformPersonalDataRead`. Ela cai aqui como rota
     * nao classificada, e o conserto e escrever de que lado ela esta.
     */
    const declaradas = platformReads
      .filter((route) => route.personalDataRead !== null)
      .map((route) => route.route)
      .sort();
    const naoDeclaradas = platformReads
      .filter((route) => route.personalDataRead === null)
      .map((route) => route.route)
      .sort();

    expect(declaradas).toEqual([...LEITURAS_COM_DADO_PESSOAL].sort());
    expect(naoDeclaradas).toEqual(
      Object.keys(LEITURAS_SEM_DADO_PESSOAL).sort(),
    );
  });

  it('nao deixa entrada morta na lista das que nao registram', () => {
    const existentes = new Set(platformReads.map((route) => route.route));
    const orfas = Object.keys(LEITURAS_SEM_DADO_PESSOAL).filter(
      (route) => !existentes.has(route),
    );
    expect(orfas).toEqual([]);
  });

  it('exige motivo escrito para cada leitura deixada de fora do registro', () => {
    const curtas = Object.entries(LEITURAS_SEM_DADO_PESSOAL)
      .filter(([, motivo]) => motivo.trim().length < 40)
      .map(([route]) => route);
    expect(curtas).toEqual([]);
  });

  it('cada leitura registrada declara finalidade PROPRIA, nunca uma constante', () => {
    /*
     * A doenca que este teste vigia tem nome e endereco: a elevacao
     * cross-tenant carregou por anos a frase fixa 'Executar rota administrativa
     * cross-tenant autenticada'. Finalidade que nao varia nao e finalidade.
     */
    const finalidades = platformReads
      .map((route) => route.personalDataRead?.purpose)
      .filter((purpose): purpose is string => typeof purpose === 'string');

    expect(finalidades).toHaveLength(LEITURAS_COM_DADO_PESSOAL.length);
    expect(new Set(finalidades).size).toBe(finalidades.length);
    for (const finalidade of finalidades) {
      expect(finalidade.trim().length).toBeGreaterThanOrEqual(40);
    }
  });

  it('cada leitura registrada diz QUAIS campos pessoais ela entrega', () => {
    for (const route of platformReads) {
      if (!route.personalDataRead) continue;
      expect(route.personalDataRead.records.length).toBeGreaterThan(0);
      expect(route.personalDataRead.subjectTenantPath.length).toBeGreaterThan(
        0,
      );
    }
  });

  it('nenhuma rota FORA de /platform usa o decorador — a linha iria para a conta errada', () => {
    /*
     * O registro grava com `tenantId` = a conta LIDA. Isso so e correto sob o
     * escopo de sistema que o `SuperAdminGuard` abre: fora dele, o guard do
     * Prisma injeta o tenant da requisicao e a linha iria para a conta de quem
     * leu, e nao para a de quem foi lido — um registro que existe e aponta para
     * o lugar errado, que e pior que registro nenhum.
     */
    const foraDaPlataforma = routes
      .filter(
        (route) =>
          route.personalDataRead !== null &&
          !route.path.startsWith('/platform'),
      )
      .map((route) => route.route);
    expect(foraDaPlataforma).toEqual([]);

    const semSuperAdmin = routes
      .filter(
        (route) =>
          route.personalDataRead !== null &&
          !route.guards.includes('SuperAdminGuard'),
      )
      .map((route) => route.route);
    expect(semSuperAdmin).toEqual([]);
  });
});

describe('o molde da rota que a auditoria carrega', () => {
  function contextFor(
    controller: new (...args: never[]) => unknown,
    handler: unknown,
    method: string,
    request: Record<string, unknown> = {},
  ): ExecutionContext {
    return {
      getType: () => 'http',
      getClass: () => controller,
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => ({ method, ...request }) }),
    } as unknown as ExecutionContext;
  }

  it('produz EXATAMENTE o mesmo caminho que a travessia das specs de contrato', () => {
    /*
     * Duas implementacoes do mesmo calculo — uma de producao
     * (`auth/route-template.ts`) e uma de teste (`testing/module-route-graph.ts`,
     * fora do artefato de build) — divergiriam em silencio: nao ha teste que
     * fique vermelho quando as duas discordam, so uma trilha que passa a mentir
     * o caminho. Aqui elas sao comparadas rota a rota, no grafo inteiro.
     */
    const esperado = new Map(
      routes.map((route) => [
        `${route.controller}.${route.handler}`,
        route.route,
      ]),
    );
    const conferidas: string[] = [];

    for (const controller of collectModuleControllers(AppModule)) {
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        if (name === 'constructor') continue;
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        const methodMetadata: unknown = Reflect.getMetadata(
          METHOD_METADATA,
          handler,
        );
        if (typeof methodMetadata !== 'number') continue;

        const chave = `${controller.name}.${name}`;
        const verb = RequestMethod[methodMetadata] ?? String(methodMetadata);
        expect(httpRouteTemplate(contextFor(controller, handler, verb))).toBe(
          esperado.get(chave),
        );
        conferidas.push(chave);
      }
    }

    expect(conferidas.length).toBe(routes.length);
  });
});

describe('a finalidade da elevacao cross-tenant', () => {
  const SUPER_ADMIN = 'dono@mawall.test';

  function guardWith(tenantContext: TenantContextService) {
    return new SuperAdminGuard(
      { get: () => SUPER_ADMIN } as unknown as ConfigService,
      tenantContext,
    );
  }

  function platformContext(
    controller: new (...args: never[]) => unknown,
    handler: unknown,
    verb: string,
  ): ExecutionContext {
    const request = {
      method: verb,
      authUser: { id: 'super-admin-1', email: SUPER_ADMIN },
    } as unknown as AuthenticatedRequest;
    return {
      getType: () => 'http',
      getClass: () => controller,
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  /** Percorre o grafo e eleva uma vez por rota de `/platform`, como o Nest faria. */
  function elevateEveryPlatformRoute() {
    const tenantContext = new TenantContextService();
    const guard = guardWith(tenantContext);
    let elevated = 0;

    for (const controller of collectModuleControllers(AppModule)) {
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        if (name === 'constructor') continue;
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        const methodMetadata: unknown = Reflect.getMetadata(
          METHOD_METADATA,
          handler,
        );
        if (typeof methodMetadata !== 'number') continue;

        const verb = RequestMethod[methodMetadata] ?? String(methodMetadata);
        const context = platformContext(controller, handler, verb);
        if (!httpRouteTemplate(context).includes(' /platform')) continue;
        tenantContext.open(() => {
          tenantContext.bindTenant('tenant-do-super-admin');
          guard.canActivate(context);
        });
        elevated += 1;
      }
    }

    return elevated;
  }

  beforeEach(() => resetSystemScopeAudits());
  afterEach(() => resetSystemScopeAudits());

  it('a auditoria de escopo passa a dizer O QUE foi feito, rota a rota', () => {
    /*
     * MUTACAO: devolver `reason` a constante
     * 'Executar rota administrativa cross-tenant autenticada' reprova este
     * bloco em duas asserções — a frase fixa volta a aparecer e as finalidades
     * deixam de ser distintas. Fica VERDE, de proposito, o teto de cardinalidade
     * logo abaixo: ele nao mede o texto, mede o custo dele.
     */
    const elevated = elevateEveryPlatformRoute();
    const audits = readSystemScopeAudits();

    expect(elevated).toBeGreaterThan(30);
    expect(audits.length).toBe(elevated);
    for (const audit of audits) {
      expect(audit.name).toBe('platform-administration');
      expect(audit.reason).not.toBe(
        'Executar rota administrativa cross-tenant autenticada',
      );
      expect(audit.reason).toMatch(
        /^Rota administrativa cross-tenant: [A-Z]+ \/platform/,
      );
    }
    expect(new Set(audits.map((audit) => audit.reason)).size).toBe(elevated);
  });

  it('CONTROLE NEGATIVO: dizer a rota nao cria uma serie de auditoria a mais', () => {
    /*
     * `subject` ja era `Controller.handler`, ou seja ja variava por rota: a
     * frase nova e uma bijecao com ele. Este teste existe porque a alternativa
     * obvia — carimbar a URL — estouraria o teto de 128 series com o uso normal
     * (uma serie por CLIENTE), e o estouro nao degrada: LANCA, e o console do
     * dono para de abrir.
     */
    const elevated = elevateEveryPlatformRoute();
    const audits = readSystemScopeAudits();

    expect(new Set(audits.map((audit) => audit.subject)).size).toBe(elevated);
    expect(audits.length).toBeLessThan(128);
  });

  it('recusa carimbar um id concreto no lugar do molde da rota', () => {
    const tenantContext = new TenantContextService();
    tenantContext.open(() => {
      tenantContext.bindTenant('tenant-do-super-admin');
      expect(() =>
        tenantContext.elevateToPlatform({
          subject: 'PlatformController.tenant',
          route: 'GET /platform/tenants/6f1d9a2c-3b44-4d55-9e66-77aa88bb99cc',
        }),
      ).toThrow('SYSTEM_SCOPE_ROUTE_TEMPLATE_CONCRETE');
    });
  });
});
