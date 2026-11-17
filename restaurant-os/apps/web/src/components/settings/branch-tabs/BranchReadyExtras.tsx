/*
 * A instancia PADRAO do i18next, e nao `../../../i18n`: o painel inicializa
 * exatamente essa instancia, entao registrar nela e o mesmo que registrar no
 * catalogo (a tecnica de `features/tudo/tudo-locale.ts`).
 */
import i18n from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ptBR from "../../../i18n/locales/parts/pt-BR.settingsReady";
import enUS from "../../../i18n/locales/parts/en-US.settingsReady";

/**
 * PRONTO DO PEDIDO: O QUE NAO CABE NA ROTA (15/11/2026).
 *
 * A rota de Configuracoes mora a poucos bytes do teto de script. Na parte
 * `pt-BR.settings` ficam so os rotulos dos 3 campos, as opcoes, a descricao
 * de cada um e os 5 textos da tarefa. Tudo o que so a tarefa "Pronto do
 * pedido" desenha chega aqui, num pedaco proprio pedido por `import()`
 * (`ReadyPiece`, em `BranchScenario.tsx`), com o proprio texto importado de
 * forma ESTATICA: quando o pedaco chega, o texto chegou com ele e o registro
 * roda antes do primeiro render. Nunca chave crua.
 *
 * Cada pedaco (`slot`) mora no seu lugar do formulario, e os campos continuam
 * no `BranchTaskPanel`: sem este pedaco (rede, deploy novo) a tarefa ainda
 * salva os 3 campos, so sem as notas e a cena.
 *
 * No celular a tarefa vira 4 partes (Escolha, Tempo, Balcao e aviso, Efeito):
 * o `slot="parts"` desenha a troca, e o CSS esconde o resto por `data-part`,
 * sem medir tamanho por JS. Sem o pedaco, nenhuma parte some.
 *
 * Nada aqui grava, chama a rede ou muda pedido: a cena e um exemplo local.
 */
i18n.addResourceBundle("pt-BR", "translation", ptBR, true, true);
i18n.addResourceBundle("en-US", "translation", enUS, true, true);

export type ReadyPart = "who" | "time" | "more" | "scene";
export type ReadySlot =
  "parts" | "hint" | "early" | "time" | "counter" | "alert" | "scene";
export type BranchReadyExtrasProps = {
  slot: ReadySlot;
  /** Os valores da filial com o rascunho da tarefa por cima. */
  values?: Readonly<Record<string, unknown>>;
  /** `slot="hint"`: o valor do cartao e o id que o radio cita. */
  option?: string;
  hintId?: string;
  /** `slot="parts"`: a parte aberta no celular. */
  part?: ReadyPart | null;
  onPart?: (part: ReadyPart) => void;
  /** So com `branch.manage`: sem ela o tempo de preparo fica so lido. */
  onOpenStorefront?: () => void;
};

const PARTS: readonly ReadyPart[] = ["who", "time", "more", "scene"];
/** A hora de entrada do pedido de exemplo (19:00), em minutos do dia. */
const EXAMPLE_START = 19 * 60;
const SCENE_STEP_MS = 2400;

function wholeMinutes(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

/**
 * O tempo de preparo da Loja (o "40 a 60") e os minutos de rua da entrega.
 * Ausente (API antiga) ou incoerente: `null`, e quem desenha pede conferencia.
 */
function readyPrep(values: Readonly<Record<string, unknown>> = {}) {
  const min = wholeMinutes(values.publicStorePrepMinutesMin);
  const max = wholeMinutes(values.publicStorePrepMinutesMax);
  if (min === null || max === null || max < min) return null;
  return { min, max, extra: wholeMinutes(values.publicDeliveryExtraMinutes) };
}

/** "19:40": a hora do exemplo `minutes` depois da entrada. */
function exampleTime(minutes: number) {
  const total = EXAMPLE_START + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Os 3 momentos da cena: antes, "deve estar pronto" e o prazo da loja. */
function sceneMoments(min: number, max: number): [number, number, number] {
  return [Math.max(0, min - Math.min(10, Math.ceil(min / 2))), min, max];
}

export default function BranchReadyExtras(props: BranchReadyExtrasProps) {
  switch (props.slot) {
    case "parts":
      return <ReadyParts part={props.part ?? null} onPart={props.onPart} />;
    case "hint":
      return <ReadyHint option={props.option} id={props.hintId} />;
    case "early":
      return <ReadyEarly />;
    case "time":
      return (
        <ReadyTime
          values={props.values}
          onOpenStorefront={props.onOpenStorefront}
        />
      );
    case "counter":
      return <ReadyCounter />;
    case "alert":
      return <ReadyWho />;
    case "scene":
      return <ReadyScene values={props.values} />;
  }
}

function ReadyParts({
  part,
  onPart,
}: {
  part: ReadyPart | null;
  onPart?: (part: ReadyPart) => void;
}) {
  const { t } = useTranslation();
  // A troca existe: so agora o CSS pode esconder as outras partes.
  useEffect(() => {
    if (!part) onPart?.("who");
  }, [part, onPart]);
  const labels: Record<ReadyPart, string> = {
    who: t("settingsReady.parts.who"),
    time: t("settingsReady.parts.time"),
    more: t("settingsReady.parts.more"),
    scene: t("settingsReady.parts.scene"),
  };
  return (
    <div
      className="gbr-ready-parts"
      role="group"
      aria-label={t("settingsReady.parts.label")}
    >
      {PARTS.map((id) => (
        <button
          key={id}
          type="button"
          className="gbr-ready-part"
          aria-pressed={(part ?? "who") === id}
          onClick={() => onPart?.(id)}
        >
          {labels[id]}
        </button>
      ))}
    </div>
  );
}

function ReadyHint({ option, id }: { option?: string; id?: string }) {
  const { t } = useTranslation();
  if (option !== "KITCHEN_SCREEN" && option !== "TIME_CONFIRM") return null;
  return (
    <>
      <small className="gbr-choice__hint" id={id}>
        {t(`settingsReady.cards.${option}`)}
      </small>
      {option === "KITCHEN_SCREEN" ? (
        <span className="gbr-choice__tag">
          {t("settingsReady.cards.today")}
        </span>
      ) : null}
    </>
  );
}

function ReadyEarly() {
  const { t } = useTranslation();
  return <p className="gbr-muted gbr-ready-note">{t("settingsReady.early")}</p>;
}

function StorefrontLink({ onOpen }: { onOpen?: () => void }) {
  const { t } = useTranslation();
  if (!onOpen) return null;
  return (
    <>
      {" · "}
      <button type="button" className="gbr-ready-link" onClick={onOpen}>
        {t("settingsReady.time.change")}
      </button>
    </>
  );
}

function ReadyTime({
  values,
  onOpenStorefront,
}: {
  values?: Readonly<Record<string, unknown>>;
  onOpenStorefront?: () => void;
}) {
  const { t } = useTranslation();
  const prep = readyPrep(values);
  // A Loja aceita minimo = maximo (1/1, 240/240): a faixa de um valor so diz
  // "1 min", nunca "1 a 1 min" (H3b-5, 16/11/2026). A nota usa o plural do
  // i18next (`count` e o minimo): com 1, "com 1 min", nunca "aos 1".
  const same = prep !== null && prep.min === prep.max;
  const range = (min: number, max: number) =>
    same
      ? t("settingsReady.time.rangeSame", { min })
      : t("settingsReady.time.range", { min, max });
  return (
    <section
      className="gbr-ready-time"
      data-part="time"
      aria-label={t("settingsReady.time.title")}
    >
      <p className="gbr-ready-label">{t("settingsReady.time.title")}</p>
      {prep ? (
        <>
          <p className="gbr-ready-fact">
            {same
              ? t("settingsReady.time.factSame", { min: prep.min })
              : t("settingsReady.time.fact", { min: prep.min, max: prep.max })}
            <StorefrontLink onOpen={onOpenStorefront} />
          </p>
          <div className="gbr-ready-range">
            <div>
              <small>{t("settingsReady.time.kitchen")}</small>
              <b>{range(prep.min, prep.max)}</b>
            </div>
            {prep.extra !== null ? (
              <div>
                <small>{t("settingsReady.time.customer")}</small>
                <b>{range(prep.min + prep.extra, prep.max + prep.extra)}</b>
              </div>
            ) : null}
          </div>
          <p className="gbr-muted gbr-ready-note">
            {same
              ? t("settingsReady.time.noteSame", { count: prep.min })
              : t("settingsReady.time.note", {
                  count: prep.min,
                  max: prep.max,
                })}
            {prep.extra === null
              ? null
              : same
                ? ` ${t("settingsReady.time.deliverySame", {
                    from: prep.min + prep.extra,
                    extra: prep.extra,
                  })}`
                : ` ${t("settingsReady.time.delivery", {
                    from: prep.min + prep.extra,
                    to: prep.max + prep.extra,
                    extra: prep.extra,
                  })}`}
          </p>
        </>
      ) : (
        <p className="gbr-ready-fact" role="status">
          {t("settingsReady.time.missing")}
          <StorefrontLink onOpen={onOpenStorefront} />
        </p>
      )}
    </section>
  );
}

function ReadyCounter() {
  const { t } = useTranslation();
  return (
    <ul className="gbr-ready-facts">
      <li>{t("settingsReady.counter.always")}</li>
      <li>{t("settingsReady.counter.table")}</li>
      <li>{t("settingsReady.counter.bar")}</li>
    </ul>
  );
}

function ReadyWho() {
  const { t } = useTranslation();
  return <p className="gbr-muted gbr-ready-note">{t("settingsReady.who")}</p>;
}

/**
 * A CENA (o "Efeito dos ajustes"), viva com os numeros da filial: uma regua
 * "Entrou 19:00 -> Deve estar pronto 19:40 -> Prazo da loja 20:00" e um
 * cartao de exemplo que muda com a escolha. Sem tela, ele sobe aos 40 com
 * "Confirmar pronto"; com tela, mostra so o selo aos 40 e ganha o botao no
 * prazo, com "A cozinha ainda nao marcou". Os 3 momentos giram sozinhos a
 * cada 2,4 s (menos com movimento reduzido) ate a pessoa escolher um.
 */
function ReadyScene({
  values = {},
}: {
  values?: Readonly<Record<string, unknown>>;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(1);
  const [auto, setAuto] = useState(() => !reducedMotion());
  useEffect(() => {
    if (!auto) return undefined;
    const id = window.setInterval(
      () => setIndex((current) => (current + 1) % 3),
      SCENE_STEP_MS,
    );
    return () => window.clearInterval(id);
  }, [auto]);
  const prep = readyPrep(values);
  if (!prep)
    return (
      <p className="bex-invalid" role="status">
        {t("settingsReady.time.missing")}
      </p>
    );
  const moments = sceneMoments(prep.min, prep.max);
  const at = moments[index];
  const phase = at < prep.min ? "fire" : at < prep.max ? "due" : "late";
  const kitchen = values.readyAuthority !== "TIME_CONFIRM";
  const progress =
    prep.min > 0 ? Math.min(100, Math.round((at / prep.min) * 100)) : 100;
  const rises = phase === "late" || (phase === "due" && !kitchen);
  const seal =
    phase === "fire"
      ? t("settingsReady.scene.fire", { minutes: prep.min - at })
      : phase === "due"
        ? t("settingsReady.scene.sealDue")
        : t("settingsReady.scene.sealLate");
  const note =
    phase === "fire"
      ? t("settingsReady.scene.before", { min: prep.min })
      : phase === "due"
        ? kitchen
          ? t("settingsReady.scene.dueKitchen", { min: prep.min })
          : t("settingsReady.scene.dueTime", { min: prep.min })
        : kitchen
          ? t("settingsReady.scene.lateKitchen")
          : t("settingsReady.scene.lateTime");
  const alert = ["AFTER_5", "AFTER_10", "OFF"].includes(
    String(values.readyOverdueAlert),
  )
    ? String(values.readyOverdueAlert)
    : "AT_DEADLINE";
  return (
    <div className="bex-ready" data-phase={phase}>
      <ol
        className="bex-ready-ruler"
        aria-label={t("settingsReady.scene.ruler")}
      >
        <li data-on={phase === "fire" ? "true" : undefined}>
          <span>{t("settingsReady.scene.entered")}</span>
          <b>{exampleTime(0)}</b>
        </li>
        <li data-on={phase === "due" ? "true" : undefined}>
          <span>{t("settingsReady.scene.due")}</span>
          <b>{exampleTime(prep.min)}</b>
        </li>
        <li data-on={phase === "late" ? "true" : undefined}>
          <span>{t("settingsReady.scene.deadline")}</span>
          <b>{exampleTime(prep.max)}</b>
        </li>
      </ol>
      <div
        className="bex-ready-chips"
        role="group"
        aria-label={t("settingsReady.scene.moments")}
      >
        {moments.map((moment, position) => (
          <button
            key={position}
            type="button"
            className="bex-ready-chip"
            aria-pressed={index === position}
            onClick={() => {
              setAuto(false);
              setIndex(position);
            }}
          >
            {t("settingsReady.scene.at", { time: exampleTime(moment) })}
          </button>
        ))}
        <button
          type="button"
          className="bex-ready-chip"
          onClick={() => setAuto(!auto)}
        >
          {auto
            ? t("settingsReady.scene.pause")
            : t("settingsReady.scene.play")}
        </button>
      </div>
      <div
        className="bex-ready-card"
        data-phase={phase}
        data-mode={kitchen ? "kitchen" : "time"}
        data-rise={rises ? "true" : undefined}
      >
        <div className="bex-ready-card__head">
          <strong>{t("settingsReady.scene.order")}</strong>
          <small>{t("settingsReady.scene.kind")}</small>
        </div>
        <span className="bex-ready-seal">{seal}</span>
        <span className="bex-ready-track" aria-hidden="true">
          <i style={{ width: `${progress}%` }} />
        </span>
        {phase === "late" && kitchen ? (
          <span className="bex-ready-pending">
            {t("settingsReady.scene.kitchenPending")}
          </span>
        ) : null}
        {rises ? (
          <span
            className="bex-ready-btn"
            data-tone={kitchen ? "soft" : "primary"}
          >
            {t("settingsReady.scene.confirm")}
          </span>
        ) : null}
      </div>
      <p className="bex-ready-note" aria-live={auto ? "off" : "polite"}>
        {note}
      </p>
      <p className="bex-note">
        {values.enableOperationalAlerts === false
          ? t("settingsReady.scene.alertsOff")
          : t(`settingsReady.scene.alert.${alert}`)}
      </p>
    </div>
  );
}
