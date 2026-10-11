import { useTranslation } from "react-i18next";
import { Check, Globe, X } from "lucide-react";
import type { ChatProgressStep } from "../../lib/api";
import { isWebStep, stepLabelKey } from "./sinapse-chat-model";

/*
 * OS PASSOS DA SINAPSE, AO VIVO.
 *
 * Cada linha e uma chamada real do servidor (pensar, ler o cardapio,
 * pesquisar na web, escrever), lida de `/assistant/chat/requests/:id/progress`
 * enquanto a resposta nao chega. Nada aqui e animacao de espera: o passo so
 * aparece quando o servidor o comecou, e o check so salta quando ele terminou.
 * A pesquisa na web ganha o azul (a informacao vem de fora e tera fonte).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export function SinapseSteps({
  steps,
  deepThinking,
  leaving = false,
  id,
}: {
  steps: readonly ChatProgressStep[];
  deepThinking: boolean;
  leaving?: boolean;
  id?: string;
}) {
  const { t } = useTranslation();
  return (
    <ol
      id={id}
      className={`bchat-steps${leaving ? " is-leaving" : ""}`}
      aria-label={t("brain.sinapse.stepsAria")}
    >
      {steps.map((step) => {
        const web = isWebStep(step);
        return (
          <li
            key={step.key}
            className={`bchat-step is-${step.state}${web ? " is-web" : ""}`}
          >
            <span className="bchat-step-node" aria-hidden="true">
              <span className="bchat-step-mark">
                {step.state === "failed" ? (
                  <X size={10} strokeWidth={3} />
                ) : (
                  <Check size={10} strokeWidth={3} />
                )}
              </span>
            </span>
            <span className="bchat-step-label">
              {t(stepLabelKey(step, deepThinking))}
            </span>
            {step.detail && (
              <span className="bchat-step-detail">
                {web && <Globe size={12} aria-hidden="true" />}
                {step.detail}
              </span>
            )}
            <span className="sr-only">
              {t(`brain.sinapse.stepState.${step.state}`)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
