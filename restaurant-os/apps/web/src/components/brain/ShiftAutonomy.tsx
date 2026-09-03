import { useTranslation } from "react-i18next";
import {
  CircleSlash,
  Eye,
  Hand,
  Lightbulb,
  MoonStar,
  OctagonX,
  RotateCcw,
  ShieldCheck,
  Zap,
} from "lucide-react";
import type {
  AutonomyLadder,
  AutonomyLevel,
  AutopilotGovernance,
  InitiativeState,
} from "../../lib/api";
import {
  useEffectiveFeatureFlags,
} from "../../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
import { Button, Toggle } from "../../ui/components";
import { formatDateTime } from "../../ui/formatters";
import { Initiative } from "./Initiative";
import type { Translator } from "./shift-command-model";

/**
 * AUTONOMIA EM QUATRO NIVEIS.
 *
 * A tela antiga misturava, num unico modal, o alerta ("quando me interromper"),
 * o horario silencioso, a importancia minima, as categorias mudas e o piloto
 * automatico. Cinco assuntos com uma pergunta em comum e nenhuma resposta
 * clara: "o que essa coisa pode fazer sem me perguntar?"
 *
 * Aqui a pergunta e respondida em uma escala unica de quatro degraus, por area:
 *
 *   0 Observar   — so registra.
 *   1 Recomendar — sugere, nao prepara nada.
 *   2 Preparar   — monta a acao e espera aprovacao.
 *   3 Executar   — acoes reversiveis e ja autorizadas seguem sozinhas.
 *
 * O SERVIDOR tem cinco degraus (observe/suggest/assist/confirm/auto), porque
 * `assist` e `confirm` sao dois jeitos de esperar a mesma aprovacao humana. A
 * tela nao repassa essa distincao: ela nao muda nada para quem decide.
 *
 * O nivel e CONQUISTADO pelo historico (a escada por merito, no servidor) — a
 * pessoa nao arrasta um controle deslizante ate "executar". O que a pessoa
 * controla e a CHAVE: mesmo com merito para executar, sem a chave ligada a acao
 * para em "Preparar". Por isso as duas coisas aparecem lado a lado, com o texto
 * dizendo qual delas esta segurando a acao.
 */

type UiLevel = 0 | 1 | 2 | 3;

/** observe→0, suggest→1, assist/confirm→2, auto→3. */
function toUiLevel(level: AutonomyLevel): UiLevel {
  switch (level) {
    case "observe":
      return 0;
    case "suggest":
      return 1;
    case "auto":
      return 3;
    default:
      return 2;
  }
}

const LEVEL_ICON = [Eye, Lightbulb, Hand, Zap] as const;

function levelName(
  t: Translator,
  level: UiLevel,
) {
  return [
    t("shift.autonomy.level.observe"),
    t("shift.autonomy.level.suggest"),
    t("shift.autonomy.level.prepare"),
    t("shift.autonomy.level.execute"),
  ][level];
}

function levelMeaning(
  t: Translator,
  level: UiLevel,
) {
  return [
    t("shift.autonomy.meaning.observe"),
    t("shift.autonomy.meaning.suggest"),
    t("shift.autonomy.meaning.prepare"),
    t("shift.autonomy.meaning.execute"),
  ][level];
}

export function ShiftAutonomy({
  autonomy,
  autopilot,
  initiative,
  canManage,
  busy,
  error,
  onToggle,
  onEmergencyStop,
  onResume,
  onOpenAudit,
  initiativeBusy,
  canManageInitiative,
  onInitiativeConfig,
}: {
  autonomy: AutonomyLadder | null;
  autopilot: AutopilotGovernance | null;
  initiative: InitiativeState | null;
  canManage: boolean;
  busy: boolean;
  error: string | null;
  onToggle: (actionKey: string, enabled: boolean) => void;
  onEmergencyStop: () => void;
  onResume: () => void;
  onOpenAudit: () => void;
  initiativeBusy: boolean;
  canManageInitiative: boolean;
  onInitiativeConfig?: (patch: Partial<InitiativeState["config"]>) => void;
}) {
  const { t } = useTranslation();
  const stopped = autopilot?.emergencyStopped ?? false;

  /*
   * O TETO DE RELEASE, DITO A QUEM TEM PERMISSAO.
   *
   * `AI_MODE` em producao para em `read-only` (BLK-AI-MODES-001): a IA observa
   * e recomenda, mas nenhuma acao segue sozinha — e quem segura e o servidor.
   * Ate 03/09/2026 a unica frase de "so leitura" desta tela era disparada por
   * PERMISSAO (`!canManage`); o gerente com permissao via as chaves como se
   * pudessem agir e descobria o teto pela recusa. A resposta antiga da API,
   * sem o mapa de capacidades, NUNCA vira aviso: so o servidor afirma o modo.
   */
  const flags = useEffectiveFeatureFlags();
  const aiModeCeiling =
    releaseCapabilityQueryPolicy(flags, "AI_MODE", ["autonomous"]) ===
    "unavailable"
      ? flags.releaseCapabilities.AI_MODE
      : null;

  /*
   * A LISTA E A UNIAO DAS DUAS FONTES.
   *
   * A escada por merito conhece acoes que ainda nao chegaram ao piloto
   * automatico, e o piloto conhece acoes que a escada ainda nao pontuou. Listar
   * so uma das duas esconde metade das areas de quem esta tentando entender o
   * que a Sinapse pode fazer.
   */
  const keys = [
    ...new Set([
      ...(autonomy?.rungs ?? []).map((rung) => rung.actionKey),
      ...(autopilot?.actions ?? []).map((action) => action.actionKey),
    ]),
  ];

  const areas = keys.map((key) => {
    const rung =
      autonomy?.rungs?.find((item) => item.actionKey === key) ?? null;
    const gov =
      autopilot?.actions?.find((item) => item.actionKey === key) ?? null;
    const earned = rung ? toUiLevel(rung.level) : 1;
    // A chave desligada segura em "Preparar" mesmo com merito de executar.
    const effective: UiLevel =
      earned === 3 && !(gov?.enabled ?? false) ? 2 : earned;
    return {
      key,
      label: rung?.label ?? gov?.label ?? key,
      earned,
      effective,
      gov,
      rung,
    };
  });

  return (
    <div className="cmd-autonomy">
      {/* ---------- parada geral ---------- */}
      <section
        className={`cmd-auto-kill${stopped ? " is-stopped" : ""}`}
        aria-labelledby="cmd-auto-kill-title"
      >
        <div>
          <strong id="cmd-auto-kill-title">
            {stopped
              ? t("shift.autonomy.stopped")
              : t("shift.autonomy.running")}
          </strong>
          <p>
            {stopped
              ? t("shift.autonomy.stoppedBody", {
                  time: autopilot?.emergencyStoppedAt
                    ? formatDateTime(autopilot.emergencyStoppedAt)
                    : "—",
                })
              : t("shift.autonomy.runningBody")}
          </p>
          {(autopilot?.inFlightExecutions ?? 0) > 0 && (
            <p className="cmd-auto-inflight">
              {t("shift.autonomy.inFlight", {
                count: autopilot?.inFlightExecutions ?? 0,
              })}
            </p>
          )}
        </div>
        {stopped ? (
          <Button
            variant="primary"
            icon={<RotateCcw size={15} />}
            disabled={!canManage || busy}
            onClick={onResume}
          >
            {t("shift.autonomy.resume")}
          </Button>
        ) : (
          <Button
            variant="danger"
            icon={<OctagonX size={15} />}
            disabled={!canManage || busy}
            onClick={onEmergencyStop}
          >
            {t("shift.autonomy.stop")}
          </Button>
        )}
      </section>

      {error && (
        <p className="cmd-inline-error" role="alert">
          {error}
        </p>
      )}

      {!canManage && (
        <p className="cmd-auto-readonly">
          <ShieldCheck size={15} aria-hidden="true" />
          {t("shift.autonomy.readOnly")}
        </p>
      )}

      {canManage && aiModeCeiling && (
        <p className="cmd-auto-readonly" role="status" data-ai-mode={aiModeCeiling}>
          <ShieldCheck size={15} aria-hidden="true" />
          {aiModeCeiling === "off"
            ? t("shift.autonomy.ceiling.off")
            : aiModeCeiling === "shadow"
              ? t("shift.autonomy.ceiling.shadow")
              : t("shift.autonomy.ceiling.readOnly")}
        </p>
      )}

      {/* ---------- a escala, explicada uma vez ---------- */}
      <ol className="cmd-auto-scale" aria-label={t("shift.autonomy.scaleAria")}>
        {([0, 1, 2, 3] as UiLevel[]).map((level) => {
          const Icon = LEVEL_ICON[level];
          return (
            <li key={level}>
              <span aria-hidden="true">
                <Icon size={15} />
              </span>
              <div>
                <strong>{levelName(t, level)}</strong>
                <small>{levelMeaning(t, level)}</small>
              </div>
            </li>
          );
        })}
      </ol>

      {/* ---------- por area ---------- */}
      {areas.length > 0 ? (
        <ul className="cmd-auto-areas">
          {areas.map((area) => {
            const Icon = LEVEL_ICON[area.effective];
            const heldBySwitch = area.earned === 3 && area.effective === 2;
            return (
              <li key={area.key} data-level={area.effective}>
                <div className="cmd-auto-area-head">
                  <span className="cmd-auto-area-badge" aria-hidden="true">
                    <Icon size={14} />
                  </span>
                  <div>
                    <strong>{area.label}</strong>
                    <small>
                      {levelName(t, area.effective)}
                      {" · "}
                      {levelMeaning(t, area.effective)}
                    </small>
                  </div>
                  {area.gov && (
                    <Toggle
                      checked={area.gov.enabled}
                      disabled={
                        !canManage || busy || !area.gov.eligible || stopped
                      }
                      onChange={(next) => onToggle(area.key, next)}
                      label={t("shift.autonomy.toggleLabel")}
                    />
                  )}
                </div>

                {/* Por que esta area esta neste degrau, em uma frase. */}
                <p className="cmd-auto-why">
                  {heldBySwitch
                    ? t("shift.autonomy.heldBySwitch")
                    : area.gov && !area.gov.eligible
                      ? t("shift.autonomy.needsHistory", {
                          missing: Math.max(
                            0,
                            area.gov.minManual - area.gov.manualApplied,
                          ),
                          done: area.gov.manualApplied,
                          needed: area.gov.minManual,
                        })
                      : (area.rung?.reason ?? t("shift.autonomy.noReason"))}
                </p>

                {(area.rung?.blockers?.length ?? 0) > 0 && (
                  <ul className="cmd-auto-blockers">
                    {area.rung?.blockers.slice(0, 3).map((blocker) => (
                      <li key={blocker}>
                        <CircleSlash size={13} aria-hidden="true" />
                        {blocker}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cmd-auto-empty">{t("shift.autonomy.emptyAreas")}</p>
      )}

      {/* ---------- quando a Sinapse pode interromper ---------- */}
      {/*
        Duas perguntas diferentes moram nesta gaveta, e a separacao e o ponto:
        acima, o que a Sinapse pode FAZER sozinha; aqui, quando ela pode
        INTERROMPER uma pessoa. No modal antigo as duas se misturavam numa lista
        de campos, e nao dava para responder nem uma nem outra.

        O painel de baixo e o `Initiative` de sempre — controles que ja
        funcionam, ja tem traducao e ja sao guardados por permissao. Reescrever
        aquilo aqui so criaria uma segunda versao para divergir da primeira.
      */}
      {initiative && (
        <section
          className="cmd-auto-quiet"
          aria-labelledby="cmd-auto-quiet-title"
        >
          <strong id="cmd-auto-quiet-title">
            <MoonStar size={15} aria-hidden="true" />
            {t("shift.autonomy.interrupt")}
          </strong>
          <Initiative
            data={initiative}
            busy={initiativeBusy}
            canManage={canManageInitiative}
            onConfig={onInitiativeConfig}
          />
        </section>
      )}

      {/* ---------- ultimas mudancas ---------- */}
      {(autonomy?.transitions?.length ?? 0) > 0 && (
        <section
          className="cmd-auto-history"
          aria-labelledby="cmd-auto-history-title"
        >
          <strong id="cmd-auto-history-title">
            {t("shift.autonomy.history")}
          </strong>
          <ul>
            {autonomy?.transitions.slice(0, 5).map((transition) => (
              <li key={`${transition.at}:${transition.actionKey}`}>
                <time dateTime={transition.at}>
                  {formatDateTime(transition.at)}
                </time>
                <span>
                  {t("shift.autonomy.transition", {
                    label: transition.label,
                    from: levelName(t, toUiLevel(transition.from)),
                    to: levelName(t, toUiLevel(transition.to)),
                  })}
                </span>
                <small>{transition.reason}</small>
              </li>
            ))}
          </ul>
          {/*
            QUEM alterou nao viaja neste contrato — so QUANDO e POR QUE. Em vez
            de inventar um nome, a tela manda para onde o autor existe de fato.
          */}
          <button type="button" className="cmd-link" onClick={onOpenAudit}>
            {t("shift.autonomy.whoChanged")}
          </button>
        </section>
      )}
    </div>
  );
}
