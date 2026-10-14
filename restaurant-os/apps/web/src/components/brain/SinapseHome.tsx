import { forwardRef } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, CircleHelp, Flame, ShieldCheck, Zap } from "lucide-react";
import { RollingNumber } from "../../ui/components/RollingNumber";
import { SinapseMascot } from "./SinapseMascot";
import { SINAPSE_MASCOT_ACTIVE } from "./sinapse-mascot-contract";
import { SinapseOrb, type OrbState } from "./SinapseOrb";
import type { HomeNudge, SinapseHome as HomeModel } from "./sinapse-home-model";

/*
 * O INICIO DA SINAPSE: pouca coisa, e cada uma verdadeira.
 *
 * A esfera grande, a saudacao, o pulso do turno numa linha so e, embaixo do
 * campo, no maximo tres sugestoes. Os numeros do pulso rolam so quando mudam
 * (RollingNumber) e so aparecem quando a consulta foi lida; as sugestoes sao
 * as prioridades reais do turno ou, sem elas, as perguntas da fase.
 *
 * A esfera e um `ref`: quando a primeira pergunta sai, ela viaja daqui ate o
 * lado da resposta (BrainChat mede antes e depois).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export const SinapseHero = forwardRef<
  HTMLSpanElement,
  {
    home: HomeModel | null;
    name: string | null;
    orbState: OrbState;
  }
>(function SinapseHero({ home, name, orbState }, orbRef) {
  const { t } = useTranslation();
  const part = home?.dayPart ?? "afternoon";
  return (
    <section
      className="bchat-hero"
      aria-labelledby="sinapse-greeting"
      data-sinapse-mascot-zone=""
    >
      {SINAPSE_MASCOT_ACTIVE ? (
        // O mascote ocupa o lugar e o `ref` da esfera: mesma caixa, mesma viagem.
        <SinapseMascot
          ref={orbRef}
          variant="hero"
          status={orbState === "listening" ? "focused" : "idle"}
          paused={orbState === "still"}
          greet
        />
      ) : (
        <SinapseOrb ref={orbRef} state={orbState} size="hero" />
      )}
      <h2 id="sinapse-greeting" className="bchat-greeting">
        {t(`brain.sinapse.greeting.${part}`)}
        {name ? (
          <>
            , <em>{name}.</em>
          </>
        ) : (
          "."
        )}
      </h2>
      <p className="bchat-hero-question">
        {t(`brain.sinapse.homeQuestion.${home?.phase ?? "live"}`)}
      </p>
      {home && <PulseLine home={home} />}
    </section>
  );
});

function PulseLine({ home }: { home: HomeModel }) {
  const { t } = useTranslation();
  if (home.reading === "forbidden") return null;
  if (home.reading !== "ready") {
    return (
      <p className="bchat-pulse is-reading">
        <span className="bchat-pulse-dot" aria-hidden="true" />
        {home.reading === "loading"
          ? t("brain.sinapse.pulse.reading")
          : t("brain.sinapse.pulse.unavailable")}
      </p>
    );
  }
  return (
    <p className="bchat-pulse" data-health={home.health}>
      <span className="bchat-pulse-dot" aria-hidden="true" />
      <span className="bchat-pulse-phase">{home.phaseLabel}</span>
      {home.pulse.map((item) => (
        <span
          key={item.key}
          className={`bchat-pulse-item is-${item.tone}`}
          data-pulse={item.key}
        >
          <span className="bchat-pulse-sep" aria-hidden="true" />
          {item.key === "revenue" && (
            <>
              <RollingNumber value={item.value} className="bchat-pulse-value" />{" "}
              {t("brain.sinapse.pulse.revenue")}
            </>
          )}
          {(item.key === "salon" || item.key === "kitchen") && (
            <>
              {t(`brain.sinapse.pulse.${item.key}`)}{" "}
              <RollingNumber value={item.value} className="bchat-pulse-value" />
            </>
          )}
          {item.key === "waiting" &&
            t("brain.sinapse.pulse.waiting", { count: Number(item.value) })}
        </span>
      ))}
    </p>
  );
}

const NUDGE_ICON = {
  critical: Flame,
  warning: Zap,
  neutral: ShieldCheck,
  ask: CircleHelp,
} as const;

export function SinapseNudges({
  home,
  disabled,
  canUseWeb,
  onAsk,
}: {
  home: HomeModel | null;
  disabled: boolean;
  canUseWeb: boolean;
  onAsk: (question: string) => void;
}) {
  const { t } = useTranslation();
  const nudges: readonly HomeNudge[] = home?.nudges ?? [];
  return (
    <div className="bchat-below">
      {nudges.length > 0 && (
        <section
          className="bchat-nudges"
          aria-label={t("brain.sinapse.nudgesAria")}
        >
          <ul className="bchat-nudge-list">
            {nudges.map((nudge, index) => {
              const Icon = NUDGE_ICON[nudge.tone];
              return (
                <li
                  key={nudge.id}
                  style={{ "--bchat-i": index } as React.CSSProperties}
                >
                  <button
                    type="button"
                    className={`bchat-nudge is-${nudge.tone}`}
                    disabled={disabled}
                    onClick={() => onAsk(nudge.question)}
                  >
                    <span className="bchat-nudge-kicker">
                      <span className="bchat-nudge-icon" aria-hidden="true">
                        <Icon size={14} />
                      </span>
                      <span className="bchat-nudge-label">{nudge.kicker}</span>
                    </span>
                    <span className="bchat-nudge-text">{nudge.text}</span>
                    <ArrowRight
                      className="bchat-nudge-go"
                      size={16}
                      aria-hidden="true"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <p className="bchat-trust">
        <ShieldCheck size={14} aria-hidden="true" />
        {canUseWeb ? t("brain.sinapse.trust") : t("brain.sinapse.trustNoWeb")}
      </p>
    </div>
  );
}
