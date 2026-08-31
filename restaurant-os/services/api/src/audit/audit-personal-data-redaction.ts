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
 *
 * O SEGUNDO DEFEITO, achado depois, por prova de mutacao: a rede so casava nome
 * de campo EXATO. Bastava o nome ser composto para atravessar inteiro —
 * `ownerEmail` passou numa tentativa de gravacao e ninguem viu. A rede agora
 * tem duas camadas: a lista exata, que continua valendo, e um casamento por
 * RADICAL dentro dos segmentos do nome. As duas moram juntas mais abaixo, e as
 * excecoes do radical estao escritas uma a uma com o motivo medido.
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
 * Esta lista e a camada EXATA. Ela sozinha nao bastava: o schema escreve o
 * endereco do cliente em `addressStreet`, `addressNumber`, `addressDistrict`,
 * `addressCity`, `addressPostalCode` — e a lista tinha `address`, `street`,
 * `zipcode`. Nenhuma das colunas reais casava. A segunda camada
 * (`AUDIT_PERSONAL_ROOTS`, logo abaixo) existe por causa disso.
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
  /*
   * `couriername` entra por NOME e nao por radical: `ChannelOrderLink.courierName`
   * e o entregador que o parceiro devolve, uma pessoa. Ver, mais abaixo, por que
   * `name` nao pode ser radical — `nameSnapshot` e `groupNameSnapshot` chegam a
   * `AuditLog.after` e sao o que o cliente PEDIU, nao quem ele e.
   */
  'couriername',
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
  /*
   * Notas do titular que o schema guarda com nome composto. Entram por NOME
   * pelo mesmo motivo de `couriername`: `note` NAO pode ser radical (ver
   * `AUDIT_PERSONAL_ROOTS`), entao cada nota real e nomeada aqui.
   */
  'fulfillmentnote',
  'customernote',
  'deliveryproofnote',
  'paymentintentnote',
]);

/**
 * OS RADICAIS — a segunda camada, e a razao de ela existir.
 *
 * O QUE A MEDICAO MOSTROU. Varrendo as chamadas de auditoria do repositorio
 * (`AuditLogService.create`/`createWithin` e os `tx.auditLog.create` diretos),
 * chegam a `AuditLog` 285 nomes de campo escritos literalmente, mais as linhas
 * inteiras que os chamadores despejam por `toJson(...)`/`auditJson(...)`. A
 * comparacao por nome EXATO nao via nenhum nome composto: `ownerEmail` passava
 * inteiro, e as nove colunas `address*` do `PublicOrderTicket` tambem passariam
 * no dia em que alguem despejasse a linha.
 *
 * COMO O RADICAL CASA — por SEGMENTO, nunca por substring. `descrIPtion`,
 * `scrIPt` e `previousSubscrIPtionId` sao tres campos reais desta trilha, e os
 * tres contem `ip`. Substring redigiria a explicacao que a auditoria da de si
 * mesma. `description` quebra em ['description'], e `ip` nao e nenhum desses
 * pedacos — por isso ele sobrevive.
 *
 * O QUE FICOU DE FORA, e este e o lado caro da decisao: redigir demais estraga
 * a trilha em SILENCIO — ninguem reclama de um campo que virou `<redigido>` ate
 * o dia em que precisa dele para provar o que aconteceu.
 *
 * - `name`/`nome` NAO sao radicais. Medido: `orders.service.ts` grava
 *   `nameSnapshot` e `groupNameSnapshot` em `AuditLog.after` — sao "Sem cebola"
 *   e "Ponto da carne", o que o cliente pediu. Junto vem `productName`, e no
 *   resto da trilha `roleName`, `sourceJobName`, `tenantName`, `displayName`.
 *   Nenhum deles e uma pessoa; todos sao exatamente o que alguem abre a trilha
 *   para ver. Nome de pessoa continua entrando por lista exata, um a um.
 * - `note`/`nota` NAO sao radicais. Medido: `deletedNotes` em
 *   `data-subject.service.ts` e uma CONTAGEM — e ela mora no recibo da
 *   eliminacao do titular, o unico registro que prova que o direito foi
 *   cumprido. Redigi-lo trocaria uma prova por um `<redigido>`.
 */
const AUDIT_PERSONAL_ROOTS: ReadonlySet<string> = new Set([
  'email',
  'phone',
  'telefone',
  'celular',
  'whatsapp',
  'cpf',
  'cnpj',
  'rg',
  'document',
  'documento',
  'address',
  'endereco',
  'street',
  'rua',
  'neighborhood',
  'bairro',
  'postal',
  'cep',
  'latitude',
  'longitude',
  'ip',
  'birth',
  'nascimento',
  /*
   * Radicais de DOIS segmentos, casados na juncao de dois pedacos vizinhos.
   * `tax` sozinho casaria `taxRate` e `taxCents`, que sao dinheiro; `zip`
   * sozinho casaria `zipPath`, que e um arquivo.
   */
  'taxid',
  'zipcode',
]);

/**
 * QUANDO O RADICAL CASA E MESMO ASSIM NAO SE REDIGE.
 *
 * Sufixo que diz "isto ja e o pseudonimo". Medido: `emailRef`, `ipRef`,
 * `actorEmailRef`, `subjectEmailRef`, `targetEmailRef` e `requestedIpRef` saem
 * todos de `pseudonymousOperationalRef(valor, LOG_PSEUDONYM_KEY)`, e
 * `sourceIpHash` e hash com sal — o proprio schema diz isso. Sao a FORMA SEGURA
 * que alguem ja construiu de proposito, e sao o unico jeito de a trilha de
 * autenticacao responder "as mesmas falhas vieram da mesma conta". Redigi-los
 * seria perda pura, e perda invisivel: `<redigido>` continua sendo `string`, e
 * a assercao que existe hoje sobre esses campos (`typeof ... === 'string'`)
 * seguiria verde enquanto o valor deixava de servir para qualquer coisa.
 */
const SUFIXOS_JA_PSEUDONIMOS: ReadonlySet<string> = new Set([
  'ref',
  'hash',
  'fingerprint',
  'digest',
]);

/**
 * Sufixo que descreve o campo em vez de guardar o valor. Medido:
 * `documentType`, em `documents.service.ts`, e QUAL documento fiscal foi
 * emitido — nao o documento de ninguem. `count` entra pela mesma razao pela
 * qual `note` nao e radical: contagem nao identifica pessoa.
 *
 * `number` NAO esta aqui, de proposito: `documentNumber` e o CPF.
 */
const SUFIXOS_DESCRITORES: ReadonlySet<string> = new Set([
  'type',
  'kind',
  'count',
]);

/**
 * Segmento que, vindo ANTES do radical, transforma o campo em agrupamento.
 *
 * Medido: `deliveryOrdersByPhone`, `publicOrderTicketsByPhone`,
 * `remainingDeliveriesByPhone` e `remainingTicketsByPhone` sao numeros, e os
 * quatro estao no recibo de exportacao e de eliminacao do titular. `Coupon`
 * ainda tem `maxRedemptionsPerPhone`, que e um limite. "Por telefone" e o
 * criterio da conta, nunca o telefone.
 */
const PREFIXOS_DE_AGRUPAMENTO: ReadonlySet<string> = new Set(['by', 'per']);

/**
 * Nome que COMECA assim e uma pergunta, nao um valor.
 *
 * `hasEmail` diz que existe e-mail cadastrado; nao diz qual. O conjunto de
 * testes congelado deste arquivo ja afirmava isso antes da regra por radical
 * existir, e a afirmacao continua certa: um booleano nao carrega o dado. Vale
 * para `hasPhone`, `isEmailVerified` e o resto da familia.
 */
const PREFIXOS_DE_PREDICADO: ReadonlySet<string> = new Set(['has', 'is']);

/*
 * O CUSTO QUE ESTA REGRA ACEITA, dito em voz alta. `Branch.addressLabel` e
 * `Branch.publicStoreContactPhone` sao endereco e telefone DA LOJA, dado
 * comercial que a propria vitrine publica — e o radical os redige junto. Nenhum
 * dos dois chega a `AuditLog` hoje (a linha de `Branch` nao e despejada em
 * nenhuma chamada de auditoria deste repositorio), entao o preco hoje e zero; e
 * no dia em que chegar, o telefone que a loja publica costuma ser o celular do
 * dono. Trocar essa perda por uma excecao a `phone` custaria caro demais do
 * outro lado.
 */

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

/**
 * Quebra o nome do campo em segmentos: `addressPostalCode`,
 * `address_postal_code` e `ADDRESS-POSTAL-CODE` viram os mesmos tres pedacos.
 * `HTTPRequestIp` vira ['http','request','ip'] — a segunda troca e o que separa
 * a sigla da palavra que vem colada nela.
 */
function segmentar(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((parte) => parte.length > 0)
    .map((parte) => parte.toLowerCase());
}

/** O segmento e um radical pessoal — no singular ou no plural simples. */
function ehRadical(parte: string): boolean {
  return (
    AUDIT_PERSONAL_ROOTS.has(parte) ||
    (parte.endsWith('s') && AUDIT_PERSONAL_ROOTS.has(parte.slice(0, -1)))
  );
}

function calcularPessoal(key: string): boolean {
  if (AUDIT_PERSONAL_FIELDS.has(key.toLowerCase())) return true;

  const partes = segmentar(key);
  if (partes.length === 0) return false;

  const ultima = partes[partes.length - 1];
  if (SUFIXOS_JA_PSEUDONIMOS.has(ultima)) return false;
  if (SUFIXOS_DESCRITORES.has(ultima)) return false;
  if (partes.length > 1 && PREFIXOS_DE_PREDICADO.has(partes[0])) return false;

  for (let i = 0; i < partes.length; i += 1) {
    const casa =
      ehRadical(partes[i]) ||
      (i + 1 < partes.length &&
        AUDIT_PERSONAL_ROOTS.has(partes[i] + partes[i + 1]));
    if (!casa) continue;
    if (i > 0 && PREFIXOS_DE_AGRUPAMENTO.has(partes[i - 1])) continue;
    return true;
  }
  return false;
}

/**
 * A DECISAO E CARA UMA VEZ POR NOME, e barata em todas as outras.
 *
 * Isto e caminho quente: passa em toda escrita de auditoria, campo a campo, e
 * uma linha inteira de `Order` tem dezenas de campos. Mas os NOMES sao um
 * conjunto fechado e pequeno — o mesmo `tenantId` chega milhares de vezes por
 * dia. Guardar a resposta por nome deixa o custo em regime igual ao da consulta
 * a um `Set`, que era o custo antes desta mudanca.
 *
 * O teto existe para o caso patologico do objeto com chaves geradas (um mapa
 * indexado por id, por exemplo): passado ele, a decisao volta a ser calculada
 * toda vez, que e lento mas continua correto — e o processo nao cresce sem fim.
 */
const MAX_CACHE = 4096;
const cachePessoal = new Map<string, boolean>();

function isPersonal(key: string): boolean {
  const memorizado = cachePessoal.get(key);
  if (memorizado !== undefined) return memorizado;
  const decisao = calcularPessoal(key);
  if (cachePessoal.size < MAX_CACHE) cachePessoal.set(key, decisao);
  return decisao;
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
