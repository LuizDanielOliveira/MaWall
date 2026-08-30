/**
 * CICLO DE VIDA DA AUTORIDADE MAIS ALTA DA PLATAFORMA.
 *
 * `SUPER_ADMIN_EMAILS` comanda todas as rotas atras do `SuperAdminGuard` — 38
 * delas no inventario de 30/08/2026 (`route-authority-inventory.spec.ts`, que e
 * quem conta de verdade; o numero aqui e so ordem de grandeza). Entre elas:
 * criar cliente, definir a senha de qualquer usuario de qualquer cliente, e a
 * escada de encerramento de conta. Ate 30/08/2026 essa variavel era uma lista de
 * e-mails sem prazo, sem registro e sem distincao entre "pode agir" e "e conta
 * de plataforma".
 *
 * A REGRA QUE DOMINA ESTE ARQUIVO: NUNCA TRANCAR O DONO PARA FORA. Ele e o
 * unico super-admin real e opera sozinho. Por isso a variavel de ambiente
 * continua sendo o caminho de ultima instancia — sincrona, sem banco, sem rede,
 * sem cache. Tudo que este arquivo acrescenta e ADITIVO: entrada sem data
 * continua valendo para sempre, exatamente como antes, e nenhuma leitura aqui
 * pode falhar por causa de infraestrutura. Com o banco fora do ar, o dono
 * continua entrando — porque nada nesta decisao consulta o banco.
 *
 * AS DUAS PERGUNTAS QUE ERAM UMA SO, e por que separa-las importa.
 *
 * O predicado antigo respondia as duas ao mesmo tempo, com a mesma resposta:
 *
 *   1. "PODE EXERCER autoridade de plataforma agora?" — o guard, a claim
 *      `isSuperAdmin` do token, o gateway de realtime, o RBAC.
 *   2. "E uma conta de plataforma que precisa ser PROTEGIDA de tomada?" — a
 *      recusa de impersonar (`AuthService.impersonate`) e a recusa de definir
 *      senha (`IdentityActionService.setPlatformPassword`).
 *
 * Enquanto nao existia prazo, as duas coincidiam e ninguem percebia a diferenca.
 * No instante em que uma concessao passa a VENCER, elas divergem — e da forma
 * perigosa: se o vencimento estreitasse tambem a pergunta 2, a conta de um
 * super-admin recem-vencido viraria alvo legitimo de impersonacao e de troca de
 * senha por qualquer outro super-admin. O prazo, que existe para REDUZIR poder,
 * teria ABERTO um caminho de escalonamento que nao existia antes.
 *
 * Por isso:
 *   - `isSuperAdminEmail`     responde 1 (vencimento CONTA).
 *   - `isPlatformAccountEmail` responde 2 (vencimento e IGNORADO — quem um dia
 *     esteve na lista continua protegido de tomada para sempre).
 *
 * O QUE ESTA VARIAVEL NAO E. Ela nao e fronteira de seguranca contra quem pode
 * edita-la: quem tem acesso ao painel de variaveis se acrescenta a lista em dez
 * segundos. O que este arquivo entrega e HIGIENE e PRESTACAO DE CONTAS —
 * concessao que vence sozinha, e material para responder "quem tinha esse poder
 * em marco?". Confundir as duas coisas levaria a mecanismos caros que nao
 * defendem de nada.
 */

/**
 * Separador entre o e-mail e o prazo. `|` porque endereco de e-mail nao pode
 * conte-lo (RFC 5322 so o admitiria dentro de aspas, que nenhum provedor
 * aceita), entao a divisao nunca e ambigua e listas antigas — que nunca tem `|`
 * — continuam sendo lidas exatamente como sempre foram.
 */
const EXPIRY_SEPARATOR = '|';

/** Uma linha da lista, ja interpretada. */
export type SuperAdminGrant = {
  /** Endereco normalizado (minusculas, sem espacos em volta). */
  email: string;
  /**
   * Instante em que a concessao deixa de valer, ou `null` para PERPETUA.
   *
   * `null` e o caso do dono, e e o default de qualquer entrada sem data — a
   * compatibilidade com a lista de hoje e literal: sem `|`, sem prazo.
   */
  expiresAt: Date | null;
  /**
   * Verdadeiro quando havia um prazo escrito e ele nao pode ser interpretado.
   *
   * A entrada e tratada como PERPETUA nesse caso — ver `readInstant` para o
   * porque desta escolha, que e a decisao de seguranca mais consequente do
   * arquivo.
   */
  malformedExpiry: boolean;
};

/**
 * Le a lista bruta e devolve uma concessao por linha nao vazia.
 *
 * Duplicatas do mesmo endereco sao FUNDIDAS na mais permissiva (perpetua vence
 * qualquer data; entre duas datas, a mais distante). Listar o mesmo e-mail duas
 * vezes e escorregao de operador, nao ataque — quem pode editar a variavel nao
 * precisa de truque para se conceder poder. Resolver o empate pelo lado que nao
 * tranca ninguem para fora e a leitura coerente com o resto do arquivo.
 */
export function parseSuperAdminGrants(raw?: string): SuperAdminGrant[] {
  const merged = new Map<string, SuperAdminGrant>();

  for (const entry of (raw ?? '').split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const separatorAt = trimmed.indexOf(EXPIRY_SEPARATOR);
    const email = (separatorAt < 0 ? trimmed : trimmed.slice(0, separatorAt))
      .trim()
      .toLowerCase();
    if (!email) continue;

    const rawExpiry =
      separatorAt < 0 ? '' : trimmed.slice(separatorAt + 1).trim();

    let expiresAt: Date | null = null;
    let malformedExpiry = false;
    if (rawExpiry) {
      const parsed = readInstant(rawExpiry);
      if (parsed) {
        expiresAt = parsed;
      } else {
        // Falha ABERTA e ANOTADA. Ver `readInstant` para o argumento inteiro.
        malformedExpiry = true;
      }
    }

    const current: SuperAdminGrant = { email, expiresAt, malformedExpiry };
    const previous = merged.get(email);
    merged.set(email, previous ? mostPermissive(previous, current) : current);
  }

  return [...merged.values()];
}

/**
 * Instante a partir do texto do prazo, ou `null` se ilegivel.
 *
 * ACEITA: `2026-12-31` (o DIA INTEIRO, ate 23:59:59.999 UTC) e qualquer
 * instante ISO-8601 completo (`2026-12-31T18:00:00Z`). A data pura ganha o dia
 * inteiro de proposito: quem escreve "vale ate 31" espera trabalhar no dia 31,
 * e uma concessao que morre a meia-noite do dia que o operador considera valido
 * e uma armadilha disfarcada de precisao. Por isso `Date.parse` sozinho nao
 * serve — ele leria `2026-12-31` como meia-noite UTC, o corte antecipado.
 *
 * FUSO: UTC, sempre e explicitamente. Prazo de autoridade lido no fuso local do
 * servidor muda de significado quando o container muda de regiao.
 *
 * O RETORNO `null` FALHA ABERTO EM QUEM CHAMA — e esta e a decisao mais
 * consequente do arquivo, entao ela fica defendida por escrito.
 *
 * As duas saidas possiveis para um `2026-13-45` digitado errado:
 *
 *   - FALHAR FECHADO (negar a entrada). Se a linha errada for a do DONO, ele
 *     descobre que perdeu a plataforma no exato momento em que precisa dela, e
 *     a unica saida e editar a variavel e esperar o servico reiniciar. As tres
 *     da manha, no meio de um incidente, isso e uma parede intransponivel
 *     criada por um erro de digitacao.
 *   - FALHAR ABERTO (tratar como perpetua). Um prazo que o operador queria
 *     aplicar deixa de ser aplicado.
 *
 * O segundo erro e recuperavel e o primeiro nao e, entao falhamos abertos. Mas
 * falhar aberto EM SILENCIO seria trocar uma parede por uma mentira: a linha
 * pareceria limitada sem estar. Por isso o defeito nao e engolido — vira
 * `malformedExpiry`, que `superAdminRosterCensus` conta e que o
 * `PlatformAuthorityRosterService` grita no boot. Falha aberto, nunca calado.
 */
function readInstant(text: string): Date | null {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const endOfDay = new Date(
      Date.UTC(Number(year), Number(month) - 1, Number(day), 23, 59, 59, 999),
    );
    // `Date.UTC` NORMALIZA em vez de recusar: `2026-13-45` viraria uma data
    // valida em 2027. Conferir os componentes de volta e o que transforma isso
    // numa recusa em vez de numa concessao silenciosamente estendida.
    if (
      endOfDay.getUTCFullYear() !== Number(year) ||
      endOfDay.getUTCMonth() !== Number(month) - 1 ||
      endOfDay.getUTCDate() !== Number(day)
    ) {
      return null;
    }
    return endOfDay;
  }

  const instant = new Date(text);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

/** Funde duas leituras do mesmo endereco pela mais permissiva. */
function mostPermissive(
  a: SuperAdminGrant,
  b: SuperAdminGrant,
): SuperAdminGrant {
  const malformedExpiry = a.malformedExpiry || b.malformedExpiry;
  if (a.expiresAt === null || b.expiresAt === null) {
    return { email: a.email, expiresAt: null, malformedExpiry };
  }
  return {
    email: a.email,
    expiresAt: a.expiresAt >= b.expiresAt ? a.expiresAt : b.expiresAt,
    malformedExpiry,
  };
}

/**
 * Allowlist de super-admins da plataforma (via env SUPER_ADMIN_EMAILS).
 *
 * CONTRATO PRESERVADO: devolve os enderecos, sem prazo, na ordem da lista. Os
 * chamadores que so querem saber "quem esta escrito ali" continuam valendo
 * byte a byte, inclusive para entradas ja vencidas — filtrar aqui mudaria em
 * silencio o significado de quem apenas quer a lista.
 */
export function parseSuperAdminEmails(raw?: string): string[] {
  return parseSuperAdminGrants(raw).map((grant) => grant.email);
}

/**
 * PODE EXERCER autoridade de plataforma neste instante?
 *
 * Este e o predicado que o `SuperAdminGuard`, a claim `isSuperAdmin` do token,
 * o gateway de realtime e o RBAC consultam. Entrada sem prazo responde `true`
 * para sempre — o comportamento de hoje, intocado. Entrada com prazo vencido
 * responde `false`, e e SO ISSO que o vencimento faz: a conta continua
 * protegida de tomada por `isPlatformAccountEmail`.
 *
 * A assinatura de dois argumentos foi mantida porque ha chamadores fora deste
 * modulo (guard, realtime, RBAC) que nao mudam. `now` existe para o teste poder
 * atravessar o vencimento sem mexer no relogio do processo.
 */
export function isSuperAdminEmail(
  email: string | undefined | null,
  raw?: string,
  now: Date = new Date(),
): boolean {
  if (!email) return false;
  const wanted = email.toLowerCase();
  const grant = parseSuperAdminGrants(raw).find(
    (candidate) => candidate.email === wanted,
  );
  if (!grant) return false;
  return grant.expiresAt === null || grant.expiresAt.getTime() > now.getTime();
}

/**
 * E uma conta de PLATAFORMA, que nao pode ser tomada por outra conta?
 *
 * Deliberadamente CEGO ao prazo. Quem um dia esteve na lista continua protegido
 * de impersonacao e de troca de senha por terceiros mesmo depois de vencer —
 * ver o cabecalho do arquivo para o caminho de escalonamento que esta cegueira
 * fecha. Uma conta que perdeu a autoridade nao vira, por isso, um alvo.
 */
export function isPlatformAccountEmail(
  email: string | undefined | null,
  raw?: string,
): boolean {
  if (!email) return false;
  const wanted = email.toLowerCase();
  return parseSuperAdminGrants(raw).some(
    (candidate) => candidate.email === wanted,
  );
}

/** Retrato da lista em numeros — nunca em enderecos. */
export type SuperAdminRosterCensus = {
  /** Linhas validas na variavel. */
  total: number;
  /** Sem prazo: valem ate alguem edita-las. */
  perpetual: number;
  /** Com prazo ainda no futuro. */
  active: number;
  /** Com prazo ja passado: continuam escritas, nao valem mais. */
  expired: number;
  /** Vencem dentro da janela de aviso. */
  expiringSoon: number;
  /** Prazo escrito e ilegivel — valendo como perpetuo, e precisando de conserto. */
  malformed: number;
};

/**
 * Conta a lista sem nunca revelar quem esta nela.
 *
 * A prova de que a autoridade existe e um NUMERO, jamais um endereco: este
 * retrato vai para log, para alerta e para o boot do servico, e nenhum desses
 * lugares e destino aceitavel para o e-mail de quem comanda a plataforma.
 */
export function superAdminRosterCensus(
  raw?: string,
  now: Date = new Date(),
  soonWindowMs: number = 14 * 24 * 60 * 60 * 1000,
): SuperAdminRosterCensus {
  const grants = parseSuperAdminGrants(raw);
  const census: SuperAdminRosterCensus = {
    total: grants.length,
    perpetual: 0,
    active: 0,
    expired: 0,
    expiringSoon: 0,
    malformed: 0,
  };

  for (const grant of grants) {
    if (grant.malformedExpiry) census.malformed += 1;
    if (grant.expiresAt === null) {
      census.perpetual += 1;
      continue;
    }
    const remaining = grant.expiresAt.getTime() - now.getTime();
    if (remaining <= 0) {
      census.expired += 1;
      continue;
    }
    census.active += 1;
    if (remaining <= soonWindowMs) census.expiringSoon += 1;
  }

  return census;
}
