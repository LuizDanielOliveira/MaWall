import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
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
};

/**
 * ESPELHO DO SERVIDOR — `storefront-admin.service.ts`, ramo `defensiveMode`.
 *
 * Sao os quatro valores que o PUT grava. Ficam aqui porque a tela precisa
 * RECONHECER o conjunto para dizer "aplicado" sem guardar estado proprio. Se o
 * conjunto mudar la, muda aqui junto: um espelho que envelhece faz a tela
 * afirmar o contrario do que o banco tem.
 */
const CONJUNTO_DEFENSIVO = {
  hourlyCap: 10,
  autoAccept: false,
  maxChangeCents: 0,
  changeHourlyCapCents: 0,
} as const;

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
  {
    key: "maxOrderCents",
    group: "order",
    money: true,
    min: 0,
    max: 10_000_000,
    zero: "stops",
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

const GROUP_ORDER: readonly CapGroup[] = ["volume", "money", "order", "quote"];

type DefenseSnapshot = {
  savedAt: string;
  hourlyCap: number;
  autoAccept: boolean;
  maxChangeCents: number;
  changeHourlyCapCents: number;
};

const SNAPSHOT_PREFIX = "ros.storefront.defense.";

function readSnapshot(branchId: string | null): DefenseSnapshot | null {
  if (!branchId) return null;
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_PREFIX + branchId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DefenseSnapshot>;
    if (
      typeof parsed.savedAt !== "string" ||
      typeof parsed.hourlyCap !== "number" ||
      typeof parsed.autoAccept !== "boolean" ||
      typeof parsed.maxChangeCents !== "number" ||
      typeof parsed.changeHourlyCapCents !== "number"
    ) {
      return null;
    }
    return parsed as DefenseSnapshot;
  } catch {
    // Modo privativo, cota estourada ou JSON corrompido. Sem retrato a tela
    // avisa que a volta e campo a campo, que e melhor que restaurar lixo.
    return null;
  }
}

function writeSnapshot(branchId: string | null, snapshot: DefenseSnapshot) {
  if (!branchId) return;
  try {
    window.localStorage.setItem(
      SNAPSHOT_PREFIX + branchId,
      JSON.stringify(snapshot),
    );
  } catch {
    // Falhar aqui nao pode impedir a defesa: o botao continua apertando os
    // tetos, e o que se perde e apenas o atalho de volta.
  }
}

export function StorefrontDefenseBlock({
  data,
  disabled,
  pending,
  branchId,
  onCommit,
}: Props) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<DefenseSnapshot | null>(() =>
    readSnapshot(branchId),
  );

  useEffect(() => setSnapshot(readSnapshot(branchId)), [branchId]);

  const applied =
    data.hourlyCap === CONJUNTO_DEFENSIVO.hourlyCap &&
    data.autoAccept === CONJUNTO_DEFENSIVO.autoAccept &&
    data.maxChangeCents === CONJUNTO_DEFENSIVO.maxChangeCents &&
    data.changeHourlyCapCents === CONJUNTO_DEFENSIVO.changeHourlyCapCents;

  function ligarDefesa() {
    // So fotografa o que o servidor de fato informou. Um retrato com buraco
    // restauraria a loja para um estado que nunca existiu — e o retrato antigo
    // deste aparelho, se houver, continua sendo a melhor volta disponivel.
    const completo =
      Number.isFinite(data.hourlyCap) &&
      Number.isFinite(data.maxChangeCents) &&
      Number.isFinite(data.changeHourlyCapCents);

    if (completo) {
      const retrato: DefenseSnapshot = {
        savedAt: new Date().toISOString(),
        hourlyCap: data.hourlyCap,
        autoAccept: data.autoAccept,
        maxChangeCents: data.maxChangeCents,
        changeHourlyCapCents: data.changeHourlyCapCents,
      };
      // O retrato e tirado ANTES do PUT: se a escrita falhar, o pior caso e um
      // retrato igual ao estado atual, que restaura para o mesmo lugar. Tirar
      // depois arriscaria fotografar ja o conjunto defensivo e perder a volta.
      writeSnapshot(branchId, retrato);
      setSnapshot(retrato);
    }

    // A defesa NUNCA depende do retrato: apertar os freios e o que nao pode
    // falhar, e a volta e conveniencia.
    onCommit({ defensiveMode: true });
  }

  function voltar(retrato: DefenseSnapshot) {
    // Um PUT so com os quatro campos: e isso que faz a volta ser UM clique.
    onCommit({
      hourlyCap: retrato.hourlyCap,
      autoAccept: retrato.autoAccept,
      maxChangeCents: retrato.maxChangeCents,
      changeHourlyCapCents: retrato.changeHourlyCapCents,
    });
  }

  return (
    <section className="sfp__block" aria-labelledby="sfp-defense-title">
      <div className="sfp__section-head">
        <h4 id="sfp-defense-title">{t("settings.storefront.defense.title")}</h4>
        <p className="sfp__hint">{t("settings.storefront.defense.subtitle")}</p>
      </div>

      {/* O GESTO. Alvo grande, uma frase, sem numero para conferir: quem chega
          aqui as 21h de sabado com a caixa de entrada explodindo precisa de um
          botao, nao de um formulario. */}
      <div className="sfp__shield" data-applied={applied ? "yes" : "no"}>
        <div className="sfp__shield-text">
          <span className="sfp__shield-title">
            {applied ? (
              <ShieldCheck size={18} aria-hidden="true" />
            ) : (
              <ShieldAlert size={18} aria-hidden="true" />
            )}
            {applied
              ? t("settings.storefront.defense.shieldOn")
              : t("settings.storefront.defense.shieldTitle")}
          </span>
          <p className="sfp__hint">
            {applied
              ? t("settings.storefront.defense.shieldOnHint")
              : t("settings.storefront.defense.shieldBody")}
          </p>
          <p className="sfp__shield-what">
            {t("settings.storefront.defense.shieldWhat")}
          </p>
        </div>

        <div className="sfp__shield-actions">
          <button
            type="button"
            className="sfp__btn sfp__btn--shield"
            disabled={disabled || pending || applied}
            onClick={ligarDefesa}
          >
            <ShieldAlert size={16} aria-hidden="true" />
            {pending && !applied
              ? t("settings.storefront.defense.shieldApplying")
              : t("settings.storefront.defense.shieldApply")}
          </button>

          {applied ? (
            snapshot ? (
              <>
                <button
                  type="button"
                  className="sfp__btn sfp__btn--ghost"
                  disabled={disabled || pending}
                  onClick={() => voltar(snapshot)}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  {pending
                    ? t("settings.storefront.defense.shieldRestoring")
                    : t("settings.storefront.defense.shieldRestore")}
                </button>
                <span className="sfp__hint">
                  {t("settings.storefront.defense.shieldRestoreHint", {
                    when: formatDateTime(snapshot.savedAt),
                  })}
                </span>
              </>
            ) : (
              <span className="sfp__hint">
                {t("settings.storefront.defense.shieldNoSnapshot")}
              </span>
            )
          ) : null}
        </div>
      </div>

      <div className="sfp__section-head sfp__section-head--sub">
        <h5>{t("settings.storefront.defense.capsTitle")}</h5>
        <p className="sfp__hint">
          {t("settings.storefront.defense.capsSubtitle")}
        </p>
      </div>

      {GROUP_ORDER.map((group) => (
        <div className="sfp__capgroup" key={group}>
          <span className="sfp__capgroup-title">
            {t(`settings.storefront.defense.groups.${group}`)}
          </span>
          {CAPS.filter((spec) => spec.group === group).map((spec) => (
            <CapRow
              key={spec.key}
              spec={spec}
              value={data[spec.key]}
              disabled={disabled}
              autoAcceptOn={data.autoAccept}
              quota={spec.key === "quoteHourlyCap" ? data.quoteQuota : null}
              onCommit={(next) => onCommit({ [spec.key]: next })}
            />
          ))}
        </div>
      ))}
    </section>
  );
}

/**
 * Uma linha de teto: numero, o que ele limita, o que acontece quando fecha e o
 * que o `0` faz NELE.
 *
 * As tres frases ficam sempre visiveis, sem "saiba mais": a informacao que so
 * aparece depois de um clique e a informacao que ninguem le na hora certa.
 */
function CapRow({
  spec,
  value,
  disabled,
  autoAcceptOn,
  quota,
  onCommit,
}: {
  spec: CapSpec;
  value: number;
  disabled: boolean;
  autoAcceptOn: boolean;
  quota: StorefrontConfig["quoteQuota"] | null;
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
        ? displayValue(value)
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
    ? parseMoneyInput(draft, { minCents: spec.min, maxCents: spec.max })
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
      ? parseMoneyInput(raw, { minCents: spec.min, maxCents: spec.max })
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

  return (
    <div className="sfp__cap" data-zero={badge ? spec.zero : undefined}>
      <div className="sfp__cap-head">
        <label className="sfp__cap-label" htmlFor={`sfp-cap-${spec.key}`}>
          {t(`${base}.label`)}
        </label>
        <div className="sfp__number">
          {!spec.money && (
            <span className="sfp__unit">{t(`${base}.unit`)}</span>
          )}
          <input
            id={`sfp-cap-${spec.key}`}
            type={spec.money ? "text" : "number"}
            inputMode="decimal"
            value={draft}
            step={1}
            min={spec.money ? undefined : spec.min}
            max={spec.money ? undefined : spec.max}
            disabled={disabled}
            aria-invalid={outOfRange || undefined}
            aria-describedby={`sfp-cap-${spec.key}-range`}
            onChange={(event) => setDraft(event.target.value.slice(0, 128))}
            onBlur={(event) => commit(event.target.value)}
          />
        </div>
        {badge ? (
          <span className="sfp__badge" data-tone={spec.zero}>
            {t(`settings.storefront.defense.${badge}`)}
          </span>
        ) : null}
      </div>

      {!reported ? (
        <p className="sfp__note sfp__note--warn" role="status">
          {t("settings.storefront.defense.notReported")}
        </p>
      ) : null}

      <p className="sfp__hint">{t(`${base}.does`)}</p>

      <dl className="sfp__cap-facts">
        <dt>{t("settings.storefront.defense.whenFullLabel")}</dt>
        <dd>{t(`${base}.closes`)}</dd>
        <dt>{t("settings.storefront.defense.zeroLabel")}</dt>
        <dd>{t(`${base}.zero`, { zero: formatCurrency(0) })}</dd>
      </dl>

      <p
        className={outOfRange ? "sfp__range is-invalid" : "sfp__range"}
        id={`sfp-cap-${spec.key}-range`}
        role={outOfRange ? "alert" : undefined}
      >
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
        <p className="sfp__hint sfp__hint--inert">
          {t("settings.storefront.defense.needsAutoAccept")}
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
function QuotaMeter({ quota }: { quota: StorefrontConfig["quoteQuota"] }) {
  const { t } = useTranslation();

  if (quota.limit <= 0) {
    return (
      <p className="sfp__hint sfp__hint--inert">
        {t("settings.storefront.defense.quotaUnlimited")}
      </p>
    );
  }

  const ratio = Math.max(0, Math.min(1, quota.used / quota.limit));

  return (
    <div className="sfp__quota">
      <span className="sfp__quota-track" aria-hidden="true">
        <span
          className="sfp__quota-fill"
          style={{ width: `${(ratio * 100).toFixed(1)}%` }}
        />
      </span>
      <span className="sfp__quota-text">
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
