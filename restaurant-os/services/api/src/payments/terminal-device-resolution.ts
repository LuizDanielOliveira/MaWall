/**
 * QUAL MAQUININHA COBRA ESTA CONTA — a regra de escolha, PURA.
 *
 * O operador nao escolhe "API" nem "trilho": escolhe onde o cliente vai passar
 * o cartao. O chip do aparelho mostra UM, ja escolhido, com o motivo (`why`),
 * e esta funcao e quem escolhe (secao 1.1 da especificacao, revista pela v2
 * secao 1.4). A API devolve pronto em `suggested`; a tela nao reimplementa.
 *
 * DOIS MODOS, porque sao duas perguntas:
 *  - `hand` (na mao): quem toca o botao esta com a Smart. Vale a posse de si
 *    mesmo, o posto da tela e da superficie, a ultima usada, a unica pronta e,
 *    com a preferida ocupada, a irma livre;
 *  - `route` (mandar): o MaWall manda para a Smart de OUTRA pessoa (o caixa
 *    mandando para o garcom, o envio automatico ao pedir a conta). Aqui
 *    "ocupada" nao troca de aparelho (a mesa entra na fila, S95) e a posse que
 *    conta e a do TURNO (`holdKind = 'SHIFT'`), nunca o "Ficar com esta" de
 *    quem segura a Smart do balcao (S231).
 *
 * `holdKind`, `floorAreaId` e o tamanho da fila sao colunas da migracao da fila
 * (PK-22). Ate la quem chama passa nulo e as regras que dependem delas
 * simplesmente nao casam; nenhuma escolha e inventada.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { TERMINAL_HOLD_MAX_MS } from './terminal-charge-machine';

export type TerminalReadiness =
  'READY' | 'BUSY' | 'NEEDS_RESTART' | 'NOT_PDV' | 'UNREACHABLE';

export type TerminalSurface = 'WAITER' | 'TABLE' | 'SELL' | 'BILLING' | 'CASH';

export type TerminalHomeSurface = 'FLOOR' | 'COUNTER' | 'CASH';

export type TerminalHoldKind = 'SHIFT' | 'SELF' | 'TERMINAL_APP';

export type TerminalCandidate = {
  publicId: string;
  readiness: TerminalReadiness;
  /** `PaymentTerminal.active`: o aparelho padrao da filial. */
  isDefault: boolean;
  homeSurface: TerminalHomeSurface | null;
  holderUserId: string | null;
  heldAt: Date | null;
  /** PK-22. Nulo ate a coluna existir: nenhuma posse vale como turno. */
  holdKind?: TerminalHoldKind | null;
  /** PK-22. O setor que a Smart cobre. */
  floorAreaId?: string | null;
  /** PK-22. Entradas abertas na fila desta Smart. */
  queueLength?: number;
  /** A ultima cobranca que ESTE operador fez nela, nesta filial. */
  lastUsedByMeAt?: Date | null;
};

export type HandWhy =
  | 'LIVE'
  | 'CHOSEN'
  | 'HELD_BY_ME'
  | 'STATION'
  | 'SURFACE'
  | 'LAST_USED'
  | 'ONLY'
  | 'FREE_SIBLING'
  | 'MINI';

export type RouteWhy =
  'LIVE' | 'CHOSEN' | 'TABLE_WAITER' | 'TABLE_AREA' | 'BRANCH_DEFAULT' | 'NONE';

export type HandResolution = { publicId: string; why: HandWhy } | null;

export type RouteResolution = { publicId: string | null; why: RouteWhy };

type Comum = {
  now: Date;
  devices: readonly TerminalCandidate[];
  /** O aparelho da cobranca viva desta conta, quando ha uma. */
  livePublicId: string | null;
  /** `terminalPublicId` explicito nesta cobranca. */
  chosenPublicId: string | null;
};

export type HandInput = Comum & {
  userId: string;
  surface: TerminalSurface | null;
  /** O posto desta tela (`ros-maq:station:{branchId}`), quando o cliente manda. */
  stationPublicId: string | null;
  /** Conta do Mercado Pago ativa na filial: a Point Mini esta disponivel. */
  miniAvailable: boolean;
};

export type RouteInput = Comum & {
  /** `TableSession.waiterId` e se ele tem o papel de garcom (PK-23 fixa o criterio). */
  tableWaiter: { userId: string; isWaiter: boolean } | null;
  tableFloorAreaId: string | null;
};

const POSTO_DA_SUPERFICIE: Readonly<
  Record<TerminalSurface, TerminalHomeSurface>
> = Object.freeze({
  WAITER: 'FLOOR',
  TABLE: 'FLOOR',
  SELL: 'COUNTER',
  CASH: 'CASH',
  BILLING: 'CASH',
});

/** Pronta para receber cobranca agora, ou ocupada com uma (ainda serve de preferencia). */
function emServico(device: TerminalCandidate): boolean {
  return device.readiness === 'READY' || device.readiness === 'BUSY';
}

function posseViva(device: TerminalCandidate, now: Date): boolean {
  return (
    device.holderUserId !== null &&
    device.heldAt !== null &&
    now.getTime() - device.heldAt.getTime() < TERMINAL_HOLD_MAX_MS
  );
}

function comOutraPessoa(
  device: TerminalCandidate,
  userId: string,
  now: Date,
): boolean {
  return posseViva(device, now) && device.holderUserId !== userId;
}

function porId(
  devices: readonly TerminalCandidate[],
  publicId: string | null,
): TerminalCandidate | undefined {
  if (!publicId) return undefined;
  return devices.find((device) => device.publicId === publicId);
}

/** Um so candidato casa a regra; dois ou mais e nenhum. */
function unico(
  devices: readonly TerminalCandidate[],
): TerminalCandidate | undefined {
  return devices.length === 1 ? devices[0] : undefined;
}

/**
 * MODO NA MAO (secao 1.1, ordem 1-10).
 *
 * Devolve nulo no EMPATE: o chip vira a fileira de escolha e escolher grava a
 * posse (o operador escolhe uma vez por turno, S09). Aparelho com posse de
 * outra pessoa so entra no empate: nunca e escolhido sozinho.
 */
export function resolveTerminalForCharge(
  mode: 'hand',
  input: HandInput,
): HandResolution;
export function resolveTerminalForCharge(
  mode: 'route',
  input: RouteInput,
): RouteResolution;
export function resolveTerminalForCharge(
  mode: 'hand' | 'route',
  input: HandInput | RouteInput,
): HandResolution | RouteResolution {
  return mode === 'hand'
    ? resolverNaMao(input as HandInput)
    : resolverParaMandar(input as RouteInput);
}

function resolverNaMao(input: HandInput): HandResolution {
  const { devices, now, userId } = input;

  const viva = porId(devices, input.livePublicId);
  if (viva) return { publicId: viva.publicId, why: 'LIVE' };

  const escolhida = porId(devices, input.chosenPublicId);
  if (escolhida) return { publicId: escolhida.publicId, why: 'CHOSEN' };

  // Daqui para baixo so entra quem esta em servico e nao esta com outra
  // pessoa. Posse e preferencia, nao trava: ela tira o aparelho das regras
  // automaticas, mas ele continua na fileira de escolha.
  const elegiveis = devices.filter(
    (device) => emServico(device) && !comOutraPessoa(device, userId, now),
  );

  const preferida = escolherPorRegra(input, elegiveis);
  if (preferida) {
    if (preferida.device.readiness !== 'BUSY') {
      return { publicId: preferida.device.publicId, why: preferida.why };
    }
    // A preferida esta ocupada: a proxima livre, do mesmo posto quando houver.
    const livres = elegiveis.filter((device) => device.readiness === 'READY');
    const mesmaCasa = livres.filter(
      (device) => device.homeSurface === preferida.device.homeSurface,
    );
    const irma = mesmaCasa[0] ?? livres[0];
    if (irma) return { publicId: irma.publicId, why: 'FREE_SIBLING' };
    return { publicId: preferida.device.publicId, why: preferida.why };
  }

  if (!devices.some(emServico) && input.miniAvailable) {
    return { publicId: 'MINI', why: 'MINI' };
  }
  return null;
}

function escolherPorRegra(
  input: HandInput,
  elegiveis: readonly TerminalCandidate[],
): { device: TerminalCandidate; why: HandWhy } | null {
  const { now, userId } = input;

  const minhas = elegiveis.filter(
    (device) => posseViva(device, now) && device.holderUserId === userId,
  );
  const minha = unico(minhas);
  if (minha) return { device: minha, why: 'HELD_BY_ME' };

  const posto = porId(elegiveis, input.stationPublicId);
  if (posto) return { device: posto, why: 'STATION' };

  if (input.surface) {
    const casa = POSTO_DA_SUPERFICIE[input.surface];
    const daCasa = unico(
      elegiveis.filter((device) => device.homeSurface === casa),
    );
    if (daCasa) return { device: daCasa, why: 'SURFACE' };
  }

  const recentes = elegiveis
    .filter(
      (device) =>
        device.lastUsedByMeAt &&
        now.getTime() - device.lastUsedByMeAt.getTime() < TERMINAL_HOLD_MAX_MS,
    )
    .sort(
      (a, b) =>
        (b.lastUsedByMeAt?.getTime() ?? 0) - (a.lastUsedByMeAt?.getTime() ?? 0),
    );
  if (recentes[0]) return { device: recentes[0], why: 'LAST_USED' };

  const so = unico(elegiveis);
  if (so) return { device: so, why: 'ONLY' };
  return null;
}

/**
 * MODO MANDAR (v2 secao 1.4, ordem 1-6).
 *
 * Nunca devolve nulo: sem Smart, `NONE`, e a conta vai para a bandeja "Sem
 * maquininha" do Caixa. Smart ocupada continua sendo a escolha (a mesa entra
 * na fila dela); so aparelho fora de servico sai da conta.
 */
function resolverParaMandar(input: RouteInput): RouteResolution {
  const { devices, now } = input;

  const viva = porId(devices, input.livePublicId);
  if (viva) return { publicId: viva.publicId, why: 'LIVE' };

  const escolhida = porId(devices, input.chosenPublicId);
  if (escolhida) return { publicId: escolhida.publicId, why: 'CHOSEN' };

  const emCampo = devices.filter(emServico);

  // A Smart do turno do garcom da mesa. So posse de TURNO e so garcom de
  // verdade: a posse de si mesmo do caixa que segura a Smart do balcao nunca
  // puxa as mesas que ele abriu (S231).
  const garcom = input.tableWaiter;
  if (garcom?.isWaiter) {
    const doGarcom = unico(
      emCampo.filter(
        (device) =>
          device.holdKind === 'SHIFT' &&
          device.holderUserId === garcom.userId &&
          posseViva(device, now),
      ),
    );
    if (doGarcom) return { publicId: doGarcom.publicId, why: 'TABLE_WAITER' };
  }

  // A Smart do setor da mesa; com varias, a de fila mais curta.
  if (input.tableFloorAreaId) {
    const doSetor = emCampo
      .filter((device) => device.floorAreaId === input.tableFloorAreaId)
      .sort((a, b) => (a.queueLength ?? 0) - (b.queueLength ?? 0));
    if (doSetor[0]) return { publicId: doSetor[0].publicId, why: 'TABLE_AREA' };
  }

  const padrao = emCampo.find((device) => device.isDefault);
  if (padrao) return { publicId: padrao.publicId, why: 'BRANCH_DEFAULT' };

  return { publicId: null, why: 'NONE' };
}
