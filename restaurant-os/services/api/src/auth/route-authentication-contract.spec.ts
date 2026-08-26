import { RequestMethod } from '@nestjs/common';
import {
  MODULE_METADATA,
  PATH_METADATA,
  METHOD_METADATA,
} from '@nestjs/common/constants';
import { APP_GUARD } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PUBLIC_ROUTE_KEY } from './decorators/public-route.decorator';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from './jwt.constants';

/**
 * Token interno do `@nestjs/jwt` (`JWT_MODULE_OPTIONS`). É uma string simples e
 * não é reexportada pela raiz do pacote; declará-la aqui evita depender de um
 * caminho `dist/` privado, e o teste falha alto se o valor mudar de versão.
 */
const JWT_MODULE_OPTIONS_TOKEN = 'JWT_MODULE_OPTIONS';

/**
 * O `JwtAuthGuard` é `APP_GUARD`: toda rota nasce FECHADA. Abrir exige
 * `@PublicRoute(motivo)`.
 *
 * Este contrato existe porque a garantia real não é o guard — é a revisão.
 * Um `@PublicRoute` adicionado sem que ninguém perceba tem exatamente o mesmo
 * efeito que a rota esquecida sem `@UseGuards` que existia antes. Então a
 * lista abaixo é a fronteira externa do sistema, escrita à mão: quem abrir uma
 * porta nova precisa vir aqui, escrever qual é, e explicar quem a guarda.
 *
 * NÃO percorremos o sistema de arquivos procurando `*.controller.ts` — isso
 * erraria por omissão (controller não registrado em módulo nenhum) e por
 * excesso (controller de exemplo). Percorremos o grafo de `imports` do
 * `AppModule`, que é a mesma fonte que o Nest usa para registrar as rotas.
 */

type PublicRoute = {
  route: string;
  controller: string;
  handler: string;
  reason: string;
};

/**
 * A fronteira externa da API. Cada linha é uma decisão consciente.
 *
 * Ao adicionar: confirme que a rota tem autenticação PRÓPRIA (chave, assinatura,
 * token de uso único) ou que não expõe absolutamente nada de nenhum tenant.
 */
// Nota: `AppController` (`GET /`) NÃO aparece aqui porque não está registrado
// em módulo nenhum — é sobra do scaffold do Nest, código morto. Deixá-lo sem
// `@PublicRoute` é deliberado: se alguém registrá-lo um dia, este contrato
// falha e obriga a decisão em vez de herdar uma aprovação antiga.
const EXPECTED_PUBLIC_ROUTES = [
  'GET /health',
  // Alias de liveness para o balanceador. Assim como `/health`, nao consulta
  // banco/fila, nao recebe identificador e nao expoe qualquer dado de tenant.
  'GET /health/live',
  'GET /health/background-jobs',
  // Identidade de release da FROTA (API + os quatro workers) numa resposta só.
  // Mesma justificativa e mesmo METRICS_TOKEN de `/health/version`, com um
  // agravante que vale escrito: aqui uma única resposta descreve a topologia
  // inteira do parque, e não a versão de um processo.
  'GET /health/fleet',
  'GET /health/operations/outbox',
  'GET /health/ready',
  // Rastreabilidade de release. Aberta ao guard de JWT porque a sonda de deploy
  // consulta antes de existir sessão, mas NÃO aberta ao mundo: exige o mesmo
  // METRICS_TOKEN do outbox, porque a versão exata em produção diz a um terceiro
  // quais vulnerabilidades conhecidas se aplicam.
  'GET /health/version',
  'GET /metrics',
  // Volta do OAuth do Mercado Pago. Quem retorna da tela do provedor nao carrega
  // sessao nossa, e por isso o que autentica e o `state` assinado por HMAC,
  // emitido na metade AUTENTICADA do fluxo (POST /payments/accounts/.../link,
  // com permissao e segundo fator) e amarrado a uma linha que nos criamos para
  // a filial em que o operador ja estava logado. Nenhum identificador de filial
  // vindo da URL e aceito — sem isso, alguem chamaria este callback com um
  // `code` proprio e a filial de outra pessoa, e passaria a receber as vendas
  // dela sem que nada parecesse errado.
  'GET /payments/accounts/mercadopago/callback',
  'GET /v1/branches',
  'GET /v1/orders',
  'GET /v1/orders/:id',
  'GET /v1/payments',
  'GET /v1/products',
  'POST /auth/account-action/complete',
  'POST /auth/login',
  'POST /auth/logout',
  'POST /auth/mfa/login/complete',
  'POST /auth/password-reset/request',
  'POST /auth/refresh',
  // Encerra somente a sessao support curta. A autenticacao propria e o access
  // token assinado dessa mesma sessao; refresh e authVersion ficam intactos.
  'POST /auth/support/stop',
  'POST /integrations/v1/providers/:provider/connections/:publicId/events',
  'POST /payments/webhooks/pagseguro',
  // Webhook do Mercado Pago. Autentica a origem por HMAC-SHA256 sobre o
  // manifesto `id;request-id;ts` do provedor, fail-closed e SEM valvula de
  // escape — a que existe no do PagBank nasceu de uma necessidade real (o
  // sandbox dele nao assina) que aqui nao existe. O corpo nao tem autoridade:
  // ele so aponta QUAL cobranca olhar, e quem decide "pago" e a re-consulta
  // autenticada feita com a credencial DA FILIAL dona daquela cobranca.
  'POST /billing/webhooks/mercadopago',
  'POST /payments/webhooks/mercadopago',
  // Webhook do iFood. Porta SEPARADA da de cima porque o segredo é do outro
  // lado: lá a assinatura é a nossa (emitida por `rotateSecret`), aqui é a do
  // parceiro sobre o corpo cru. O que NÃO se separa é o que acontece depois —
  // o evento entra no mesmo `receiveWebhook`, com o mesmo recibo e a mesma
  // idempotência por `providerEventId`. A forma SEM publicId é a URL única
  // por app (a que o Portal do parceiro aceita): a conexão dona é resolvida
  // pelo merchantId do corpo e a assinatura conferida contra o clientSecret
  // dela; allowlist de IPs de origem antes do HMAC nas duas.
  'POST /webhooks/providers/ifood',
  'POST /webhooks/providers/ifood/:publicId',
  // Storefront público. Não são rotas sem guarda: o `PublicStoreGuard` toma o
  // lugar do JWT, resolvendo o slug, vinculando o tenant ao contexto e exigindo
  // isolamento estrito. O POST grava intenção numa única tabela; quem
  // materializa o pedido é o aceite autenticado do operador.
  'GET /public/v1/s/:storeSlug',
  'GET /public/v1/s/:storeSlug/menu',
  'GET /public/v1/s/:storeSlug/status',
  'GET /public/v1/s/:storeSlug/t/:trackingToken',
  'POST /public/v1/s/:storeSlug/orders',
  // Cancelamento pelo próprio cliente (§C3a) — a sétima rota anônima, e a
  // ÚNICA escrita pública que muda um registro já existente em vez de criar
  // um novo. O que a autoriza é a posse do token opaco de acompanhamento: a
  // busca é pelo SHA-256 dele com `tenantId+branchId` no `where`, e token de
  // outra loja recebe o mesmo 404 de token inexistente.
  //
  // O ALCANCE É O QUE A TORNA ACEITÁVEL: ela só age enquanto o ticket está em
  // `PENDING_REVIEW`, que é o estado em que NADA foi materializado — sem
  // `Order`, sem comanda, sem conta, sem baixa de estoque. Depois do aceite
  // ela responde 409 mandando ligar para a loja, porque a partir dali cancelar
  // é decisão de um humano do outro lado. A transição é por CAS no status, e o
  // segundo clique devolve o mesmo corpo em vez de transicionar de novo.
  'POST /public/v1/s/:storeSlug/t/:trackingToken/cancel',
  // Cotação de entrega: não grava nada e não cria pedido. Devolve taxa,
  // distância e coordenada dentro de um token assinado por HMAC, vinculado à
  // loja e válido por 30 minutos — é ele, e não o corpo da requisição, que
  // informa o preço da entrega ao POST de pedido.
  'POST /public/v1/s/:storeSlug/quote',
  // Funil público de signup self-service (ONB-SELF-001). DEFAULT-OFF em três
  // camadas: `SELF_SIGNUP_ENABLED` nasce false, o `SelfSignupGuard` responde
  // 404 indistinguível de rota inexistente enquanto a flag não for true, e o
  // superRefine do env.schema recusa ligá-la em produção (o boot nem acontece).
  // A escrita é idempotente por `clientRequestId` (uso único no banco), tem
  // isca contra robô e teto por IP, e o handoff é o provisionamento assistido —
  // a conta só vira utilizável quando o titular consome o token de convite.
  'POST /public/v1/signup',
] as const;

describe('contrato de autenticação das rotas', () => {
  const routes = collectRoutes();
  const publicRoutes = routes.filter(
    (route) => route.reason !== null,
  ) as PublicRoute[];

  it('registra o JwtAuthGuard como guard global', () => {
    // Sem esta linha no `AppModule`, tudo o mais neste arquivo continua verde
    // e a API inteira fica aberta: as rotas seguem "não marcadas como
    // públicas", mas não haveria nada exigindo credencial delas. É a única
    // asserção aqui que olha a ligação em vez do metadado.
    const providers: unknown = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AppModule,
    );

    const providerList: unknown[] = Array.isArray(providers)
      ? (providers as unknown[])
      : [];
    const globalGuards = providerList
      .filter(
        (provider): provider is Record<string, unknown> =>
          !!provider &&
          typeof provider === 'object' &&
          'provide' in provider &&
          provider.provide === APP_GUARD,
      )
      .map((provider) => (provider.useClass as { name?: string })?.name);

    expect(globalGuards).toContain(JwtAuthGuard.name);
  });

  it('registra o JwtModule uma única vez, com algoritmo, emissor e audiência pinados', () => {
    // O guard global acima só vale o que vale o JwtService que ele injeta.
    //
    // Um segundo `JwtModule.register({})` em qualquer módulo cria outro
    // JwtService — sem `algorithms`, sem `issuer`, sem `audience` — e, por ser
    // import do próprio módulo, ele VENCE o global do `AuthModule` para tudo
    // que é instanciado ali, inclusive o `JwtAuthGuard` daquelas rotas.
    // `app.get(JwtService)` passa a devolver o instrumento sem trava.
    //
    // Isso não é hipotético: `users`, `branches` e `tenants` carregavam esse
    // registro morto (nenhum provider deles injeta JwtService), e por causa
    // dele as duas suítes e2e de banco assinavam tokens sem `aud` — tokens que
    // a própria API recusava com 401. O CI ficou vermelho meses por isto.
    const registrations = collectJwtModuleOptions();

    expect(registrations).toHaveLength(1);
    expect(registrations[0]).toMatchObject({
      signOptions: {
        algorithm: JWT_ALGORITHM,
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
      verifyOptions: {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
    });
  });

  it('encontra o grafo de rotas do AppModule', () => {
    // Sanidade: se a travessia quebrar (mudança no Nest, módulo dinâmico novo),
    // o teste passaria vazio e daria falsa segurança. Este número é um piso,
    // não um alvo — a API tinha ~356 rotas quando o contrato foi escrito.
    expect(routes.length).toBeGreaterThan(300);
  });

  it('só expõe publicamente as rotas revisadas', () => {
    const found = publicRoutes.map((route) => route.route).sort();

    // Comparação de conjuntos inteiros, não `toContain`: pega tanto a rota
    // aberta sem revisão quanto a exceção que deixou de ser necessária e
    // ficou para trás.
    expect(found).toEqual([...EXPECTED_PUBLIC_ROUTES].sort());
  });

  it('exige justificativa descritiva em cada exceção', () => {
    for (const route of publicRoutes) {
      expect(route.reason.length).toBeGreaterThanOrEqual(40);
    }
  });

  it('nenhuma rota de escrita pública fica sem defesa declarada no motivo', () => {
    // Toda rota pública que MUDA estado precisa dizer, por escrito, o que a
    // autentica no lugar do JWT. Ler o motivo tem que bastar para o revisor
    // decidir — sem abrir o controller.
    const evidence =
      /assinatura|token|chave|challengeToken|refresh|isca|teto de|uso unico|re-consulta/i;

    const writes = publicRoutes.filter((route) =>
      route.route.startsWith('POST '),
    );
    expect(writes.length).toBeGreaterThan(0);

    for (const route of writes) {
      expect(evidence.test(route.reason)).toBe(true);
    }
  });
});

function collectRoutes() {
  const collected: Array<{
    route: string;
    controller: string;
    handler: string;
    reason: string | null;
  }> = [];

  for (const controller of collectControllers(AppModule)) {
    const controllerPath = normalize(
      Reflect.getMetadata(PATH_METADATA, controller) as unknown,
    );
    const classReason = readReason(controller);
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

      const handlerPath = normalize(
        Reflect.getMetadata(PATH_METADATA, handler),
      );
      const verb = RequestMethod[methodMetadata] ?? methodMetadata.toString();
      const path = joinPath(controllerPath, handlerPath);

      collected.push({
        route: `${verb} ${path}`,
        controller: controller.name,
        handler: name,
        // `@PublicRoute` no método vence o da classe, igual ao
        // `getAllAndOverride` que o guard usa em runtime.
        reason: readReason(handler) ?? classReason,
      });
    }
  }

  return collected;
}

/**
 * Todas as opções passadas a `JwtModule.register*` alcançáveis pelo grafo de
 * `imports` do `AppModule` — uma entrada por REGISTRO, não por módulo, que é
 * exatamente o que precisa ser contado aqui.
 */
function collectJwtModuleOptions() {
  const options: unknown[] = [];
  const visited = new Set<unknown>();
  const queue: unknown[] = [AppModule];

  while (queue.length > 0) {
    const entry = queue.shift();
    const moduleClass = unwrapModule(entry);
    if (!moduleClass) continue;

    // A leitura do registro vem ANTES do corte por `visited`: todas as
    // instâncias dinâmicas do JwtModule desembrulham para a MESMA classe, e
    // cortar antes esconderia justamente o registro duplicado que procuramos.
    if ((moduleClass as { name?: string }).name === 'JwtModule') {
      const providers = (entry as { providers?: unknown[] }).providers ?? [];
      for (const provider of providers) {
        if (
          provider &&
          typeof provider === 'object' &&
          (provider as { provide?: unknown }).provide ===
            JWT_MODULE_OPTIONS_TOKEN
        ) {
          options.push((provider as { useValue?: unknown }).useValue);
        }
      }
    }

    if (visited.has(moduleClass)) continue;
    visited.add(moduleClass);

    const imports: unknown = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      moduleClass,
    );
    if (Array.isArray(imports)) {
      queue.push(...(imports as unknown[]));
    }
  }

  return options;
}

/** Percorre `imports` recursivamente, tolerando módulos dinâmicos e ciclos. */
function collectControllers(root: unknown) {
  const controllers = new Set<new (...args: never[]) => unknown>();
  const visited = new Set<unknown>();
  const queue: unknown[] = [root];

  while (queue.length > 0) {
    const current = unwrapModule(queue.shift());
    if (!current || visited.has(current)) continue;
    visited.add(current);

    const own: unknown = Reflect.getMetadata(
      MODULE_METADATA.CONTROLLERS,
      current,
    );
    if (Array.isArray(own)) {
      for (const controller of own as unknown[]) {
        if (typeof controller === 'function') {
          controllers.add(controller as new (...args: never[]) => unknown);
        }
      }
    }

    const imports: unknown = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      current,
    );
    if (Array.isArray(imports)) {
      queue.push(...(imports as unknown[]));
    }
  }

  return controllers;
}

/**
 * `imports` aceita a classe do módulo, um módulo dinâmico (`{ module, ... }`)
 * e uma Promise de qualquer um dos dois. Só os dois primeiros carregam
 * controllers de forma inspecionável sem instanciar a aplicação.
 */
function unwrapModule(entry: unknown) {
  if (!entry) return null;
  if (typeof entry === 'function') return entry;
  if (typeof entry === 'object' && 'module' in entry) {
    return entry.module;
  }
  return null;
}

function readReason(target: unknown): string | null {
  const reason: unknown = Reflect.getMetadata(
    PUBLIC_ROUTE_KEY,
    target as object,
  );
  return typeof reason === 'string' && reason.length > 0 ? reason : null;
}

function normalize(value: unknown) {
  if (typeof value !== 'string') return '';
  const trimmed = value.replace(/^\/+|\/+$/g, '');
  return trimmed;
}

function joinPath(controllerPath: string, handlerPath: string) {
  const segments = [controllerPath, handlerPath].filter(
    (segment) => segment.length > 0,
  );
  return `/${segments.join('/')}`;
}
