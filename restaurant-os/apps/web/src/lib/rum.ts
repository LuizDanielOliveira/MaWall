import { routeClassOf } from "./client-error-telemetry.ts";

/**
 * O TEMPO QUE O GARCOM ESPERA, medido no aparelho dele.
 *
 * O DEFEITO. Todo numero de desempenho deste repositorio vem do servidor, e o
 * servidor nao espera nada. O painel roda a maior parte do turno num tablet
 * barato atras do balcao, no wi-fi do salao; entre um handler de 40 ms e uma
 * tela de comandas que trava meio segundo a cada toque nao existe nenhuma
 * relacao que a API consiga observar. A unica testemunha e o navegador de quem
 * esta atendendo mesa.
 *
 * GEMEO DE `apps/menu/src/rum.ts`, e a duplicacao e deliberada — a mesma que o
 * repositorio ja aceita em `client-error-telemetry.ts`: sao dois pacotes sem
 * dependencia comum, e uma biblioteca compartilhada para oitenta linhas puras
 * custaria mais do que resolve. O que impede as duas copias de divergirem em
 * silencio e o servidor: `RumSampleDto` valida as duas contra a MESMA lista
 * fechada, e um vocabulario que so existir de um lado e recusado com 400.
 *
 * NADA AQUI PODE QUEBRAR O PAINEL. Toda saida e `void`, todo envio e
 * fire-and-forget com `catch` vazio, e cada observador e montado dentro de um
 * `try` — `PerformanceObserver` lanca quando o navegador nao conhece o tipo
 * pedido, e um tablet antigo nao pode ficar com a tela branca porque a gente
 * quis medir a velocidade dela.
 */

/** As tres medidas de campo, iguais as do `RumSampleDto` do servidor. */
export type RumMetric = "lcp" | "inp" | "cls";

export type RumConnection = "slow-2g" | "2g" | "3g" | "4g" | "unknown";
export type RumDeviceClass = "low" | "mid" | "high" | "unknown";

export type RumSample = {
  version: 1;
  app: "web";
  route: string;
  metric: RumMetric;
  value: number;
  connection: RumConnection;
  device: RumDeviceClass;
};

export type RumSender = (sample: RumSample) => void;

type NavigatorLike = {
  connection?: { effectiveType?: unknown };
  deviceMemory?: unknown;
  hardwareConcurrency?: unknown;
};

const CONNECTIONS: readonly RumConnection[] = ["slow-2g", "2g", "3g", "4g"];

/**
 * A CLASSE DE REDE, e nunca a velocidade medida nem o operador.
 *
 * `unknown` quando o navegador nao implementa a Network Information API (e o
 * caso do Safari) porque ausencia nao pode virar `4g`: chamar de rapido o
 * aparelho que nao contou inflaria exatamente o numero que isto existe para
 * vigiar.
 */
export function connectionClass(nav: NavigatorLike | undefined): RumConnection {
  const effective = nav?.connection?.effectiveType;
  return typeof effective === "string" &&
    (CONNECTIONS as readonly string[]).includes(effective)
    ? (effective as RumConnection)
    : "unknown";
}

/**
 * A CLASSE DO APARELHO em tres degraus — nunca o modelo, nunca o user agent.
 *
 * Dois sinais grossos e amplamente disponiveis: nucleos e memoria. O degrau
 * `low` e o alvo do SLO (o tablet barato do salao), e e ele que precisa existir
 * para a pergunta certa poder ser feita: o aparelho que trava e fraco ou o
 * painel esta lento para todo mundo?
 *
 * Sem NENHUM dos dois sinais a resposta e `unknown`, e nao `mid`: um palpite no
 * meio esconderia justamente a coorte que interessa dentro da media.
 */
export function deviceClass(nav: NavigatorLike | undefined): RumDeviceClass {
  const cores =
    typeof nav?.hardwareConcurrency === "number" ? nav.hardwareConcurrency : 0;
  const memory = typeof nav?.deviceMemory === "number" ? nav.deviceMemory : 0;
  if (cores <= 0 && memory <= 0) return "unknown";
  if ((cores > 0 && cores <= 4) || (memory > 0 && memory <= 2)) return "low";
  if ((cores > 0 && cores <= 8) || (memory > 0 && memory <= 8)) return "mid";
  return "high";
}

/**
 * QUANTOS CARREGAMENTOS MEDEM — e por que o padrao e ZERO.
 *
 * Medir custa uma requisicao por carregamento amostrado e uma serie no coletor.
 * Enquanto nao existe Prometheus coletando producao (o proprio repositorio
 * registra isso como parede aberta), ligar a amostragem gastaria rede do salao
 * para alimentar um `/metrics` que ninguem le. Entao o padrao e nao medir, e
 * ligar e uma decisao explicita de quem ja tem para onde olhar:
 * `VITE_RUM_SAMPLE_RATE=0.1` mede um em cada dez.
 *
 * DESLIGADO EM TESTE E EM DESENVOLVIMENTO sem excecao, mesmo com a variavel
 * presente: um teste nao pode disparar requisicao de rede, e a maquina de quem
 * desenvolve nao e campo — a medida dela contaminaria a serie com um desktop
 * ligado na tomada.
 */
export function rumSampleRate(
  env:
    | { VITE_RUM_SAMPLE_RATE?: unknown; MODE?: unknown; DEV?: unknown }
    | undefined,
): number {
  if (env?.DEV === true || env?.MODE === "test") return 0;
  const raw = Number(env?.VITE_RUM_SAMPLE_RATE);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(1, raw);
}

export type RumReporter = {
  /** Guarda a melhor leitura conhecida da metrica nesta carga de pagina. */
  record: (metric: RumMetric, value: number) => void;
  /** Envia o que foi guardado. Idempotente: a segunda chamada nao faz nada. */
  flush: () => void;
};

/**
 * A POLITICA, com transporte e sorteio injetados.
 *
 * UMA amostra por metrica por carregamento, e ela vai embora no fim — nao no
 * meio. LCP muda enquanto a pagina pinta e INP piora a cada toque; enviar cada
 * leitura mandaria a pagina inteira em pedacos e ainda contaria o mesmo
 * carregamento varias vezes na media. O que interessa e o valor FINAL.
 *
 * O sorteio acontece UMA vez, na criacao: um carregamento amostrado mede as
 * tres metricas ou nenhuma. Sortear por metrica produziria coortes diferentes
 * para LCP e INP e tornaria impossivel dizer "destes carregamentos, tantos por
 * cento ficaram dentro do SLO".
 */
export function createRumReporter(options: {
  send: RumSender;
  sampleRate: number;
  random?: () => number;
  route: string;
  connection: RumConnection;
  device: RumDeviceClass;
}): RumReporter {
  const random = options.random ?? Math.random;
  const sampled = options.sampleRate > 0 && random() < options.sampleRate;
  const readings = new Map<RumMetric, number>();
  let sent = false;

  const record = (metric: RumMetric, value: number) => {
    if (!sampled || sent) return;
    if (!Number.isFinite(value) || value < 0) return;
    // LCP e INP so pioram (elemento maior pinta depois, toque mais lento
    // acontece depois) e CLS e acumulado: em todos os tres o valor mais alto e
    // o mais recente e o mais verdadeiro.
    const previous = readings.get(metric);
    if (previous !== undefined && previous >= value) return;
    readings.set(metric, value);
  };

  const flush = () => {
    if (!sampled || sent) return;
    sent = true;
    for (const [metric, value] of readings) {
      try {
        options.send({
          version: 1,
          app: "web",
          route: options.route,
          metric,
          value: Number(value.toFixed(4)),
          connection: options.connection,
          device: options.device,
        });
      } catch {
        /* Observabilidade nunca derruba a coisa observada. */
      }
    }
  };

  return { record, flush };
}

type LayoutShiftEntry = PerformanceEntry & {
  value?: number;
  hadRecentInput?: boolean;
};
type InteractionEntry = PerformanceEntry & { interactionId?: number };

/**
 * OS TRES OBSERVADORES, e o que cada aproximacao custa.
 *
 *   LCP  a ultima entrada de `largest-contentful-paint` antes de a pagina sair.
 *   INP  o MAIOR `duration` entre eventos com `interactionId` — o padrao manda
 *        usar o p98 das interacoes, e o maximo e sempre igual ou PIOR que ele.
 *        A aproximacao erra para o lado de acusar lentidao que talvez nao seja
 *        tipica, nunca para o lado de esconder.
 *   CLS  soma de todo deslocamento nao causado por toque. O padrao soma apenas
 *        a maior janela de 5 s; a soma inteira e sempre igual ou MAIOR. Mesma
 *        direcao de erro, e pelo mesmo motivo: um relatorio que exagera o
 *        proprio defeito e seguro, um que o suaviza nao e.
 *
 * `buffered: true` em todos: eles sao montados depois do primeiro paint e sem
 * isso o LCP mais importante — o da primeira tela — ja teria passado.
 */
export function attachWebVitals(reporter: RumReporter): () => void {
  if (typeof PerformanceObserver === "undefined") return () => undefined;
  const observers: PerformanceObserver[] = [];
  let layoutShift = 0;

  const observe = (
    type: string,
    handler: (entries: PerformanceEntryList) => void,
  ) => {
    try {
      const observer = new PerformanceObserver((list) =>
        handler(list.getEntries()),
      );
      observer.observe({ type, buffered: true } as PerformanceObserverInit);
      observers.push(observer);
    } catch {
      /* Navegador sem este tipo de entrada. Medir e opcional; abrir nao e. */
    }
  };

  observe("largest-contentful-paint", (entries) => {
    const last = entries[entries.length - 1];
    if (last) reporter.record("lcp", last.startTime);
  });
  observe("event", (entries) => {
    for (const entry of entries as InteractionEntry[]) {
      if (entry.interactionId) reporter.record("inp", entry.duration);
    }
  });
  observe("layout-shift", (entries) => {
    for (const entry of entries as LayoutShiftEntry[]) {
      if (entry.hadRecentInput) continue;
      layoutShift += typeof entry.value === "number" ? entry.value : 0;
      reporter.record("cls", layoutShift);
    }
  });

  return () => {
    for (const observer of observers) {
      try {
        observer.disconnect();
      } catch {
        /* idem */
      }
    }
  };
}

/**
 * ARMAR — chamado uma vez por `main.tsx`, antes do primeiro render.
 *
 * `pagehide` e nao `unload`: `unload` desabilita o bfcache do navegador (a
 * volta instantanea ao apertar "voltar"), e desligar o bfcache do painel para
 * medir a velocidade dele seria trocar velocidade real por numero. O
 * `visibilitychange` cobre o tablet que fica aberto o turno inteiro e nunca
 * dispara `pagehide`: quando o garcom troca de aplicativo, e ele quem manda a
 * medida embora.
 */
export function armRum(send: RumSender, env?: ImportMetaEnv): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  // Leitura EXPLICITA da chave, e nao do objeto inteiro: o contrato do carimbo
  // publico (`public-config-fingerprint.test.mjs`) so reconhece uma chave como
  // consumida quando ela aparece como `import.meta.env.VITE_*` no fonte. Um
  // `env` injetado (testes) continua tendo precedencia.
  const rate = rumSampleRate(
    env ?? {
      VITE_RUM_SAMPLE_RATE: import.meta.env.VITE_RUM_SAMPLE_RATE,
      MODE: import.meta.env.MODE,
      DEV: import.meta.env.DEV,
    },
  );
  if (rate <= 0) return;

  const nav = navigator as unknown as NavigatorLike;
  const reporter = createRumReporter({
    send,
    sampleRate: rate,
    route: routeClassOf(window.location.pathname),
    connection: connectionClass(nav),
    device: deviceClass(nav),
  });
  attachWebVitals(reporter);

  window.addEventListener("pagehide", () => reporter.flush(), { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") reporter.flush();
  });
}
