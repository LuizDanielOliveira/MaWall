import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CircleAlert,
  Info,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldUser,
} from "lucide-react";
import type {
  StorefrontCaps,
  StorefrontConfig,
  StorefrontConfigInput,
} from "../../lib/api";
import {
  formatCurrency,
  formatDateTime,
  parseMoneyInput,
} from "../../ui/formatters";
import {
  StorefrontFieldStatus,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";
import { useDefenseGesture } from "./storefront-defense-gesture";

/**
 * AF6 — OS INTERRUPTORES QUE NAO EXISTIAM.
 *
 * O DEFEITO QUE ISTO FECHA. Oito tetos moravam no banco, eram lidos pelo
 * codigo e nenhum tinha rota de escrita: durante um ataque o dono nao
 * conseguia baixar 120 pedidos/hora para 10, nem apertar o teto por pedido,
 * nem cortar o troco. A UNICA acao disponivel era DESPUBLICAR O LINK — ou
 * seja, o atacante escolhia a hora em que a loja fechava.
 *
 * ESTA TELA ATENDE DUAS PESSOAS QUE SAO A MESMA, EM HORAS DIFERENTES.
 *
 *   Na calma, ela quer ENTENDER. Cada teto diz o que limita, o que acontece
 *   quando fecha, o que o `0` faz nele e qual faixa o servidor aceita. Os oito
 *   estao agrupados por PERGUNTA ("quantos pedidos por hora", "quanto dinheiro
 *   por hora", "quanto cabe em um pedido", "quanto o mapa pode custar") porque
 *   oito campos soltos sao uma lista para decorar, e quatro perguntas sao um
 *   assunto para pensar.
 *
 *   Na urgencia, ela nao quer ler NADA. Por isso o modo defensivo vem ANTES
 *   dos oito campos, num alvo grande, com uma frase so — e a secao inteira fica
 *   logo abaixo do link, no topo do painel, porque quem esta sob ataque nao
 *   rola a tela procurando.
 *
 * POR QUE O MODO DEFENSIVO NAO E UM INTERRUPTOR. O servidor NAO guarda "estou
 * em modo defensivo": ele aplica quatro valores e pronto. Um interruptor com
 * estado proprio criaria uma segunda verdade sobre os mesmos tetos, e as duas
 * divergiriam no primeiro ajuste manual — o interruptor diria "ligado" com o
 * teto ja em 300. Entao aqui o estado e DERIVADO dos valores de verdade: se os
 * quatro estao no conjunto conservador, a tela diz isso; se o dono mexer em um,
 * ela para de dizer, sem ninguem precisar desligar nada.
 *
 * POR QUE A VOLTA MORA NO APARELHO. "Reversivel por um clique" exige lembrar
 * como estava, e o servidor nao lembra — nem deveria, porque isso e a mesma
 * segunda verdade por outro nome. Entao o retrato dos quatro valores anteriores
 * fica no `localStorage` deste aparelho, com a hora em que foi tirado, e a tela
 * DIZ que e deste aparelho. Sem retrato, ela nao inventa um: avisa que a volta
 * e campo a campo.
 */

type Props = {
  data: StorefrontConfig;
  disabled: boolean;
  pending: boolean;
  branchId: string | null;
  onCommit: (patch: Partial<StorefrontConfigInput>) => void;
  /** Estado de gravacao por campo (o selo ao lado de cada teto). */
  states?: StorefrontBlockProps["states"];
  /**
   * Protecao do link tem uma aba por pergunta (SPEC §3.1, X1-X9): o modo
   * defensivo e as quatro familias de teto.
   */
  part: "shield" | CapGroup;
};

type CapGroup = "volume" | "money" | "order" | "quote";

/**
 * O QUE O `0` FAZ — e NAO e a mesma coisa nos oito.
 *
 * O DTO do servidor diz que "`0` desliga (semantica ja uniforme neste
 * modulo)". Nao e: em `maxOrderCents` a comparacao e `subtotal > teto`, entao
 * zero recusa QUALQUER sacola e para a loja; em `maxChangeCents` zero recusa
 * qualquer troco, deixando so valor exato/cartao/Pix. Nos outros cinco a
 * checagem e `if (teto > 0)`, e ai zero desliga mesmo. `maxItems` nem aceita
 * zero (o DTO exige minimo 1).
 *
 * Esta e a informacao que o dono NAO PODE descobrir no dia do ataque.
 */
type ZeroMeaning = "off" | "stops" | "noChange" | "none";

type CapSpec = {
  key: keyof StorefrontCaps;
  group: CapGroup;
  /** Guardado em centavos: a tela mostra e recebe na moeda da filial. */
  money: boolean;
  min: number;
  max: number;
  zero: ZeroMeaning;
};

/** As faixas sao as do DTO, campo a campo — nao um valor redondo bonito. */
const CAPS: readonly CapSpec[] = [
  {
    key: "hourlyCap",
    group: "volume",
    money: false,
    min: 0,
    max: 10_000,
    zero: "off",
  },
  {
    key: "autoAcceptHourlyCap",
    group: "volume",
    money: false,
    min: 0,
    max: 10_000,
    zero: "off",
  },
  {
    key: "hourlyValueCapCents",
    group: "money",
    money: true,
    min: 0,
    max: 100_000_000,
    zero: "off",
  },
  {
    key: "changeHourlyCapCents",
    group: "money",
    money: true,
    min: 0,
    max: 10_000_000,
    zero: "off",
  },
  /*
   * O PISO E R$ 0,01, NAO ZERO (achado 12.1 do brief). O DTO do servidor e
   * `@Min(1)`: zero recusaria QUALQUER sacola, e a tela antiga aceitava o zero
   * e recebia 400. Agora zero e "fora da faixa" no proprio campo, antes da rede.
   */
  {
    key: "maxOrderCents",
    group: "order",
    money: true,
    min: 1,
    max: 10_000_000,
    zero: "none",
  },
  {
    key: "maxItems",
    group: "order",
    money: false,
    min: 1,
    max: 500,
    zero: "none",
  },
  {
    key: "maxChangeCents",
    group: "order",
    money: true,
    min: 0,
    max: 1_000_000,
    zero: "noChange",
  },
  {
    key: "quoteHourlyCap",
    group: "quote",
    money: false,
    min: 0,
    max: 100_000,
    zero: "off",
  },
];

export function StorefrontDefenseBlock({
  data,
  disabled,
  pending,
  branchId,
  onCommit,
  states = {},
  part,
}: Props) {
  const { t } = useTranslation();
  const {
    applied,
    snapshot,
    apply: ligarDefesa,
    restore: voltar,
  } = useDefenseGesture({ data, branchId, onCommit });

  if (part === "shield") {
    // O GESTO. Alvo grande, uma frase, sem numero para conferir: quem chega
    // aqui as 21h de sabado com a caixa de entrada explodindo precisa de um
    // botao, nao de um formulario.
    return (
      <div className="sfx-part">
        <div className={`sfx-defhead${applied ? " is-on" : ""}`}>
          <span className="sfx-defhead__ic" aria-hidden="true">
            {applied ? <ShieldCheck size={26} /> : <ShieldUser size={26} />}
          </span>
          <div>
            <h4 className="sfx-defhead__title">
              {applied
                ? t("settings.storefront.defense.shieldOn")
                : t("storefrontV5.ops.protecao.normal")}
            </h4>
            <p className="sfx-field__hint">
              {applied
                ? t("settings.storefront.defense.shieldOnHint")
                : t("storefrontV5.ops.protecao.normalHint")}
            </p>
          </div>
        </div>
        {applied ? (
          snapshot ? (
            <div className="sfx-defrestore">
              <button
                type="button"
                className="sfx-btn sfx-self-start"
                disabled={disabled || pending}
                onClick={() => voltar(snapshot)}
              >
                <RotateCcw size={16} aria-hidden="true" />
                {pending
                  ? t("settings.storefront.defense.shieldRestoring")
                  : t("settings.storefront.defense.shieldRestore")}
              </button>
              <span className="sfx-field__hint">
                {t("settings.storefront.defense.shieldRestoreHint", {
                  when: formatDateTime(snapshot.savedAt),
                })}
              </span>
            </div>
          ) : (
            <p className="sfx-note sfx-note--warn">
              <Info size={16} aria-hidden="true" />
              <span>{t("settings.storefront.defense.shieldNoSnapshot")}</span>
            </p>
          )
        ) : (
          <button
            type="button"
            className="sfx-btn sfx-btn--danger sfx-btn--lg sfx-self-start"
            disabled={disabled || pending}
            onClick={ligarDefesa}
          >
            <ShieldAlert size={18} aria-hidden="true" />
            {pending
              ? t("settings.storefront.defense.shieldApplying")
              : t("storefrontV5.ops.protecao.apply")}
          </button>
        )}
        <p className="sfx-note">
          <Info size={16} aria-hidden="true" />
          <span>{t("storefrontV5.ops.protecao.applyNote")}</span>
        </p>
        <StorefrontFieldStatus states={states} field="defensiveMode" detail />
      </div>
    );
  }

  return (
    <div className="sfx-part">
      <p className="sfx-phint sfx-dense-hide">
        {t(`storefrontV5.ops.protecao.groupHint.${part}`)}
      </p>
      {CAPS.filter((spec) => spec.group === part).map((spec) => (
        <CapRow
          key={spec.key}
          spec={spec}
          value={data[spec.key]}
          disabled={disabled}
          autoAcceptOn={data.autoAccept}
          quota={spec.key === "quoteHourlyCap" ? data.quoteQuota : null}
          states={states}
          onCommit={(next) => onCommit({ [spec.key]: next })}
        />
      ))}
    </div>
  );
}

/**
 * Uma linha de teto: numero, o que ele limita, o que acontece quando fecha e o
 * que o `0` faz NELE.
 *
 * As frases ficam sempre visiveis, sem "saiba mais": a informacao que so
 * aparece depois de um clique e a informacao que ninguem le na hora certa.
 */
function CapRow({
  spec,
  value,
  disabled,
  autoAcceptOn,
  quota,
  states,
  onCommit,
}: {
  spec: CapSpec;
  value: number;
  disabled: boolean;
  autoAcceptOn: boolean;
  quota: StorefrontConfig["quoteQuota"] | null;
  states: StorefrontBlockProps["states"];
  onCommit: (value: number) => void;
}) {
  const { t } = useTranslation();
  const base = `settings.storefront.defense.caps.${spec.key}`;

  const displayValue = (stored: number) =>
    spec.money ? formatCurrency(stored) : String(Math.round(stored));

  /*
   * O SERVIDOR INFORMOU ESTE TETO?
   *
   * A escrita dos oito chegou antes da leitura dos oito, e um cliente mais novo
   * que o servidor da filial e uma condicao normal aqui. Sem esta pergunta o
   * campo mostraria "NaN" — ou, pior, um `0` inventado, que nos dois tetos de
   * semantica invertida significaria "fechei a loja". Campo vazio + uma frase e
   * a unica resposta honesta: gravar continua funcionando, conferir nao.
   */
  const reported = Number.isFinite(value);

  const [draft, setDraft] = useState(reported ? displayValue(value) : "");
  const [outOfRange, setOutOfRange] = useState(false);

  useEffect(() => {
    setDraft(
      Number.isFinite(value)
        ? spec.money
          ? formatCurrency(value)
          : String(Math.round(value))
        : "",
    );
    setOutOfRange(false);
  }, [value, spec.money]);

  const fmt = (stored: number) =>
    spec.money ? formatCurrency(stored) : String(stored);

  /*
   * O aviso do `0` acompanha o RASCUNHO, e nao o valor gravado: quem digita
   * zero num teto que fecha a loja precisa ver a consequencia ANTES de sair do
   * campo, e nao depois que o PUT ja passou.
   *
   * Campo vazio NAO e zero. `Number("")` devolve 0, entao a leitura ingenua
   * acenderia "nenhum pedido passa" no instante em que o dono apagasse o valor
   * para digitar outro.
   */
  const parsedMoneyDraft = spec.money
    ? parseMoneyInput(draft, { minCents: 0, maxCents: spec.max })
    : null;
  const parsedDraft = spec.money
    ? parsedMoneyDraft?.ok
      ? parsedMoneyDraft.cents
      : Number.NaN
    : draft.trim() === ""
      ? Number.NaN
      : Math.round(Number(draft));
  const draftIsZero = Number.isFinite(parsedDraft) && parsedDraft === 0;
  const badge =
    draftIsZero && spec.zero !== "none"
      ? spec.zero === "stops"
        ? "badgeStoreStopped"
        : spec.zero === "noChange"
          ? "badgeNoChange"
          : "badgeOff"
      : null;

  function commit(raw: string) {
    if (raw.trim() === "") {
      // Campo apagado volta ao que o servidor tem. Gravar `0` porque o texto
      // ficou vazio seria transformar um backspace em decisao de negocio.
      setDraft(reported ? displayValue(value) : "");
      setOutOfRange(false);
      return;
    }
    const moneyResult = spec.money
      ? parseMoneyInput(raw, { minCents: 0, maxCents: spec.max })
      : null;
    const stored = spec.money
      ? moneyResult?.ok
        ? moneyResult.cents
        : Number.NaN
      : Math.round(Number(raw));
    if (stored < spec.min || stored > spec.max) {
      // NAO corta para o limite: cortar em silencio esconde o erro de
      // digitacao, e o dono sai achando que gravou o que digitou.
      setOutOfRange(true);
      return;
    }
    if (!Number.isFinite(stored)) {
      setOutOfRange(true);
      return;
    }
    setOutOfRange(false);
    if (stored !== value) onCommit(stored);
  }

  const id = `sfp-cap-${spec.key}`;
  return (
    <div
      className={`sfx-field sfx-cap${outOfRange ? " is-error" : ""}`}
      data-field={spec.key}
      data-zero={badge ? spec.zero : undefined}
    >
      <div className="sfx-field__top">
        <label className="sfx-field__label" htmlFor={id}>
          {t(`${base}.label`)}
        </label>
        {badge ? (
          <span
            className={`sfx-pill sfx-pill--${spec.zero === "off" ? "off" : "warn"}`}
          >
            {t(`settings.storefront.defense.${badge}`)}
          </span>
        ) : null}
        <StorefrontFieldStatus
          states={states}
          field={spec.key}
          detail={false}
        />
      </div>
      <div
        className={`sfx-inp sfx-inp--mono${spec.money ? "" : " sfx-inp--suf"}`}
      >
        <input
          id={id}
          type={spec.money ? "text" : "number"}
          inputMode="decimal"
          value={draft}
          step={1}
          min={spec.money ? undefined : spec.min}
          max={spec.money ? undefined : spec.max}
          disabled={disabled}
          aria-invalid={outOfRange || undefined}
          aria-describedby={`${id}-range`}
          onChange={(event) => setDraft(event.target.value.slice(0, 128))}
          onBlur={(event) => commit(event.target.value)}
        />
        {!spec.money ? (
          <span className="sfx-inp__suf" aria-hidden="true">
            {t(`${base}.unit`)}
          </span>
        ) : null}
      </div>

      {!reported ? (
        <p className="sfx-note sfx-note--warn" role="status">
          <Info size={16} aria-hidden="true" />
          <span>{t("settings.storefront.defense.notReported")}</span>
        </p>
      ) : null}

      <p className="sfx-field__hint sfx-cap__does">{t(`${base}.does`)}</p>

      <dl className="sfx-capfacts">
        <div>
          <dt>{t("settings.storefront.defense.whenFullLabel")}</dt>
          <dd>{t(`${base}.closes`)}</dd>
        </div>
        <div>
          <dt>{t("settings.storefront.defense.zeroLabel")}</dt>
          <dd>
            {spec.key === "maxOrderCents"
              ? t("storefrontV5.ops.protecao.maxOrderZero", {
                  min: formatCurrency(spec.min),
                })
              : t(`${base}.zero`, { zero: formatCurrency(0) })}
          </dd>
        </div>
      </dl>

      <p
        className={`sfx-field__hint sfx-cap__range${outOfRange ? " sfx-field__hint--bad" : ""}`}
        id={`${id}-range`}
        role={outOfRange ? "alert" : undefined}
      >
        {outOfRange ? <CircleAlert size={14} aria-hidden="true" /> : null}{" "}
        {t(
          outOfRange
            ? "settings.storefront.defense.outOfRange"
            : "settings.storefront.defense.range",
          { min: fmt(spec.min), max: fmt(spec.max) },
        )}
      </p>

      {/* O consumo da hora so aparece onde o servidor MEDE. Os outros sete
          tetos nao tem contador exposto, e desenhar um medidor vazio ao lado
          deles ensinaria a ler zero como "ninguem pediu ainda". */}
      {quota ? <QuotaMeter quota={quota} /> : null}

      {spec.key === "autoAcceptHourlyCap" && !autoAcceptOn ? (
        <p className="sfx-note">
          <Info size={16} aria-hidden="true" />
          <span>{t("settings.storefront.defense.needsAutoAccept")}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Consumo da hora corrente ao lado do limite.
 *
 * O numero e o texto; a barra e decorativa (`aria-hidden`). Uma barra com
 * `role` proprio obrigaria a leitura por voz a anunciar duas vezes a mesma
 * coisa, e o valor que importa ja esta escrito.
 */
export function QuotaMeter({
  quota,
}: {
  quota: StorefrontConfig["quoteQuota"];
}) {
  const { t } = useTranslation();

  if (quota.limit <= 0) {
    return (
      <p className="sfx-field__hint">
        {t("settings.storefront.defense.quotaUnlimited")}
      </p>
    );
  }

  const ratio = Math.max(0, Math.min(1, quota.used / quota.limit));

  return (
    <div className="sfx-quota">
      <span className="sfx-meter sfx-meter--lg" aria-hidden="true">
        <i style={{ width: `${(ratio * 100).toFixed(1)}%` }} />
      </span>
      <span className="sfx-field__hint">
        {t("settings.storefront.defense.quotaLine", {
          used: quota.used,
          limit: quota.limit,
        })}
        {" · "}
        {t("settings.storefront.defense.quotaReset", {
          minutes: Math.max(1, Math.ceil(quota.resetInSeconds / 60)),
        })}
      </span>
    </div>
  );
}
