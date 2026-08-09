import 'reflect-metadata';

/**
 * Leitura de METADADO de decorator pendurado num metodo de controller.
 *
 * POR QUE ESTE ARQUIVO EXISTE, E POR QUE ELE E O UNICO LUGAR COM UM
 * `eslint-disable` DESTA REGRA.
 *
 * Onze specs de contrato de rota faziam, cada uma por conta propria,
 * `Reflect.getMetadata(CHAVE, AlgumController.prototype.metodo)` — que e como
 * se pergunta ao Nest "esta rota exige qual permissao?", "responde qual codigo
 * HTTP?", "mora em qual caminho?". Esses testes sao a prova de que uma rota nao
 * ficou aberta por esquecimento, entao eles importam.
 *
 * `@typescript-eslint/unbound-method` marcava os onze. A regra existe para pegar
 * `this` perdido em callback — alguem que extrai um metodo e o CHAMA depois, sem
 * o receptor. Aqui o metodo nunca e chamado: ele e uma CHAVE de busca no
 * registro de metadados. E o conserto que a regra sugere quebraria os testes de
 * verdade: `.bind()` devolve uma funcao NOVA, e o decorator anexou o metadado a
 * original — `Reflect.getMetadata` passaria a devolver `undefined` e as onze
 * provas de permissao virariam verde vazio.
 *
 * Esse era o risco concreto de "consertar para o gate parar de reclamar": trocar
 * onze testes que provam autorizacao por onze testes que nao provam nada, sem
 * que o placar do lint acusasse. Entao a intencao passou a morar aqui, escrita,
 * com UM disable justificado — em vez de onze silencios espalhados.
 *
 * Efeito no orcamento: `unbound-method` cai de 11 (com typescript-eslint 8.66)
 * e de 5 (com 8.60) para ZERO, e o teto desce junto em `scripts/lint-budget.mjs`.
 * A catraca so aperta.
 */

/** Um metodo de controller visto como CHAVE de metadado, nunca como funcao. */
export type HandlerReference = object;

/**
 * O metodo do prototipo, tipado como referencia opaca.
 *
 * O `keyof T` do lado de fora e o que impede errar o nome do metodo em silencio:
 * renomear o handler no controller quebra a COMPILACAO do spec, em vez de fazer
 * `Reflect.getMetadata` devolver `undefined` e o teste passar sem provar nada.
 */
export function handlerOf<T extends object>(
  prototype: T,
  method: keyof T,
): HandlerReference {
  // SEM `eslint-disable` AQUI, e isso merece explicacao — a primeira versao
  // deste arquivo tinha um, e o proprio gate o recusou como diretiva NAO
  // USADA. O motivo: `unbound-method` dispara sobre o acesso a um metodo de uma
  // classe CONCRETA (`ChannelOrdersController.prototype.aceitar`), onde ela sabe
  // que ha um `this` a perder. Aqui o acesso e generico (`T[keyof T]`), e essa
  // forma nao carrega mais a identidade de "metodo de classe" — a regra nao tem
  // o que analisar.
  //
  // Ou seja: a regra deixou de acusar por um efeito do sistema de tipos, e nao
  // porque alguem provou que o padrao e seguro. Quem prova e o texto do
  // cabecalho: a referencia e CHAVE de metadado e nunca e invocada. Se um dia
  // alguem passar a CHAMAR o que sai daqui, a garantia se perde em silencio —
  // por isso o tipo de retorno e `object`, e nao uma assinatura de funcao.
  const handler = prototype[method];
  return handler as HandlerReference;
}

/** Metadado de decorator do metodo. `undefined` quando o decorator nao existe. */
export function handlerMetadata<T extends object>(
  metadataKey: unknown,
  prototype: T,
  method: keyof T,
): unknown {
  return Reflect.getMetadata(metadataKey, handlerOf(prototype, method));
}

/** Metadado de decorator da CLASSE (caminho base, tags de Swagger, etc.). */
export function controllerMetadata(
  metadataKey: unknown,
  controller: unknown,
): unknown {
  return Reflect.getMetadata(metadataKey, controller as object);
}

/**
 * O caso mais repetido: as permissoes exigidas por uma rota.
 *
 * Devolve `undefined` quando o handler nao declara `@RequirePermissions` — e
 * essa distincao e o ponto do teste, porque rota sem permissao declarada e
 * exatamente o defeito que estas specs procuram.
 */
export function requiredPermissions<T extends object>(
  metadataKey: unknown,
  prototype: T,
  method: keyof T,
): string[] | undefined {
  return handlerMetadata(metadataKey, prototype, method) as
    string[] | undefined;
}
