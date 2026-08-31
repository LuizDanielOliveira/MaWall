import type { ExecutionContext } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';

/**
 * `VERB /caminho/:parametro` — o MOLDE da rota, nunca a URL concreta.
 *
 * POR QUE NAO `request.originalUrl`. A frase produzida aqui vira rotulo de
 * series em duas trilhas de cardinalidade limitada: a auditoria de escopo de
 * sistema (`tenant-context.service.ts`, teto de 128 series, que ESTOURA com
 * excecao) e o registro de leitura de dado pessoal. Uma URL concreta carrega o
 * id do cliente, entao cada cliente novo criaria uma serie nova — o teto seria
 * atingido por uso normal e as rotas de `/platform` passariam a responder erro.
 * O molde e limitado pelo numero de rotas do codigo, que so muda com um commit.
 *
 * POR QUE NAO `request.route.path`. Ele existe, mas e detalhe interno do
 * Express: depende de onde o router foi montado e some fora de HTTP. O
 * metadado do Nest e a mesma fonte que registrou a rota.
 *
 * O VERBO SAI DA REQUISICAO, nao do metadado, porque `@All()` responderia
 * `ALL` para sete metodos diferentes — e `DELETE` e `GET` na mesma rota sao
 * duas frases diferentes para quem le a trilha.
 *
 * ESTA FUNCAO E O ESPELHO DE PRODUCAO de `collectModuleRoutes`
 * (`src/testing/module-route-graph.ts`), que faz o mesmo calculo para as specs
 * de contrato de rota. Duas implementacoes que podem divergir seriam um defeito
 * silencioso, entao a igualdade das duas e AFIRMADA em
 * `route-template.spec.ts`, rota a rota, sobre o grafo inteiro do `AppModule`.
 * A copia existe porque `src/testing/**` esta fora do artefato de producao
 * (`tsconfig.build.json`) e nao pode ser importada por codigo que roda.
 */
export function httpRouteTemplate(context: ExecutionContext): string {
  const controllerPath = normalizeSegment(
    Reflect.getMetadata(PATH_METADATA, context.getClass()) as unknown,
  );
  const handlerPath = normalizeSegment(
    Reflect.getMetadata(PATH_METADATA, context.getHandler()) as unknown,
  );
  const segments = [controllerPath, handlerPath].filter(
    (segment) => segment.length > 0,
  );
  const request = context.switchToHttp().getRequest<{ method?: string }>();
  const verb = (request?.method ?? 'ALL').toUpperCase();
  return `${verb} /${segments.join('/')}`;
}

function normalizeSegment(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/^\/+|\/+$/g, '');
}
