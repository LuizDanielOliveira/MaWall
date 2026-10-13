import { onCLS, onINP, onLCP } from "web-vitals";
import { routeClassOf } from "./client-error-telemetry.ts";

/**
 * Browser checkpoints from the pinned web-vitals implementation. Both apps
 * send the same bounded DTO vocabulary; content, URLs and user IDs stay out.
 * A hidden-page checkpoint is not a unique page view: later changed values
 * can produce another observation. See docs/agency-evolution/rum.md.
 * Reporting is best effort and cannot interrupt the operational interface.
 */

/** As três medidas de campo, iguais às do `RumSampleDto` do servidor. */
export type RumMetric = "lcp" | "inp" | "cls";

export type RumConnection = "slow-2g" | "2g" | "3g" | "4g" | "unknown";
export type RumDeviceClass = "low" | "mid" | "high" | "unknown";

export type RumSample = {
  version: 2;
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

/** One sampling decision per document/BFCache restoration. Each hidden-page
 * checkpoint sends only changed canonical values. These are observations,
 * not unique page views; v2 is separated from legacy approximations server-side.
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
  const sent = new Map<RumMetric, number>();

  const record = (metric: RumMetric, value: number) => {
    if (!sampled) return;
    if (!Number.isFinite(value) || value < 0) return;
    // Canonical INP can decrease as the interaction population grows.
    // The library owns percentile/session-window math; keep its latest value.
    readings.set(metric, value);
  };

  const flush = () => {
    if (!sampled) return;
    for (const [metric, value] of readings) {
      if (sent.get(metric) === value) continue;
      sent.set(metric, value);
      try {
        options.send({
          version: 2,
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

/** Canonical web-vitals calculations, pinned in the lockfile. No DOM selectors,
 * interaction IDs, URLs or device models are transmitted. The return value
 * disables delivery; the library is installed once for the document lifetime.
 */
export function attachWebVitals(
  reporter: RumReporter,
  vitals: Pick<typeof import("web-vitals"), "onCLS" | "onINP" | "onLCP"> = {
    onCLS,
    onINP,
    onLCP,
  },
): () => void {
  let active = true;
  for (const [metric, subscribe] of [
    ["cls", vitals.onCLS],
    ["inp", vitals.onINP],
    ["lcp", vitals.onLCP],
  ] as const) {
    try {
      subscribe(
        (result) => {
          if (active) reporter.record(metric, result.value);
        },
        { reportAllChanges: true },
      );
    } catch {
      /* Unsupported APIs cannot prevent opening the application. */
    }
  }
  return () => {
    active = false;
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
export function armRum(
  send: RumSender,
  env?: ImportMetaEnv,
  vitals?: Parameters<typeof attachWebVitals>[1],
): void {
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
  const createReporter = () =>
    createRumReporter({
      send,
      sampleRate: rate,
      route: routeClassOf(window.location.pathname),
      connection: connectionClass(nav),
      device: deviceClass(nav),
    });
  let reporter = createReporter();
  attachWebVitals(
    {
      record: (metric, value) => reporter.record(metric, value),
      flush: () => reporter.flush(),
    },
    vitals,
  );

  // Let the library finish processing buffered entries before sending a checkpoint.
  const flush = () => queueMicrotask(() => reporter.flush());
  window.addEventListener("pagehide", flush);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) reporter = createReporter();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}
