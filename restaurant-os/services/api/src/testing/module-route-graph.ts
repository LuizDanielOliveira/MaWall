import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import {
  PLATFORM_PERSONAL_DATA_READ_KEY,
  type PlatformPersonalDataReadDeclaration,
} from '../audit/platform-personal-data-read.decorator';
import { PUBLIC_ROUTE_KEY } from '../auth/decorators/public-route.decorator';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';

/**
 * TRAVESSIA DO GRAFO DE ROTAS DO `AppModule`, em UM lugar so.
 *
 * A tecnica nasceu dentro de `route-authentication-contract.spec.ts` (o
 * contrato de rota publica) e estava correta la: nao varrer o sistema de
 * arquivos atras de `*.controller.ts` — isso erra por OMISSAO (controller que
 * nao esta registrado em modulo nenhum) e por EXCESSO (controller de exemplo,
 * codigo morto). O que vale e o grafo de `imports` do `AppModule`, que e a
 * mesma fonte que o Nest usa para registrar as rotas de verdade.
 *
 * O motivo de ela sair de la e simples: o segundo contrato de rota (o
 * inventario de autoridade papel x rota) precisava exatamente da mesma
 * travessia. Copiar significaria duas travessias capazes de DIVERGIR — e uma
 * divergencia aqui nao aparece como teste vermelho, aparece como um controller
 * que um dos contratos deixa de enxergar e passa a aprovar por omissao. Uma
 * unica implementacao, importada pelos dois, e a diferenca entre "os dois
 * contratos cobrem o mesmo conjunto" e "espero que cubram".
 *
 * Este arquivo mora em `src/testing/` pelo mesmo motivo que
 * `controller-metadata.ts`: e infraestrutura de TESTE, so e importada por
 * `*.spec.ts`, e `tsconfig.build.json` exclui `src/testing/**` do artefato de
 * producao.
 */

export type ControllerRouteMetadata = {
  /** Chave canonica: `VERB /caminho` — o mesmo formato que o Nest imprime. */
  route: string;
  verb: string;
  path: string;
  controller: string;
  handler: string;
  /**
   * Motivo do `@PublicRoute`, com o metodo vencendo a classe — a mesma
   * precedencia do `getAllAndOverride` que o `JwtAuthGuard` usa em runtime.
   */
  publicReason: string | null;
  /**
   * `@RequirePermissions` efetivo. `null` quando NENHUMA permissao e exigida —
   * que e diferente de `[]` e precisa aparecer como decisao, nao como vazio.
   */
  permissions: readonly string[] | null;
  /** Nomes dos guards declarados: primeiro os da classe, depois os do metodo. */
  guards: readonly string[];
  /**
   * `@PlatformPersonalDataRead` efetivo, ou `null` quando a rota nao declara
   * que devolve dado pessoal de um cliente. A mesma precedencia
   * metodo-sobre-classe que o interceptor usa em runtime.
   */
  personalDataRead: PlatformPersonalDataReadDeclaration | null;
};

/**
 * `imports` aceita a classe do modulo, um modulo dinamico (`{ module, ... }`) e
 * uma Promise de qualquer um dos dois. So os dois primeiros carregam
 * controllers de forma inspecionavel sem instanciar a aplicacao.
 */
export function unwrapModule(entry: unknown): unknown {
  if (!entry) return null;
  if (typeof entry === 'function') return entry;
  if (typeof entry === 'object' && 'module' in entry) {
    return entry.module;
  }
  return null;
}

/** Percorre `imports` recursivamente, tolerando modulos dinamicos e ciclos. */
export function collectModuleControllers(
  root: unknown,
): Set<new (...args: never[]) => unknown> {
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

/** Toda rota HTTP alcancavel pelo grafo de `imports` do modulo raiz. */
export function collectModuleRoutes(root: unknown): ControllerRouteMetadata[] {
  const collected: ControllerRouteMetadata[] = [];

  for (const controller of collectModuleControllers(root)) {
    const controllerPath = normalizeSegment(
      Reflect.getMetadata(PATH_METADATA, controller) as unknown,
    );
    const classReason = readPublicReason(controller);
    const classPermissions = readPermissions(controller);
    const classGuards = readGuardNames(controller);
    const classPersonalDataRead = readPersonalDataRead(controller);
    const prototype = controller.prototype as Record<string, unknown>;

    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (name === 'constructor') continue;

      // O metodo aqui e CHAVE de metadado, nunca uma funcao a ser chamada —
      // mesma disciplina de `controller-metadata.ts`.
      const handler = prototype[name];
      if (typeof handler !== 'function') continue;

      const methodMetadata: unknown = Reflect.getMetadata(
        METHOD_METADATA,
        handler,
      );
      if (typeof methodMetadata !== 'number') continue;

      const handlerPath = normalizeSegment(
        Reflect.getMetadata(PATH_METADATA, handler),
      );
      const verb = RequestMethod[methodMetadata] ?? String(methodMetadata);
      const path = joinPath(controllerPath, handlerPath);
      const handlerPermissions = readPermissions(handler);

      collected.push({
        route: `${verb} ${path}`,
        verb,
        path,
        controller: (controller as { name: string }).name,
        handler: name,
        publicReason: readPublicReason(handler) ?? classReason,
        // `getAllAndOverride`: o decorador do METODO substitui o da classe
        // inteira — nao se somam. Herdar a lista da classe quando o metodo
        // nao declara nada e o que o `PermissionGuard` faz em runtime.
        permissions: handlerPermissions ?? classPermissions,
        guards: [...classGuards, ...readGuardNames(handler)],
        personalDataRead:
          readPersonalDataRead(handler) ?? classPersonalDataRead,
      });
    }
  }

  return collected;
}

function readPermissions(target: unknown): readonly string[] | null {
  const value: unknown = Reflect.getMetadata(
    REQUIRED_PERMISSIONS_KEY,
    target as object,
  );
  return Array.isArray(value) && value.length > 0 ? (value as string[]) : null;
}

function readPersonalDataRead(
  target: unknown,
): PlatformPersonalDataReadDeclaration | null {
  const value: unknown = Reflect.getMetadata(
    PLATFORM_PERSONAL_DATA_READ_KEY,
    target as object,
  );
  return value && typeof value === 'object'
    ? (value as PlatformPersonalDataReadDeclaration)
    : null;
}

function readPublicReason(target: unknown): string | null {
  const reason: unknown = Reflect.getMetadata(
    PUBLIC_ROUTE_KEY,
    target as object,
  );
  return typeof reason === 'string' && reason.length > 0 ? reason : null;
}

/**
 * `@UseGuards` aceita a CLASSE do guard e tambem uma INSTANCIA. O nome sai do
 * construtor no segundo caso para que os dois apareçam igual no inventario.
 */
function readGuardNames(target: unknown): string[] {
  const value: unknown = Reflect.getMetadata(GUARDS_METADATA, target as object);
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).map((guard) =>
    typeof guard === 'function'
      ? (guard as { name: string }).name
      : ((guard as { constructor?: { name?: string } })?.constructor?.name ??
        'UnknownGuard'),
  );
}

function normalizeSegment(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/^\/+|\/+$/g, '');
}

function joinPath(controllerPath: string, handlerPath: string): string {
  const segments = [controllerPath, handlerPath].filter(
    (segment) => segment.length > 0,
  );
  return `/${segments.join('/')}`;
}
