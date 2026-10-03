import { useId } from "react";
import { useTranslation } from "react-i18next";
import { LoaderCircle, Megaphone, ShieldUser } from "lucide-react";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import { defenseOn } from "../signals";

/*
 * A FAIXA DE BAIXO DO INICIO: o Aviso do dia (A13, o MESMO campo do painel
 * Aparencia › Aviso do dia) e o atalho do Modo defensivo (X1).
 *
 * O aviso grava como todo campo simples da aba: rascunho ao digitar (a previa
 * ja mostra), gravacao ao sair do campo ou no Enter, e o estado ("Salvando…",
 * "Salvo", o erro) mora ao lado do rotulo — nunca num aviso flutuante.
 *
 * O Modo defensivo nao e estado gravado: e o conjunto conservador dos tetos.
 * O botao leva ao painel Protecao, onde aplicar e voltar (com o retrato dos
 * freios anteriores) ja moram — a aba nao tem duas portas para o mesmo gesto.
 */
const NOTICE_MAX = 200;

export function NoticeStrip() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const inputId = useId();
  const value = engine.view.notice ?? "";
  const state = engine.states.notice;
  const defense = defenseOn(engine.data);
  const disabled = !engine.canManage || engine.transitionBlocked;
  return (
    <div className="sfx-strip" data-tile="notice">
      <span className="sfx-tile__ic sfx-strip__ic" aria-hidden="true">
        <Megaphone size={18} />
      </span>
      <div className="sfx-strip__lbl">
        <label htmlFor={inputId}>{t("storefrontV5.home.notice.label")}</label>
        {state ? (
          <small
            className={`sfx-st sfx-st--${state.state}`}
            role={state.state === "error" ? "alert" : undefined}
          >
            {state.state === "saving" ? (
              <LoaderCircle className="sfx-spin" size={12} aria-hidden="true" />
            ) : null}
            {state.message ?? t(`storefrontV5.${state.state}`)}
          </small>
        ) : null}
      </div>
      <input
        id={inputId}
        className="sfx-strip__input"
        type="text"
        maxLength={NOTICE_MAX}
        value={value}
        disabled={disabled}
        placeholder={t("storefrontV5.home.notice.placeholder")}
        aria-invalid={state?.state === "error" || undefined}
        onChange={(event) => engine.onDraft({ notice: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        onBlur={() => {
          void engine.onCommit({ notice: value.trim() || null });
        }}
      />
      <span className="sfx-strip__sep" aria-hidden="true" />
      {defense ? (
        <div className="sfx-strip__defense">
          <span className="sfx-pill sfx-pill--warn">
            <ShieldUser size={14} aria-hidden="true" />
            {t("storefrontV5.home.defense.on")}
          </span>
          <button
            type="button"
            className="sfx-btn"
            onClick={() => shell.openPanel("protecao", "modo")}
          >
            {t("storefrontV5.home.defense.review")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="sfx-btn sfx-strip__shield"
          title={t("storefrontV5.home.defense.why")}
          onClick={() => shell.openPanel("protecao", "modo")}
        >
          <ShieldUser size={16} aria-hidden="true" />
          <span className="sfx-strip__ask">
            {t("storefrontV5.home.defense.ask")}
          </span>
          {t("storefrontV5.home.defense.open")}
        </button>
      )}
    </div>
  );
}
