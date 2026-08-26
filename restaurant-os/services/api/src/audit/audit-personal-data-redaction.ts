import type { Prisma } from '@prisma/client';

/**
 * O QUE A TRILHA DE AUDITORIA GUARDA DE UMA PESSOA — e o que ela NAO pode.
 *
 * O DEFEITO, em uma frase: apagar um cliente nao apagava o cliente.
 *
 * `customers.service.ts` copiava a LINHA INTEIRA do `Customer` para
 * `AuditLog.before`/`after` a cada criacao e a cada edicao — nome, telefone,
 * e-mail, data de nascimento, preferencias. `AuditLog` e `ARCHIVE_ONLY` por
 * 1.825 dias e `purge()` recusa a classe inteira por politica. Ou seja: o
 * titular exercia o direito de eliminacao, a linha do `Customer` sumia, e o
 * nome e o telefone dele continuavam por cinco anos numa tabela que NENHUM
 * caminho deste sistema consegue apagar.
 *
 * Nao havia sintoma. A exclusao respondia 200, a tela mostrava o cliente
 * sumido, e o dado seguia la.
 *
 * A CORRECAO E NO MOMENTO DA ESCRITA, e nao na leitura ou na purga. Redigir na
 * leitura deixaria o dado no banco — e o pedido do titular e sobre o banco, nao
 * sobre a tela. Abrir a purga para `AUDIT` trocaria um problema de privacidade
 * por um de auditoria: a trilha existe justamente para nao poder ser apagada.
 * O unico ponto em que os dois direitos convivem e ANTES da gravacao: a
 * auditoria guarda QUE o telefone mudou, e nao QUAL era o telefone.
 *
 * O QUE SOBREVIVE, e por que basta. Uma trilha responde "quem mudou o que, e
 * quando". `phone: "<redigido>"` responde a pergunta inteira: houve mudanca no
 * telefone, feita por este usuario, nesta hora. O valor anterior nao e
 * auditoria — e uma copia do dado pessoal com outro nome.
 *
 * O QUE FICA DE FORA DA REDACAO, de proposito: identificadores tecnicos (`id`,
 * `tenantId`, `branchId`), estado (`status`), carimbos de tempo e quantidades.
 * Nenhum deles identifica uma pessoa, e todos sao exatamente o que alguem
 * conferindo a trilha precisa ler.
 */

/** O que substitui o valor. Texto fixo: nunca um hash, nunca um prefixo. */
export const AUDIT_REDACTED = '<redigido>';

/**
 * OS CAMPOS QUE IDENTIFICAM UMA PESSOA.
 *
 * Lista por NOME e nao por tabela, e a escolha e deliberada: a auditoria recebe
 * `Prisma.InputJsonValue` de dezenas de chamadores, e amarrar a redacao ao
 * modelo exigiria que cada um declarasse de onde o objeto veio — algo que o
 * proximo chamador esqueceria, em silencio, exatamente como aconteceu aqui.
 *
 * A comparacao e por nome exato em minusculas. Prefixo casaria `status` dentro
 * de `statusPhone`; substring casaria `name` dentro de `filename`, e um nome de
 * arquivo redigido esconderia justamente o que a trilha precisa mostrar.
 */
export const AUDIT_PERSONAL_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'fullname',
  'firstname',
  'lastname',
  'customername',
  'contactname',
  'ownername',
  'recipientname',
  'phone',
  'phonenumber',
  'mobile',
  'whatsapp',
  'customerphone',
  'contactphone',
  'email',
  'emailaddress',
  'customeremail',
  'birthdate',
  'birthday',
  'dateofbirth',
  'document',
  'documentnumber',
  'cpf',
  'cnpj',
  'rg',
  'taxid',
  'address',
  'street',
  'complement',
  'neighborhood',
  'zipcode',
  'postalcode',
  'latitude',
  'longitude',
  /*
   * `preferences` e um `Json` livre do `Customer`: o que ha dentro dele e o que
   * o restaurante decidiu anotar sobre a pessoa. Redigir o galho inteiro e a
   * unica leitura honesta — descer nele campo a campo assumiria conhecer um
   * formato que, por construcao, nao tem formato.
   */
  'preferences',
  'notes',
  'note',
  /*
   * IP e dado pessoal (LGPD), e o repositorio ja concorda em outro lugar:
   * `PublicOrderTicket.sourceIpHash` guarda hash com sal, com um comentario
   * dizendo exatamente isso. A trilha nao pode ser a porta dos fundos.
   */
  'ip',
  'ipaddress',
  'clientip',
  'requestip',
  'requestedip',
  'sourceip',
]);

/** Ate onde a redacao desce. Alem disso o galho vira `<redigido>` inteiro. */
const MAX_DEPTH = 8;

/**
 * Teto de itens percorridos numa lista.
 *
 * Uma lista mais longa que isto nao vem de um formulario: vem de um `findMany`
 * inteiro que alguem despejou na auditoria. Redigir os primeiros e deixar o
 * resto passar seria pior que recusar — daria a aparencia de tratamento. O
 * excedente vira `<redigido>` de uma vez.
 */
const MAX_ARRAY = 500;

function isPersonal(key: string): boolean {
  return AUDIT_PERSONAL_FIELDS.has(key.toLowerCase());
}

/**
 * Redige em profundidade, preservando a FORMA.
 *
 * A forma preservada e o que mantem a trilha util: quem le enxerga que existia
 * um telefone e que ele mudou, sem enxergar o numero. Substituir o objeto
 * inteiro por uma string apagaria tambem os campos tecnicos que ninguem pediu
 * para esconder.
 */
export function redactPersonalData(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth >= MAX_DEPTH) return AUDIT_REDACTED;

  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY) return AUDIT_REDACTED;
    return value.map((item) => redactPersonalData(item, depth + 1));
  }

  if (typeof value === 'object') {
    /*
     * `Date` e os demais objetos exoticos chegam aqui ja serializados pelos
     * chamadores (`JSON.parse(JSON.stringify(...))`), entao este ramo ve
     * apenas objetos simples. Um `Date` cru viraria `{}` no `Object.entries`,
     * que e perda de informacao — mas nao vazamento, e o caminho de entrada
     * do Prisma nao o produz.
     */
    const saida: Record<string, unknown> = {};
    for (const [chave, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      /*
       * CAMPO PESSOAL VIRA MARCA MESMO QUANDO E NULO.
       *
       * `phone: null` diria "esta pessoa nao tem telefone", que e informacao
       * sobre ela. E, mais importante, um `null` que passa e um campo que a
       * proxima leitura vai considerar "ja tratado".
       */
      saida[chave] = isPersonal(chave)
        ? AUDIT_REDACTED
        : redactPersonalData(item, depth + 1);
    }
    return saida;
  }

  return value;
}

/**
 * O que a auditoria grava, depois da redacao.
 *
 * Separado de `redactPersonalData` para dar um nome ao contrato: quem chama
 * isto esta gravando trilha, e quem chama a funcao generica pode estar fazendo
 * outra coisa.
 */
export function redactAuditPayload(
  value: Prisma.InputJsonValue | undefined,
): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  return redactPersonalData(value) as Prisma.InputJsonValue;
}
