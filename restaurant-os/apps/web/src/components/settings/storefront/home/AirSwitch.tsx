import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { Toggle } from "../../../../ui/components/Toggle";
import { formatMonthDay } from "../../../../ui/formatters";
import { useStorefrontCommand } from "../../storefront-admin-command";
import { useStorefrontEngine } from "../engine-context";
import {
  usePartnerOutcome,
  usePartnerStoresCall,
  type PartnerOutcome,
  type useAirSwitch,
} from "./use-air-switch";

/*
 * As duas metades da chave "Loja no ar" (heroi do computador e do celular): o
 * interruptor do design system e a pergunta no proprio cartao. O nome
 * acessivel do interruptor e so o rotulo; a pergunta e um grupo com o titulo
 * dela, e o foco cai em "Manter no ar".
 */
type AirSwitch = ReturnType<typeof useAirSwitch>;

export function AirToggle({ air, short }: { air: AirSwitch; short?: boolean }) {
  const { t } = useTranslation();
  const label = air.brandName
    ? t("shell.brand.airBrand", { name: air.brandName })
    : air.allCount
      ? t("shell.brand.airAll")
      : t(short ? "storefrontV5.home.airShort" : "storefrontV5.home.air");
  return (
    <span className="sfx-air" data-field="enabled">
      <Toggle
        checked={air.enabled}
        disabled={air.disabled}
        ariaLabel={
          air.brandName || air.allCount ? label : t("storefrontV5.home.air")
        }
        label={label}
        onChange={air.onToggle}
      />
    </span>
  );
}

/**
 * Por que a chave nao obedeceu (a recusa do servidor, a filial desligada) e o
 * que o iFood respondeu ao desligar/religar a marca: a loja que nao fechou vem
 * com o motivo na propria linha; as que fecharam, uma linha com a data. Tudo no
 * proprio cartao: aviso flutuante sumiria antes de o dono ler.
 */
export function AirNotes({ air }: { air: AirSwitch }) {
  const { t } = useTranslation();
  if (air.error) {
    return (
      <p className="sfx-field__error" role="alert">
        {air.error}
      </p>
    );
  }
  return (
    <>
      <PartnerOutcomeNotes brandId={air.brandId} outcome={air.partnerOutcome} />
      {air.offByMain ? (
        <p className="sfx-brand-note">
          <span>{t("shell.brand.allOff", { name: air.mainName })}</span>
        </p>
      ) : null}
    </>
  );
}

/** A linha da marca no painel Marcas: a mesma resposta, da marca dela. */
export function BrandPartnerNotes({ brandId }: { brandId: string }) {
  return (
    <PartnerOutcomeNotes
      brandId={brandId}
      outcome={usePartnerOutcome(brandId)}
    />
  );
}

function PartnerOutcomeNotes({
  brandId,
  outcome,
}: {
  brandId: string | null;
  outcome: PartnerOutcome | null;
}) {
  const { t } = useTranslation();
  if (!outcome) return null;
  const { closing, stores } = outcome;
  const failed = stores.filter((store) => !store.done);
  const done = stores.filter((store) => store.done);
  // Ao reabrir, "feita" nao quer dizer "vendendo": a nossa pausa saiu, mas o dono
  // pode ter pausado a mao ate sexta. Dizer "reaberto" ali seria mentira.
  const stillPaused = closing
    ? []
    : done.filter((store) => store.until || store.pausedByOther);
  const settled = done.filter((store) => !stillPaused.includes(store));
  const until = settled.find((store) => store.until)?.until ?? null;
  return (
    <>
      {failed.map((store, index) => (
        <p key={store.publicId} className="sfx-field__error" role="alert">
          {t(
            closing
              ? "shell.brand.ifoodNotClosed"
              : "shell.brand.ifoodNotReopened",
            {
              name: store.displayName,
              // Sem frase do servidor = a chamada nem voltou.
              error: store.error ?? t("shell.brand.ifoodNoAnswer"),
            },
          )}
          {brandId && index === failed.length - 1 ? (
            <PartnerRetry brandId={brandId} outcome={outcome} />
          ) : null}
        </p>
      ))}
      {stillPaused.map((store) => (
        <p key={store.publicId} className="sfx-brand-note" role="status">
          <span>
            {store.until
              ? t("shell.brand.ifoodStillPaused", {
                  name: store.displayName,
                  date: formatMonthDay(store.until),
                })
              : t("shell.brand.ifoodStillPausedOpen", {
                  name: store.displayName,
                })}
          </span>
        </p>
      ))}
      {settled.length ? (
        <p className="sfx-brand-note" role="status">
          <span>
            {!closing
              ? t("shell.brand.ifoodReopened")
              : // Sem data = a loja ja estava pausada por outra pausa
                // (sobreposicao): fechada, so nao sabemos ate quando.
                until
                ? t("shell.brand.ifoodClosedUntil", {
                    date: formatMonthDay(until),
                  })
                : t("shell.brand.ifoodClosed")}
          </span>
        </p>
      ) : null}
    </>
  );
}

/**
 * Repetir so a rota do iFood. Sem ele nao havia como: dentro de ~70 s o parceiro
 * recusa remover a pausa recem-criada, a nota dizia "tente em instantes" e a
 * chave ja estava no lugar, sem gesto nenhum para repetir. Tem o proprio comando
 * e so monta quando alguma loja falhou: a lista de Marcas nao paga por linha.
 */
function PartnerRetry({
  brandId,
  outcome,
}: {
  brandId: string;
  outcome: PartnerOutcome;
}) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const command = useStorefrontCommand(engine.token);
  const callPartnerStores = usePartnerStoresCall(command);
  return (
    <button
      type="button"
      className="sfx-field__retry"
      disabled={command.busy}
      onClick={() =>
        void callPartnerStores(brandId, outcome.stores, outcome.closing)
      }
    >
      {t(
        outcome.closing
          ? "shell.brand.ifoodRetryClose"
          : "shell.brand.ifoodRetryReopen",
      )}
    </button>
  );
}

export function AirConfirm({ air }: { air: AirSwitch }) {
  const { t } = useTranslation();
  return (
    <div
      className="sfx-airconfirm"
      role="group"
      aria-labelledby="sfx-air-confirm"
      // Esc e "Manter no ar", como nas perguntas da gaveta (m4 da revisao de
      // fidelidade): antes, aqui, o Esc nao fazia nada.
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        air.cancel();
      }}
    >
      <p id="sfx-air-confirm" className="sfx-airconfirm__q">
        <TriangleAlert size={18} aria-hidden="true" />
        {air.brandName
          ? t("shell.brand.confirmOffBrand", { name: air.brandName })
          : air.allCount
            ? t("shell.brand.confirmOffAll", { count: air.allCount })
            : t("storefrontV5.home.confirm.question")}
      </p>
      <p className="sfx-airconfirm__p">
        {air.brandName
          ? t("shell.brand.confirmOffBrandBody")
          : air.allCount
            ? t("shell.brand.confirmOffAllBody")
            : t("storefrontV5.home.confirm.body")}
      </p>
      {air.brandName && air.partnerNames.length ? (
        // Marca com loja no iFood: fechar la tambem, ja marcado (decisao do
        // dono). Desmarcar deixa o iFood vendendo, de proposito.
        <label className="sfx-airconfirm__opt">
          <input
            type="checkbox"
            checked={air.closePartners}
            onChange={(event) => air.setClosePartners(event.target.checked)}
          />
          <span>
            {t("shell.brand.closeIfood", {
              names: air.partnerNames.join(" · "),
            })}
          </span>
        </label>
      ) : null}
      <div className="sfx-airconfirm__acts">
        <button
          type="button"
          className="sfx-btn sfx-btn--danger"
          onClick={() => air.confirmOff()}
        >
          {t("storefrontV5.home.confirm.turnOff")}
        </button>
        <button
          ref={air.keep}
          type="button"
          className="sfx-btn"
          onClick={air.cancel}
        >
          {t("storefrontV5.home.confirm.keep")}
        </button>
      </div>
    </div>
  );
}
