import {
  CLIENT_ERROR_EVENT,
  reportClientError,
  type ClientErrorDiagnostic,
} from "./client-error-telemetry.ts";

/**
 * O LAÇO QUE FALTAVA FECHAR.
 *
 * `client-error-telemetry.ts` já sabia transformar um erro em algo que pode
 * viajar: fingerprint, classe de rota, classe de falha, sha do release, e nada
 * mais. Ele dispara `CLIENT_ERROR_EVENT` no `window` e escreve no console — e
 * ATÉ AQUI NINGUÉM ESCUTAVA ESSE EVENTO. A peça de privacidade estava pronta e
 * desligada: todo erro no celular do cliente morria no console de um aparelho
 * que ninguém nunca vai abrir. A loja é o único lugar do sistema onde o cliente
 * final vive, e era o único lugar de onde nada voltava.
 *
 * Este módulo é o OUVINTE, e mais duas medições que não existiam:
 *
 *   erro     o diagnóstico anônimo que já era construído, agora enviado;
 *   degrau   sacola / fechar / endereço — o meio do funil, que o servidor não
 *            enxerga (ele só conta a visita e o ticket, as duas pontas);
 *   origem   de onde o cliente veio, em SEIS palavras fechadas.
 *
 * POR QUE PURO, E FORA DO COMPONENTE. O gate de navegador do repositório sobe
 * `apps/web/dist` e não enxerga esta loja: nada daqui é provado por clique. O
 * que dá para provar por comando é função pura — então a política inteira
 * (vocabulário, tetos, deduplicação, classificação da origem) mora aqui, e o
 * transporte entra INJETADO (`send`). É também o que deixa este arquivo
 * importável pelo `node --test` sem arrastar `api.ts` junto.
 *
 * NADA DAQUI PODE QUEBRAR A LOJA. Toda saída é `void`, todo envio é
 * fire-and-forget com `catch` vazio, e um erro dentro do próprio caminho de
 * telemetria é engolido — observabilidade que derruba a coisa observada é pior
 * que observabilidade nenhuma. Ver `StorefrontFunnelService.observeVisit`, que
 * já aplica essa mesma regra do lado do servidor.
 */

/**
 * OS DEGRAUS DO MEIO, e só eles.
 *
 * As duas PONTAS ficam de fora de propósito, e é a mesma razão que
 * `StorefrontFunnelService` escreve por extenso: a visita já é contada no
 * servidor quando o cabeçalho da loja é servido, e o pedido é DERIVADO da
 * tabela de tickets. Mandar "abri" e "enviei" daqui criaria uma segunda verdade
 * sobre números que já existem — e a que estivesse errada apareceria no dia em
 * que o dono comparasse o funil com a caixa de entrada.
 *
 * O que falta medir é exatamente o que fica ENTRE as duas: quem montou sacola e
 * não fechou, quem abriu o fechamento e não digitou endereço. Sem isso o funil
 * tem dois degraus e a pergunta "onde ele desiste?" não tem resposta.
 */
export const FUNNEL_RUNGS = ["cart", "checkout", "address"] as const;
export type FunnelRung = (typeof FUNNEL_RUNGS)[number];

/**
 * DE ONDE O CLIENTE VEIO — em seis palavras, e nunca mais que isso.
 *
 * `apps/menu/serve.mjs` promete isto desde que existe, em duas linhas que
 * justificam uma decisão de segurança REAL: a loja abriu mão de `no-referrer`
 * (que é o que o admin usa) e ficou em `origin-when-cross-origin` porque "o
 * restaurante consegue ver que o trafego veio do Instagram". O custo foi pago;
 * o benefício nunca foi construído — nenhuma linha do sistema lia referência de
 * origem, e a tela do dono não tinha onde mostrar.
 *
 * E o cabeçalho não entregaria isso nem se alguém lesse: `Referrer-Policy`
 * governa o que ESTA página manda para fora, não o `Referer` que o Instagram
 * manda para cá. Quem sabe de onde o cliente veio é o navegador dele, por
 * `document.referrer`, e é daí que esta classificação sai.
 *
 * SEIS PALAVRAS, E NÃO A URL. `document.referrer` é uma URL inteira: pode
 * carregar o termo que a pessoa buscou, o id do post, a conversa de onde o link
 * saiu. Nada disso atravessa daqui. O que sai é UMA das seis constantes abaixo,
 * escolhida por comparação de host — a URL é lida, classificada e descartada no
 * mesmo passo, e o host bruto nunca entra em nenhum payload.
 *
 * SEM COOKIE E SEM IDENTIFICADOR. Não há gravação de nada: nem `localStorage`,
 * nem `sessionStorage`, nem cookie, nem id de visitante. A classificação nasce e
 * morre no carregamento da página, e duas lojas diferentes não têm como ser
 * ligadas pelo mesmo cliente porque não existe nada para ligar.
 */
export const TRAFFIC_ORIGINS = [
  "direct",
  "internal",
  "search",
  "social",
  "messaging",
  "other",
] as const;
export type TrafficOrigin = (typeof TRAFFIC_ORIGINS)[number];

/**
 * A marca por RÓTULO do host, e não por sufixo completo.
 *
 * `Map` e não objeto literal de propósito: o rótulo vem de uma URL que qualquer
 * um pode forjar, e `{}["constructor"]` devolve uma função — uma consulta a
 * objeto literal com chave de fora sairia da tabela e voltaria com lixo do
 * protótipo no lugar de uma das seis palavras.
 *
 * Por rótulo porque o mesmo aplicativo chega por muitos domínios: `google.com`,
 * `google.com.br`, `www.google.de` e `l.instagram.com` são todos o mesmo lugar
 * para quem quer saber de onde veio a venda.
 */
const BRAND_BY_LABEL = new Map<string, TrafficOrigin>([
  ["google", "search"],
  ["bing", "search"],
  ["duckduckgo", "search"],
  ["yahoo", "search"],
  ["ecosia", "search"],
  ["brave", "search"],
  ["instagram", "social"],
  ["facebook", "social"],
  ["fb", "social"],
  ["tiktok", "social"],
  ["twitter", "social"],
  ["x", "social"],
  ["linkedin", "social"],
  ["youtube", "social"],
  ["youtu", "social"],
  ["pinterest", "social"],
  ["reddit", "social"],
  ["whatsapp", "messaging"],
  ["telegram", "messaging"],
  ["messenger", "messaging"],
  ["discord", "messaging"],
  ["slack", "messaging"],
]);

/**
 * Os dois encurtadores que colidem no mesmo rótulo `t`.
 *
 * `t.co` é do Twitter e `t.me` é do Telegram — o rótulo sozinho não decide, e
 * chutar um dos dois trocaria "veio de rede social" por "veio de conversa" na
 * tela do dono. Comparados pelo host inteiro, antes da varredura por rótulo.
 */
const BRAND_BY_HOST = new Map<string, TrafficOrigin>([
  ["t.co", "social"],
  ["t.me", "messaging"],
]);

/**
 * A classificação, pura e testável.
 *
 * `selfHost` chega de fora (e não de `location`) para que o teste consiga
 * provar o ramo `internal` sem navegador. Referência vazia é `direct` — é o que
 * o navegador entrega em link colado, QR code lido, favorito e app nativo sem
 * webview: nenhum deles diz de onde veio, e chamar isso de `other` misturaria
 * "não sabemos" com "veio de um lugar que não conhecemos".
 */
export function trafficOriginOf(
  referrer: string | null | undefined,
  selfHost: string,
): TrafficOrigin {
  if (!referrer) return "direct";
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    // Referência que não é URL não vira dado: nunca um valor livre no payload.
    return "other";
  }
  if (!host) return "other";
  const self = selfHost.toLowerCase();
  // A própria loja: navegação interna que passou por um recarregamento. Não é
  // aquisição, e contá-la como "outro" inflaria o topo do funil com o mesmo
  // cliente duas vezes.
  if (self && (host === self || host.endsWith(`.${self}`))) return "internal";
  const byHost = BRAND_BY_HOST.get(host);
  if (byHost) return byHost;
  for (const label of host.split(".")) {
    const brand = BRAND_BY_LABEL.get(label);
    if (brand) return brand;
  }
  return "other";
}

/** A origem desta carga de página. Sem navegador, ninguém veio de lugar nenhum. */
export function currentTrafficOrigin(): TrafficOrigin {
  if (typeof document === "undefined" || typeof location === "undefined") {
    return "direct";
  }
  return trafficOriginOf(document.referrer, location.hostname);
}

/**
 * O QUE SAI DO NAVEGADOR — a lista inteira, e ela cabe aqui.
 *
 * Um `kind`, mais UM dos dois blocos abaixo. Nenhum campo aceita texto do
 * cliente: `rung` e os campos do diagnóstico são vocabulário fechado ou hash, e
 * o servidor revalida todos contra a mesma lista antes de registrar — payload
 * de rota pública anônima nunca é autoridade sobre si mesmo.
 */
export type StorefrontBeacon =
  | ({ kind: "error" } & ClientErrorDiagnostic)
  | { version: 1; kind: "funnel"; rung: FunnelRung };

export type BeaconSender = (beacon: StorefrontBeacon) => void;

/**
 * OS TETOS, e por que existem dois.
 *
 * Uma tela que quebra costuma quebrar em LAÇO: um `useEffect` que lança a cada
 * render, um `setInterval` sobre estado corrompido. Sem teto, o primeiro
 * aparelho nessa situação vira um canhão apontado para a nossa própria API —
 * e o erro que a gente queria enxergar seria a última coisa a chegar, atrás de
 * mil cópias dele mesmo.
 *
 *   `MAX_ERRORS`   a mesma falha repetida não conta duas vezes (deduplicação
 *                  por fingerprint), e falhas DISTINTAS param em quatro. Quem
 *                  precisa de mais de quatro classes de erro numa sessão já
 *                  tem a resposta com as quatro primeiras.
 *   `MAX_BEACONS`  o teto duro da sessão inteira, somando erro e degrau. É o
 *                  freio que continua valendo se um dia alguém acrescentar um
 *                  terceiro tipo de sinal e esquecer de dar teto a ele.
 *
 * Os degraus não precisam de amostragem: cada um é enviado NO MÁXIMO UMA VEZ
 * por carga de página, porque o funil mede "chegou até aqui" e não "passou
 * quantas vezes". Ir ao endereço, voltar e ir de novo é um cliente só.
 */
const MAX_ERRORS = 4;
const MAX_BEACONS = 8;

export type StorefrontTelemetry = {
  /** Um degrau do meio do funil. Repetições no mesmo carregamento não saem. */
  reachedFunnelRung: (rung: FunnelRung) => void;
  /** Liga os dois captadores globais. Idempotente. */
  attach: () => void;
  /** Desliga — só os testes usam; a loja vive até a aba fechar. */
  detach: () => void;
};

/**
 * A política, com o transporte injetado.
 *
 * `send` NUNCA recebe o direito de lançar: quem chama já embrulha. Ainda assim
 * cada chamada aqui é protegida, porque o custo de estar errado é uma loja
 * branca no celular de quem estava com fome.
 */
export function createStorefrontTelemetry(options: {
  send: BeaconSender;
}): StorefrontTelemetry {
  const rungsSeen = new Set<FunnelRung>();
  const errorsSeen = new Set<string>();
  let budget = MAX_BEACONS;
  let attached = false;

  const emit = (beacon: StorefrontBeacon) => {
    if (budget <= 0) return;
    budget -= 1;
    try {
      options.send(beacon);
    } catch {
      /* Telemetria não derruba a loja. Nunca. */
    }
  };

  const reachedFunnelRung = (rung: FunnelRung) => {
    if (!FUNNEL_RUNGS.includes(rung) || rungsSeen.has(rung)) return;
    rungsSeen.add(rung);
    emit({ version: 1, kind: "funnel", rung });
  };

  /*
   * O OUVINTE DO EVENTO QUE JÁ EXISTIA.
   *
   * `reportClientError` dispara `CLIENT_ERROR_EVENT` desde sempre, e a borda de
   * erro (`PublicErrorBoundary`) já o chama. Escutar aqui — em vez de chamar o
   * envio de dentro daquele arquivo — faz TODO caminho de erro passar por um
   * único lugar: a borda de erro do React, o `window.onerror` e a promessa
   * rejeitada chegam pela mesma porta, e a borda não precisou mudar uma linha.
   */
  const onDiagnostic = (event: Event) => {
    const diagnostic = (event as CustomEvent<ClientErrorDiagnostic>).detail;
    if (!diagnostic || typeof diagnostic.fingerprint !== "string") return;
    if (errorsSeen.has(diagnostic.fingerprint)) return;
    if (errorsSeen.size >= MAX_ERRORS) return;
    errorsSeen.add(diagnostic.fingerprint);
    emit({ kind: "error", ...diagnostic });
  };

  /*
   * O ERRO QUE A BORDA DO REACT NÃO VÊ.
   *
   * `componentDidCatch` só pega o que estoura DURANTE o render de um filho.
   * Fora disso — um `addEventListener` de toque, um `setTimeout`, o `catch` que
   * ninguém escreveu numa promessa — o erro sobe até o `window` e some. Era a
   * maioria dos erros de uma loja: quase tudo aqui acontece depois do render,
   * na mão do cliente.
   *
   * `reportClientError` é reaproveitado inteiro para os dois: ele é quem sabe
   * reduzir um erro qualquer a fingerprint + classe, e duplicar essa redução
   * aqui garantiria que uma das duas cópias vazasse mensagem um dia.
   */
  const onWindowError = (event: ErrorEvent) => {
    try {
      reportClientError(event.error ?? new Error(event.type), "window");
    } catch {
      /* idem */
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    try {
      reportClientError(event.reason, "promise");
    } catch {
      /* idem */
    }
  };

  const attach = () => {
    if (attached || typeof window === "undefined") return;
    attached = true;
    window.addEventListener(CLIENT_ERROR_EVENT, onDiagnostic);
    window.addEventListener("error", onWindowError);
    window.addEventListener("unhandledrejection", onRejection);
  };

  const detach = () => {
    if (!attached || typeof window === "undefined") return;
    attached = false;
    window.removeEventListener(CLIENT_ERROR_EVENT, onDiagnostic);
    window.removeEventListener("error", onWindowError);
    window.removeEventListener("unhandledrejection", onRejection);
  };

  return { reachedFunnelRung, attach, detach };
}

/*
 * O SINGLETON DA PÁGINA.
 *
 * A loja tem uma sessão só, e os tetos acima só significam alguma coisa se
 * forem compartilhados: dois objetos de telemetria teriam dois orçamentos e o
 * freio valeria metade. `main.tsx` arma (é ele que roda antes do primeiro
 * render, e erro de boot é justamente o que ninguém vê hoje) e `App.tsx` só
 * anuncia degrau.
 */
let live: StorefrontTelemetry | null = null;

export function armStorefrontTelemetry(send: BeaconSender): void {
  if (live) return;
  live = createStorefrontTelemetry({ send });
  live.attach();
}

/** Anúncio de degrau vindo da tela. Sem telemetria armada, não faz nada. */
export function reachedFunnelRung(rung: FunnelRung): void {
  live?.reachedFunnelRung(rung);
}
