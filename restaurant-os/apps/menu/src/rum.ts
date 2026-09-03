import { routeClassOf } from "./client-error-telemetry.ts";

/**
 * O TEMPO QUE O CLIENTE ESPERA, medido onde ele espera.
 *
 * O DEFEITO. O plano promete "LCP <= 2,5 s e INP <= 200 ms em Android básico em
 * 4G" e a tabela de estado responde, na mesma página: não existe medição em
 * aparelho real. Todo número de desempenho deste repositório vem do servidor —
 * e o servidor não espera nada. Entre um handler de 40 ms e uma vitrine que
 * demora 6 s para pintar no celular não há nenhuma relação que ele consiga
 * observar; a única testemunha é o navegador de quem está com fome.
 *
 * O QUE SAI DAQUI, E SÓ ISSO: a classe da rota (a mesma que o log de erro já
 * usa, com slug e token colapsados), uma das três métricas, um número, a classe
 * da rede e a classe do aparelho. Não há URL, não há identificador de visitante,
 * não há cookie e não há nada gravado — a medida nasce e morre no carregamento
 * da página. É a mesma doutrina de `telemetry.ts` ao lado, e o servidor
 * revalida tudo contra a mesma lista fechada antes de virar rótulo de métrica.
 *
 * NADA AQUI PODE QUEBRAR A LOJA. Toda saída é `void`, todo envio é
 * fire-and-forget com `catch` vazio, e cada observador é montado dentro de um
 * `try` — `PerformanceObserver` lança quando o navegador não conhece o tipo
 * pedido, e um Safari antigo não pode ficar com a tela branca porque a gente
 * quis medir a velocidade dela.
 */

/** As três medidas de campo, iguais às do `RumSampleDto` do servidor. */
export type RumMetric = "lcp" | "inp" | "cls";

export type RumConnection = "slow-2g" | "2g" | "3g" | "4g" | "unknown";
export type RumDeviceClass = "low" | "mid" | "high" | "unknown";

export type RumSample = {
  version: 1;
  app: "menu";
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
 * `unknown` quando o navegador não implementa a Network Information API (é o
 * caso do Safari) porque ausência não pode virar `4g`: chamar de rápido o
 * aparelho que não contou inflaria exatamente o número que isto existe para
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
 * A CLASSE DO APARELHO em três degraus — nunca o modelo, nunca o user agent.
 *
 * Dois sinais grossos e amplamente disponíveis: núcleos e memória. O degrau
 * `low` é o alvo do SLO ("Android básico"), e é ele que precisa existir para a
 * pergunta certa poder ser feita: o cliente que reclama está num celular fraco
 * ou o produto está lento para todo mundo?
 *
 * Sem NENHUM dos dois sinais a resposta é `unknown`, e não `mid`: um palpite no
 * meio esconderia justamente a coorte que interessa dentro da média.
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
 * QUANTOS CARREGAMENTOS MEDEM — e por que o padrão é ZERO.
 *
 * Medir custa uma requisição por carregamento amostrado e uma série no coletor.
 * Enquanto não existe Prometheus coletando produção (o próprio repositório
 * registra isso como parede aberta), ligar a amostragem gastaria banda do
 * celular do cliente para alimentar um `/metrics` que ninguém lê. Então o
 * padrão é não medir, e ligar é uma decisão explícita de quem já tem para onde
 * olhar: `VITE_RUM_SAMPLE_RATE=0.1` mede um em cada dez.
 *
 * DESLIGADO EM TESTE E EM DESENVOLVIMENTO sem exceção, mesmo com a variável
 * presente: um teste não pode disparar requisição de rede, e a máquina de quem
 * desenvolve não é campo — a medida dela contaminaria a série com um desktop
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
  /** Guarda a melhor leitura conhecida da métrica nesta carga de página. */
  record: (metric: RumMetric, value: number) => void;
  /** Envia o que foi guardado. Idempotente: a segunda chamada não faz nada. */
  flush: () => void;
};

/**
 * A POLÍTICA, com transporte e sorteio injetados.
 *
 * UMA amostra por métrica por carregamento, e ela vai embora no fim — não no
 * meio. LCP muda enquanto a página pinta e INP piora a cada toque; enviar cada
 * leitura mandaria a página inteira em pedaços e ainda contaria o mesmo
 * carregamento várias vezes na média. O que interessa é o valor FINAL.
 *
 * O sorteio acontece UMA vez, na criação: um carregamento amostrado mede as
 * três métricas ou nenhuma. Sortear por métrica produziria coortes diferentes
 * para LCP e INP e tornaria impossível dizer "destes carregamentos, tantos por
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
    // LCP e INP só pioram (elemento maior pinta depois, toque mais lento
    // acontece depois) e CLS é acumulado: em todos os três o valor mais alto é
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
          app: "menu",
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
 * OS TRÊS OBSERVADORES, e o que cada aproximação custa.
 *
 *   LCP  a última entrada de `largest-contentful-paint` antes de a página sair.
 *   INP  o MAIOR `duration` entre eventos com `interactionId` — o padrão manda
 *        usar o p98 das interações, e o máximo é sempre igual ou PIOR que ele.
 *        A aproximação erra para o lado de acusar lentidão que talvez não seja
 *        típica, nunca para o lado de esconder.
 *   CLS  soma de todo deslocamento não causado por toque. O padrão soma apenas
 *        a maior janela de 5 s; a soma inteira é sempre igual ou MAIOR. Mesma
 *        direção de erro, e pelo mesmo motivo: um relatório que exagera o
 *        próprio defeito é seguro, um que o suaviza não é.
 *
 * `buffered: true` em todos: eles são montados depois do primeiro paint e sem
 * isso o LCP mais importante — o da primeira tela — já teria passado.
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
      /* Navegador sem este tipo de entrada. Medir é opcional; abrir não é. */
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
 * `pagehide` e não `unload`: `unload` desabilita o bfcache do navegador (a
 * volta instantânea ao apertar "voltar"), e desligar o bfcache da vitrine para
 * medir a velocidade dela seria trocar velocidade real por número. O
 * `visibilitychange` cobre o iOS, onde `pagehide` pode não disparar quando o
 * cliente troca de aplicativo com a aba viva.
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
