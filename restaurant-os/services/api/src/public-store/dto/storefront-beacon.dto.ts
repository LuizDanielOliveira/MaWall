import { IsIn, IsInt, Matches, ValidateIf } from 'class-validator';

/**
 * O QUE A LOJA PUBLICA TEM PERMISSAO DE CONTAR SOBRE SI MESMA.
 *
 * Esta e a unica escrita anonima do sistema alem do ticket de pedido, e a
 * postura e a mesma: o corpo NAO E AUTORIDADE. Tudo o que chega aqui foi
 * escrito por um navegador que qualquer pessoa controla, entao cada campo e
 * preso a uma forma fechada — enum ou expressao regular — e nao existe um unico
 * campo de texto livre.
 *
 * POR QUE ISSO IMPORTA MAIS DO QUE O NORMAL. O gerador do lado do cliente
 * (`apps/menu/src/client-error-telemetry.ts`) ja reduz o erro a fingerprint e
 * classe antes de enviar; se o servidor confiasse nisso, bastaria alguem
 * chamar esta rota a mao com a mensagem inteira para escrever telefone de
 * cliente no nosso log. As duas pontas validam a MESMA forma de propósito:
 * uma protege o cliente honesto do nosso proprio bug, a outra protege o log de
 * quem esta mentindo.
 *
 * `whitelist` + `forbidNonWhitelisted` do `ValidationPipe` global fecham o
 * resto: campo que nao esta declarado aqui derruba a requisicao inteira em 400,
 * em vez de entrar em silencio.
 */

/** Os dois sinais que a loja emite. Um terceiro exige revisao desta lista. */
export const STOREFRONT_BEACON_KINDS = ['error', 'funnel'] as const;
export type StorefrontBeaconKind = (typeof STOREFRONT_BEACON_KINDS)[number];

/**
 * OS DEGRAUS DO MEIO, espelhando `FUNNEL_RUNGS` do cliente.
 *
 * As duas PONTAS nao estao aqui e nao podem estar: a visita e contada quando o
 * cabecalho da loja e servido, e o pedido e derivado da tabela de tickets. Um
 * `rung: 'done'` aceito nesta rota criaria uma segunda verdade sobre o numero
 * de pedidos, vinda de um corpo anonimo — a pior das duas verdades possiveis.
 */
export const STOREFRONT_FUNNEL_RUNGS = ['cart', 'checkout', 'address'] as const;
export type StorefrontFunnelRung = (typeof STOREFRONT_FUNNEL_RUNGS)[number];

/**
 * DE ONDE O CLIENTE VEIO, em seis palavras.
 *
 * Espelha `TRAFFIC_ORIGINS` do cliente. Nao e um DTO porque viaja como query da
 * leitura do cabecalho da loja (`GET /s/:slug`), que e a mesma requisicao em que
 * a visita e contada — ver o comentario da rota.
 */
export const STOREFRONT_TRAFFIC_ORIGINS = [
  'direct',
  'internal',
  'search',
  'social',
  'messaging',
  'other',
] as const;
export type StorefrontTrafficOrigin =
  (typeof STOREFRONT_TRAFFIC_ORIGINS)[number];

export function readTrafficOrigin(
  value: unknown,
): StorefrontTrafficOrigin | null {
  return typeof value === 'string' &&
    (STOREFRONT_TRAFFIC_ORIGINS as readonly string[]).includes(value)
    ? (value as StorefrontTrafficOrigin)
    : null;
}

/**
 * A MESMA forma que `safeIdentifier` produz no navegador.
 *
 * Nao e uma lista de valores porque `surface` cresce com a loja — cada borda de
 * erro nova traz a sua. E a FORMA que fecha a porta: sem espaco, sem acento,
 * sem pontuacao, no maximo 32 caracteres. Nenhuma mensagem de erro, nome de
 * pessoa, telefone ou URL atravessa este filtro inteira.
 *
 * 32 e nao os 64 que o navegador permite, de propósito: as superficies reais da
 * loja tem entre 4 e 18 caracteres (`menu`, `checkout`, `window`, `promise`,
 * `public-application`), e o bearer do acompanhamento tem 43 ou mais. Um teto
 * abaixo do tamanho do segredo torna a categoria incapaz de carrega-lo, mesmo
 * num corpo forjado a mao.
 */
const IDENTIFIER = /^[A-Za-z0-9:_-]{1,32}$/;

/**
 * A CLASSE de rota, e nao a rota — e por LISTA, nao por forma.
 *
 * A primeira versao disto era `^\/[A-Za-z0-9:_/-]{0,64}$`, e o spec ao lado
 * derrubou ela na hora: aquela expressao aceitava
 * `/pedir/restaurante-do-ze/p/bearer-secreto` — a rota REAL, com o slug da loja
 * e o token de acompanhamento dentro. O navegador honesto nunca manda isso
 * (`routeClassOf` colapsa os dois antes de sair), mas esta rota e anonima: o
 * corpo dela e escrito por quem quiser, e "o cliente ja limpou" nao e uma
 * defesa — e uma suposicao sobre o atacante.
 *
 * O que passa agora sao as tres formas que `routeClassOf` consegue produzir
 * dentro de `/pedir`, com os dois pontos LITERAIS, mais um segmento unico e
 * curto para o caso generico. Nada com dois niveis alem dos literais atravessa,
 * entao nao existe forma de um caminho real caber aqui.
 */
const ROUTE_CLASS =
  /^(?:\/|\/pedir\/:slug(?:\/p\/:token)?|\/[A-Za-z0-9_-]{1,32})$/;

/** Sha do release, ou `local` num build que nao veio da esteira. */
const RELEASE = /^(?:[0-9a-f]{40}|local)$/;

/** O fingerprint FNV de 32 bits que o cliente ja calculava. */
const FINGERPRINT = /^[0-9a-f]{8}$/;

export class StorefrontBeaconDto {
  /**
   * A versao do formato, e ela existe por um motivo concreto: a loja publicada
   * pode ser mais velha que a API (deploy pela metade, aba aberta desde ontem,
   * rollback). Sem ela, mudar um campo um dia significaria descartar sinal de
   * quem esta com a versao anterior sem nem saber que foi descartado.
   */
  @IsInt()
  @IsIn([1])
  version!: number;

  @IsIn(STOREFRONT_BEACON_KINDS as unknown as string[])
  kind!: StorefrontBeaconKind;

  @ValidateIf((dto: StorefrontBeaconDto) => dto.kind === 'funnel')
  @IsIn(STOREFRONT_FUNNEL_RUNGS as unknown as string[])
  rung?: StorefrontFunnelRung;

  /** Qual tela falhou. `menu`, `checkout`, `window`, `promise`, ... */
  @ValidateIf((dto: StorefrontBeaconDto) => dto.kind === 'error')
  @Matches(IDENTIFIER)
  surface?: string;

  /** `error.name`, e nunca `error.message`. */
  @ValidateIf((dto: StorefrontBeaconDto) => dto.kind === 'error')
  @Matches(IDENTIFIER)
  failureType?: string;

  @ValidateIf((dto: StorefrontBeaconDto) => dto.kind === 'error')
  @Matches(ROUTE_CLASS)
  routeClass?: string;

  @ValidateIf((dto: StorefrontBeaconDto) => dto.kind === 'error')
  @Matches(RELEASE)
  releaseSha?: string;

  @ValidateIf((dto: StorefrontBeaconDto) => dto.kind === 'error')
  @Matches(FINGERPRINT)
  fingerprint?: string;
}
