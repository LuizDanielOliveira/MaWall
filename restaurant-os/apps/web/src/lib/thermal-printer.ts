import {
  DesktopPrintBlockedError,
  DesktopPrintUncertainError,
  getDesktopBridge,
} from "./desktop-bridge.ts";

/**
 * Transporte termico: ponte nativa no desktop Windows e WebSerial no browser.
 *
 * Os bytes ESC/POS vem prontos do API (/documents/... /escpos). No desktop,
 * o processo principal os envia ao spool do Windows. No browser, abrimos a
 * porta serial e fazemos o stream; sem suporte, o chamador usa print HTML.
 * Um envio nativo nunca tenta WebSerial como fallback: o primeiro pode ter
 * sido aceito mesmo quando sua confirmacao falhou.
 *
 * ROTEAMENTO POR PAPEL (02/09/2026) — o defeito que este arquivo tinha.
 *
 * Ate esta data a porta era escolhida assim: a PRIMEIRA da lista de portas ja
 * autorizadas e, so na ausencia de qualquer uma, o seletor do navegador. A
 * primeira porta que este navegador conhecia, para QUALQUER documento.
 * Comanda de cozinha, comanda de bar, pre-conta, conta final, recibo de
 * pagamento, resumo de caixa e pedido de compra — os sete caiam na mesma
 * impressora, e a ordem de `navigator.serial.getPorts()` nao e especificada
 * como estavel entre reinicios do navegador. Nem "autorizar na ordem certa"
 * resolvia: nao ha ordem para acertar.
 *
 * Agora cada documento declara um PAPEL (cozinha, bar, caixa) derivado do
 * proprio caminho do documento, e cada papel tem sua porta, guardada POR
 * APARELHO pela identidade USB que `SerialPort.getInfo()` devolve
 * (`usbVendorId`/`usbProductId`).
 *
 * POR QUE POR APARELHO, E NAO NAS CONFIGURACOES DA FILIAL. A autorizacao de
 * porta serial do WebSerial e do navegador daquele terminal: ela nao viaja
 * entre aparelhos e nao pode ser concedida remotamente. Uma filial com dois
 * terminais tem DOIS conjuntos de portas, e um mapa unico na filial mentiria
 * para pelo menos um deles. O que e da filial — QUAIS documentos ela imprime —
 * ja mora em `BranchSettings` (`printKitchenTickets`, `printBarTickets`,
 * `printCustomerBill`); o que e do aparelho mora aqui. Nenhuma migracao.
 *
 * SEM MAPEAMENTO, PERGUNTA. Papel ainda nao pareado neste aparelho abre o
 * seletor do navegador (gesto do operador) e SO ENTAO grava o par. Nunca
 * assume uma porta que ninguem escolheu para aquele papel — era exatamente
 * essa suposicao que mandava a conta do cliente para a impressora da cozinha.
 *
 * DUAS IMPRESSORAS IGUAIS (03/09/2026) — o defeito que sobrou.
 *
 * `getInfo()` so expoe identidade de MODELO: nao ha numero de serie. Duas
 * termicas iguais — a configuracao normal de uma casa, uma na cozinha e uma no
 * bar — carregam a MESMA identidade, e `matchPortForRoute` devolvia a PRIMEIRA
 * que casasse. Os dois papeis voltavam a colapsar na mesma porta, decidida
 * pela ordem nao especificada de `getPorts()`: a comanda da cozinha saia no
 * bar, em silencio. O defeito que este arquivo dizia ter fechado continuava
 * la, so que reproduzivel apenas com duas impressoras identicas — e o teste
 * antigo so exercitava identidades distintas.
 *
 * COMO DISTINGUIR O QUE A IDENTIDADE NAO DISTINGUE. O WebSerial oferece uma
 * unica coisa estavel por APARELHO FISICO: a propria REFERENCIA do objeto
 * `SerialPort`. Dentro de um documento, `getPorts()` devolve sempre o mesmo
 * objeto para a mesma porta fisica. Entao o papel escolhido pelo operador vira
 * um VINCULO VIVO (`sessionPortByRole`) que dura enquanto o terminal estiver
 * aberto: duas termicas iguais ficam corretamente separadas, cada papel na sua,
 * sem perguntar de novo a cada impressao.
 *
 * O QUE NAO DA PARA SABER, O SISTEMA DIZ. Recarregou a pagina, o vinculo vivo
 * se foi e so resta a identidade de modelo — que nao distingue. Ai o transporte
 * NAO escolhe: avisa o chamador (`onRouteNotice`, com o papel e quantas portas
 * respondem pela mesma identidade) e abre o seletor do navegador. E o par so e
 * gravado no aparelho quando a identidade DISTINGUE a porta; gravar um par
 * ambiguo seria pior que nao gravar — se depois uma das duas for desligada, a
 * que sobrou casaria sozinha e a folha sairia na impressora errada de novo.
 */

type SerialPortInfoLike = {
  usbVendorId?: number;
  usbProductId?: number;
};

type SerialPortLike = {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo?(): SerialPortInfoLike;
  writable: { getWriter(): SerialWriterLike } | null;
};

type SerialWriterLike = {
  write(data: Uint8Array): Promise<void>;
  releaseLock(): void;
};

type SerialLike = {
  requestPort(): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
};

const BAUD_STORAGE_KEY = "ros-thermal-baud";
const DEFAULT_BAUD = 9600;
/** Mapa {papel -> identidade USB} deste aparelho. Nunca sai daqui. */
export const PRINTER_ROUTES_STORAGE_KEY = "ros-thermal-printer-routes";

/**
 * Os tres papeis de uma casa: quem produz comida, quem produz bebida e quem
 * fala de dinheiro com o cliente. Pre-conta, conta final, recibo de pagamento,
 * resumo de caixa e pedido de compra sao todos do balcao — separa-los ainda
 * mais so criaria pareamento que ninguem faria.
 */
export type PrinterRole = "kitchen" | "bar" | "cashier";

/**
 * Os tres papeis na ordem em que a casa pensa neles: producao de comida,
 * producao de bebida, dinheiro. E a lista que a tela de configuracoes percorre
 * — um papel que nao aparece e um papel cujo pareamento errado ninguem
 * descobre.
 */
export const PRINTER_ROLES: readonly PrinterRole[] = [
  "kitchen",
  "bar",
  "cashier",
];

export type PrinterIdentity = {
  usbVendorId?: number;
  usbProductId?: number;
};

export type PrinterRouteMap = Partial<Record<PrinterRole, PrinterIdentity>>;

/**
 * O que aconteceu ao tentar gravar o par no aparelho:
 * - `stored`: a identidade DISTINGUE a porta e o par sobrevive ao recarregar;
 * - `ambiguous`: ha outra porta autorizada com a mesma identidade de modelo —
 *   o par vale so nesta sessao, e a proxima vai perguntar de novo;
 * - `unreadable`: a porta nao expoe identidade USB (adaptador serial nativo).
 */
export type PrinterRouteMemory = "stored" | "ambiguous" | "unreadable";

/**
 * O que o transporte precisou pedir ao operador porque nao dava para saber
 * sozinho. `matches` e quantas portas ja autorizadas respondem pela MESMA
 * identidade de modelo — 2 quando a casa tem duas termicas iguais.
 */
export type PrinterRouteNotice = {
  role: PrinterRole;
  matches: number;
};

const ROLE_BY_PREFIX: ReadonlyArray<readonly [string, PrinterRole]> = [
  ["kitchen-ticket/", "kitchen"],
  ["bar-ticket/", "bar"],
  ["order-receipt/", "cashier"],
  // O DANFE NFC-e sai na termica do caixa, onde a venda fecha.
  ["nfce/", "cashier"],
];

/**
 * O papel do documento sai do proprio caminho ESC/POS que o botao ja passa —
 * nenhuma tela precisa aprender um parametro novo, e um caminho novo que
 * ninguem classificou NAO herda a impressora de outro papel: devolve `null`,
 * e `null` significa "pergunte ao operador".
 */
export function printerRoleForDocument(
  escposPath: string | null | undefined,
): PrinterRole | null {
  if (typeof escposPath !== "string") return null;
  const normalized = escposPath.replace(/^\/+/, "");
  for (const [prefix, role] of ROLE_BY_PREFIX) {
    if (normalized.startsWith(prefix)) return role;
  }
  if (
    /^bills\/[^/]+\/(pre-bill|final-bill)$/.test(normalized) ||
    /^payments\/[^/]+\/receipt$/.test(normalized) ||
    /^cash-registers\/[^/]+\/summary$/.test(normalized) ||
    /^purchase-orders\/[^/]+$/.test(normalized)
  ) {
    return "cashier";
  }
  return null;
}

/**
 * A identidade de modelo como o operador consegue conferir na etiqueta do
 * aparelho: `vendor:product` em hexadecimal, o mesmo formato que o Chrome
 * mostra em `chrome://device-log`. `null` quando nao ha identidade legivel —
 * a tela diz "nao pareado" em vez de exibir um par pela metade.
 */
export function formatPrinterIdentity(
  identity: PrinterIdentity | undefined,
): string | null {
  if (!identity) return null;
  const { usbVendorId, usbProductId } = identity;
  if (!isUsbId(usbVendorId) || !isUsbId(usbProductId)) return null;
  const hex = (value: number) => value.toString(16).padStart(4, "0");
  return `${hex(usbVendorId)}:${hex(usbProductId)}`;
}

/**
 * As identidades das portas que ESTE navegador ja autorizou, para a tela poder
 * dizer quantas respondem pela mesma identidade de modelo (duas termicas
 * iguais) e se a impressora pareada esta ligada agora. Devolve `[]` sem
 * WebSerial ou se a consulta falhar: a tela degrada para "nao sei", nunca para
 * uma afirmacao inventada.
 */
export async function readGrantedPrinterIdentities(): Promise<
  PrinterIdentity[]
> {
  const serial = thermalPrintingSupported()
    ? (navigator as Navigator & { serial?: SerialLike }).serial
    : undefined;
  if (!serial) return [];
  const ports = await serial.getPorts().catch(() => []);
  return ports
    .map((port) => portIdentity(port))
    .filter((identity): identity is PrinterIdentity => identity !== undefined);
}

function isPrinterRole(value: unknown): value is PrinterRole {
  return value === "kitchen" || value === "bar" || value === "cashier";
}

function isUsbId(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

/**
 * Le o mapa do aparelho, fail-closed: entrada adulterada ou incompleta e
 * IGNORADA, e o papel volta a perguntar em vez de cair numa porta qualquer.
 */
export function readPrinterRoutes(): PrinterRouteMap {
  if (typeof localStorage === "undefined") return {};
  let parsed: unknown;
  try {
    const raw = localStorage.getItem(PRINTER_ROUTES_STORAGE_KEY);
    if (!raw) return {};
    parsed = JSON.parse(raw);
  } catch {
    // Storage indisponivel ou conteudo ilegivel: sem mapa, e o papel volta a
    // perguntar. Fail-closed — nunca cair numa porta que ninguem escolheu.
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {};
  }
  const routes: PrinterRouteMap = {};
  for (const [role, identity] of Object.entries(parsed)) {
    if (!isPrinterRole(role)) continue;
    if (typeof identity !== "object" || identity === null) continue;
    const { usbVendorId, usbProductId } = identity as PrinterIdentity;
    if (!isUsbId(usbVendorId) || !isUsbId(usbProductId)) continue;
    routes[role] = { usbVendorId, usbProductId };
  }
  return routes;
}

function writePrinterRoutes(routes: PrinterRouteMap): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PRINTER_ROUTES_STORAGE_KEY, JSON.stringify(routes));
  } catch {
    // Aparelho em modo privado/sem cota: o pareamento nao persiste e o
    // operador escolhe de novo na proxima. Perder a memoria e aceitavel;
    // imprimir no lugar errado nao e.
  }
}

/**
 * VINCULO VIVO {papel -> porta} desta aba. E o unico jeito de separar duas
 * termicas do MESMO modelo: a identidade USB nao distingue, mas o objeto
 * `SerialPort` sim — o navegador devolve a mesma referencia para a mesma porta
 * fisica enquanto o documento viver. Some ao recarregar, e some de proposito:
 * uma referencia nao pode ser serializada, e fingir que sim seria inventar
 * memoria que o navegador nao tem.
 */
const sessionPortByRole = new Map<PrinterRole, SerialPortLike>();

/**
 * Esquece o pareamento de um papel (troca de impressora, porta errada).
 *
 * Derruba os DOIS niveis: o mapa gravado no aparelho e o vinculo vivo desta
 * aba. Esquecer so o storage faria o gesto do operador nao valer AGORA — ele
 * clicaria em "trocar impressora" e continuaria imprimindo na errada ate
 * fechar a aba, que e a versao ruim de uma saida.
 */
export function forgetPrinterRoute(role: PrinterRole): void {
  sessionPortByRole.delete(role);
  const routes = readPrinterRoutes();
  if (!(role in routes)) return;
  delete routes[role];
  writePrinterRoutes(routes);
}

/**
 * GRAVA O PAR SO QUANDO A IDENTIDADE DISTINGUE A PORTA.
 *
 * `SerialPort.getInfo()` expoe MODELO, nunca numero de serie. Se duas portas
 * ja autorizadas respondem pela mesma identidade, um par gravado aqui e uma
 * promessa que a proxima impressao NAO consegue cumprir: ela nao tem como
 * saber qual das duas era a escolhida. Fail-closed — nao grava, e o papel
 * volta a perguntar, que e a regra que este arquivo enuncia.
 *
 * A MESMA impressora servindo dois papeis (casa com uma termica so) continua
 * valendo: identidade unica entre as autorizadas, par gravado normalmente.
 */
export function rememberPrinterRoute(
  role: PrinterRole,
  port: { getInfo?(): SerialPortInfoLike },
  grantedPorts: readonly { getInfo?(): SerialPortInfoLike }[],
): PrinterRouteMemory {
  const info = typeof port.getInfo === "function" ? port.getInfo() : undefined;
  if (!info || !isUsbId(info.usbVendorId) || !isUsbId(info.usbProductId)) {
    // Porta sem identidade USB legivel (adaptador serial nativo, por exemplo):
    // nao da para reencontra-la depois, entao nao inventamos um pareamento
    // que a proxima impressao resolveria errado. O operador escolhe de novo.
    return "unreadable";
  }
  const identity: PrinterIdentity = {
    usbVendorId: info.usbVendorId,
    usbProductId: info.usbProductId,
  };
  if (portsMatchingIdentity(grantedPorts, identity).length > 1) {
    return "ambiguous";
  }
  const routes = readPrinterRoutes();
  routes[role] = identity;
  writePrinterRoutes(routes);
  return "stored";
}

/** Todas as portas autorizadas que respondem por esta identidade de modelo. */
export function portsMatchingIdentity<
  T extends { getInfo?(): SerialPortInfoLike },
>(ports: readonly T[], identity: PrinterIdentity | undefined): T[] {
  if (!identity) return [];
  return ports.filter((port) => {
    const info =
      typeof port.getInfo === "function" ? port.getInfo() : undefined;
    return (
      Boolean(info) &&
      info?.usbVendorId === identity.usbVendorId &&
      info?.usbProductId === identity.usbProductId
    );
  });
}

/**
 * Encontra, entre as portas ja autorizadas, a que o papel aponta. Puro em
 * cima das portas dadas — e o que o teste exercita sem WebSerial.
 *
 * AMBIGUIDADE PERGUNTA (03/09/2026). Ate esta data devolvia a PRIMEIRA porta
 * cuja identidade batesse. Como `getInfo()` so expoe modelo, duas termicas
 * iguais — a configuracao normal de uma casa, uma na cozinha e uma no caixa —
 * carregam a MESMA identidade: os dois papeis colapsavam na mesma porta e qual
 * delas ganhava dependia da ordem nao especificada de `getPorts()`. Com duas
 * ou mais candidatas nao existe "a certa": devolve `null` e `resolvePort` abre
 * o seletor para o operador decidir, que e a regra que este arquivo enuncia.
 */
export function matchPortForRoute<T extends { getInfo?(): SerialPortInfoLike }>(
  ports: readonly T[],
  identity: PrinterIdentity | undefined,
): T | null {
  const candidatas = portsMatchingIdentity(ports, identity);
  return candidatas.length === 1 ? candidatas[0] : null;
}

export function thermalPrintingSupported(): boolean {
  return (
    getDesktopBridge() !== null ||
    (typeof navigator !== "undefined" &&
      "serial" in navigator &&
      Boolean((navigator as Navigator & { serial?: SerialLike }).serial))
  );
}

function configuredBaudRate(): number {
  if (typeof localStorage === "undefined") return DEFAULT_BAUD;
  const raw = Number.parseInt(localStorage.getItem(BAUD_STORAGE_KEY) ?? "", 10);
  return Number.isFinite(raw) && raw >= 1200 && raw <= 921600
    ? raw
    : DEFAULT_BAUD;
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * A porta deste papel, em tres degraus — do que distingue de verdade ao que
 * so o operador sabe:
 *
 *  1. VINCULO VIVO desta aba. Referencia de `SerialPort`, estavel por porta
 *     FISICA dentro do documento: e o que separa duas termicas iguais.
 *  2. IDENTIDADE gravada no aparelho, e SO quando ela aponta para uma unica
 *     porta autorizada. Duas candidatas nao viram uma escolha.
 *  3. O OPERADOR. Sem os dois primeiros, avisa (quando o motivo foi
 *     ambiguidade) e abre o seletor do navegador.
 */
async function resolvePort(
  serial: SerialLike,
  role: PrinterRole | null,
  onRouteNotice?: (notice: PrinterRouteNotice) => void,
): Promise<SerialPortLike> {
  if (!role) {
    // Documento sem papel classificado: nao ha pareamento a reusar nem a
    // gravar. Perguntar e a unica resposta honesta.
    return serial.requestPort();
  }

  // `papel` existe para o closure de `avisar` abaixo: TypeScript nao preserva
  // o estreitamento de um PARAMETRO dentro de funcao aninhada.
  const papel: PrinterRole = role;
  const granted = await serial.getPorts();
  const bound = sessionPortByRole.get(role);
  if (bound) {
    if (granted.includes(bound)) return bound;
    // A porta escolhida saiu do ar (desligada, permissao revogada): o vinculo
    // morreu com ela. Cair para os degraus seguintes em vez de tentar abrir
    // uma porta que o navegador ja nao reconhece.
    sessionPortByRole.delete(role);
  }

  const identity = readPrinterRoutes()[role];
  const candidatas = portsMatchingIdentity(granted, identity);
  if (candidatas.length === 1) {
    sessionPortByRole.set(role, candidatas[0]);
    return candidatas[0];
  }
  // NAO ESCOLHER EM SILENCIO. Duas portas respondem pela mesma identidade de
  // modelo; qualquer chute aqui e o defeito original de volta. Quem chamou
  // recebe UM aviso — com o papel e quantas candidatas — para explicar ao
  // operador por que esta sendo perguntado e por que vai ser perguntado de
  // novo depois de recarregar.
  let avisado = false;
  function avisar(matches: number): void {
    if (avisado || matches < 2) return;
    avisado = true;
    onRouteNotice?.({ role: papel, matches });
  }
  avisar(candidatas.length);

  const chosen = await serial.requestPort();
  sessionPortByRole.set(role, chosen);
  // A lista e relida JA com a porta recem-autorizada: o par so e gravado se a
  // identidade dela distinguir a porta das outras autorizadas.
  const autorizadas = await serial.getPorts().catch(() => [chosen]);
  const lista = autorizadas.length > 0 ? autorizadas : [chosen];
  if (rememberPrinterRoute(role, chosen, lista) === "ambiguous") {
    // O par nao sobrevive ao recarregar: a escolha vale enquanto esta aba
    // viver. Dizer isso e o que evita a surpresa amanha de manha.
    avisar(portsMatchingIdentity(lista, portIdentity(chosen)).length);
  }
  return chosen;
}

/** A identidade de modelo de uma porta, ou `undefined` se ela nao expoe. */
function portIdentity(
  port: SerialPortLike | { getInfo?(): SerialPortInfoLike },
): PrinterIdentity | undefined {
  const info = typeof port.getInfo === "function" ? port.getInfo() : undefined;
  if (!info || !isUsbId(info.usbVendorId) || !isUsbId(info.usbProductId)) {
    return undefined;
  }
  return { usbVendorId: info.usbVendorId, usbProductId: info.usbProductId };
}

/**
 * Envia os bytes para a termica do PAPEL do documento. Sem pareamento para o
 * papel neste aparelho, pede a porta ao operador (gesto obrigatorio) e guarda
 * a escolha — nunca reusa "a primeira porta autorizada".
 *
 * `onRouteNotice` e chamado quando a escolha teve de ser humana PORQUE a
 * identidade de modelo nao distingue as portas (duas termicas iguais). A tela
 * usa isso para dizer ao operador o que esta acontecendo em vez de abrir um
 * seletor sem explicacao.
 */
export async function printEscPosBase64(
  base64: string,
  role: PrinterRole | null = null,
  options: { onRouteNotice?: (notice: PrinterRouteNotice) => void } = {},
): Promise<void> {
  const desktop = getDesktopBridge();
  if (desktop) {
    if (!role) {
      throw new Error("DESKTOP_PRINT_ROLE_REQUIRED");
    }
    // Once native submission starts, no second transport may send these bytes.
    // An acknowledgement means Windows accepted the job, not that paper exited.
    const result = await desktop.printing.printEscPos(base64, role);
    if (result?.status === "blocked") throw new DesktopPrintBlockedError();
    if (
      result?.status !== "submitted" ||
      typeof result.attemptId !== "string" ||
      result.attemptId.length === 0 ||
      typeof result.duplicate !== "boolean"
    ) {
      throw new DesktopPrintUncertainError();
    }
    return;
  }
  const serial = (navigator as Navigator & { serial?: SerialLike }).serial;
  if (!serial) {
    throw new Error("WebSerial indisponivel neste navegador");
  }

  const port = await resolvePort(serial, role, options.onRouteNotice);

  await port.open({ baudRate: configuredBaudRate() });
  try {
    const writable = port.writable;
    if (!writable) throw new Error("Porta serial sem canal de escrita");
    const writer = writable.getWriter();
    try {
      await writer.write(decodeBase64(base64));
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close().catch(() => {
      /* porta ja fechada pelo SO */
    });
  }
}
