import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Info, ShieldAlert } from "lucide-react";
import { DeliveryLocationCard } from "../../delivery/DeliveryLocationCard";
import { useKitPanelChrome, useKitPanelTab } from "../kit/kit-context";
import {
  KitChoiceField,
  KitNote,
  KitReadOnly,
  KitSection,
  KitTabsFrame,
} from "../kit/kit-fields";
import { KitHelp } from "../kit/KitHelp";
import { useGeneral } from "./general-context";
import { zoneName } from "./general-values";
import {
  SAMPLE_CENTS,
  clockText,
  deviceClockDiffers,
  longDateText,
  moneyText,
  utcOffset,
} from "./general-model";

/*
 * OS CINCO PAINEIS DA ABA GERAL — cada um UMA tarefa, com o titulo sendo a
 * pergunta do dono (a gaveta desenha o titulo, o "vale em" e o rodape).
 *
 * Fuso, moeda e idioma gravam NO TOQUE, pelo motor das configuracoes da
 * filial (`kit/branch-settings-engine.ts`: mesma consulta, mesma chave de
 * gravacao, mesmas invalidacoes do formulario generico). Moeda e idioma
 * perguntam NO CARTAO antes: a moeda com as quatro frases que o dialogo modal
 * dizia (nada e convertido), o idioma porque troca o painel de toda a equipe.
 *
 * Ponto de saida e faixas sao o `DeliveryLocationCard` de sempre, cada metade
 * no seu painel (`part`), com os mesmos botoes de salvar.
 */

/**
 * O rodape dos tres paineis de regiao diz a verdade de quem esta na tela:
 * depois de gravar, a frase de sempre ("Configuracao aplicada a operacao.");
 * quem so le nao ouve "cada escolha salva sozinha"; e com a leitura fora do
 * ar, que nada grava ate ela voltar.
 */
function useRegionFooter(field: "timezone" | "currency" | "locale") {
  const { t } = useTranslation();
  const general = useGeneral();
  const status = general.engine.fields[field];
  useKitPanelChrome({
    footer: !general.canManage
      ? { mode: "simple", hint: t("settings.kit.footer.readOnly") }
      : !general.engine.authorityKnown
        ? { mode: "simple", hint: t("settings.kit.footer.blocked") }
        : status?.state === "saved"
          ? { mode: "simple", hint: t("settings.applied") }
          : { mode: "simple" },
  });
}

function GeneralHelp({
  panel,
}: {
  panel: "fuso" | "moeda" | "idioma" | "saida" | "faixas";
}) {
  const { t } = useTranslation();
  return (
    <KitHelp
      title={t(`settings.general.panels.${panel}.title`)}
      where={t(`settings.general.panels.${panel}.where`)}
      what={t(`settings.general.help.${panel}.what`)}
      how={t(`settings.general.help.${panel}.how`)}
      impact={t(`settings.general.help.${panel}.impact`)}
    />
  );
}

export function FusoPanel() {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const general = useGeneral();
  const { engine, regional, now, device, setPending } = general;
  useRegionFooter("timezone");
  const onPending = useCallback(
    (timeZone: string | null) => setPending(timeZone ? { timeZone } : null),
    [setPending],
  );
  if (!regional) return null;
  const differs = deviceClockDiffers(now, regional.timeZone, device);
  return (
    <div className="skit-pbody">
      {general.canManage ? null : (
        <KitReadOnly>{t("settings.kit.readOnly")}</KitReadOnly>
      )}
      {/*
        A descricao do campo fica (e a ajuda de sempre): a linha "Vale em:" do
        cabecalho diz quase o mesmo, mas some no celular e na janela baixa.

        O FUSO PERGUNTA NO CARTAO (decisao de 11/10/2026): ele move o horario
        da loja online e o dia de corte de relatorios, caixa e reservas, e
        recarrega todos os aparelhos da filial — quem so quis "ver como fica
        Manaus" faria isso no meio do servico com um toque.
      */}
      <GeneralHelp panel="fuso" />
      <KitChoiceField
        field="timezone"
        label={t(F.timezone.labelKey)}
        description={t(F.timezone.descriptionKey)}
        value={regional.timeZone}
        disabled={!engine.editable}
        busy={engine.saving}
        status={engine.fields.timezone}
        onPick={(timezone) => void engine.commit({ timezone })}
        onRetry={() => void engine.retry("timezone")}
        onPendingChange={onPending}
        confirm={(from, to) => ({
          question: t("settings.general.fuso.confirm.question"),
          lines: [
            t("settings.general.fuso.confirm.store", {
              zone: zoneName(general.fields, to, t),
            }),
            t("settings.general.fuso.confirm.devices"),
          ],
          footnote: t("settings.general.fuso.confirm.back"),
          keep: t("settings.general.fuso.confirm.keep", {
            from: from ? zoneName(general.fields, from, t) : "",
          }),
          confirm: t("settings.general.fuso.confirm.confirm"),
        })}
        options={(F.timezone.options ?? []).map((option) => ({
          value: option.value,
          title: t(option.labelKey),
          hint: utcOffset(option.value, now),
          picture: (
            <span className="ggen-pic ggen-pic--clock">
              {clockText(now, {
                timeZone: option.value,
                locale: regional.locale,
              })}
            </span>
          ),
        }))}
      />
      <KitNote tone={differs ? "warn" : "info"} icon={<Info size={15} />}>
        {device
          ? t(
              differs
                ? "settings.general.fuso.deviceDiffers"
                : "settings.general.fuso.deviceSame",
              {
                zone: zoneName(general.fields, device, t),
                time: clockText(now, {
                  timeZone: device,
                  locale: regional.locale,
                }),
              },
            )
          : t("settings.general.fuso.deviceUnknown")}
      </KitNote>
    </div>
  );
}

export function MoedaPanel() {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const general = useGeneral();
  const { engine, regional, setPending } = general;
  useRegionFooter("currency");
  const onPending = useCallback(
    (currency: string | null) => setPending(currency ? { currency } : null),
    [setPending],
  );
  if (!regional) return null;
  const name = (value: string | null) => {
    const key = F.currency.options?.find(
      (option) => option.value === value,
    )?.labelKey;
    return key ? t(key) : (value ?? "");
  };
  return (
    <div className="skit-pbody">
      {general.canManage ? null : (
        <KitReadOnly>{t("settings.kit.readOnly")}</KitReadOnly>
      )}
      <GeneralHelp panel="moeda" />
      <KitChoiceField
        field="currency"
        label={t(F.currency.labelKey)}
        description={t(F.currency.descriptionKey)}
        warning={t("settings.config.warnings.currency")}
        badge={
          <span className="skit-pill skit-pill--warn">
            <ShieldAlert size={13} aria-hidden="true" />
            {t("settings.sensitive")}
          </span>
        }
        value={regional.currency}
        disabled={!engine.editable}
        busy={engine.saving}
        status={engine.fields.currency}
        onPick={(currency) => void engine.commit({ currency })}
        onRetry={() => void engine.retry("currency")}
        onPendingChange={onPending}
        confirm={(from, to) => ({
          question: t("settings.currencyConfirm.title"),
          lines: [
            t("settings.currencyConfirm.from", { from: from ?? "", to }),
            t("settings.general.moeda.noConversion"),
            t("settings.currencyConfirm.everywhere", { to }),
          ],
          footnote: t("settings.currencyConfirm.footnote"),
          keep: t("settings.general.moeda.keep", { from: name(from) }),
          confirm: t("settings.currencyConfirm.confirm"),
        })}
        options={(F.currency.options ?? []).map((option) => ({
          value: option.value,
          title: t(option.labelKey),
          picture: (
            <span className="ggen-pic ggen-pic--money">
              {moneyText(SAMPLE_CENTS, {
                currency: option.value,
                locale: regional.locale,
              })}
            </span>
          ),
        }))}
      />
    </div>
  );
}

export function IdiomaPanel() {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const general = useGeneral();
  const { engine, regional, now, setPending } = general;
  useRegionFooter("locale");
  const onPending = useCallback(
    (locale: string | null) => setPending(locale ? { locale } : null),
    [setPending],
  );
  if (!regional) return null;
  const name = (value: string | null) => {
    const key = F.locale.options?.find(
      (option) => option.value === value,
    )?.labelKey;
    return key ? t(key) : (value ?? "");
  };
  return (
    <div className="skit-pbody">
      {general.canManage ? null : (
        <KitReadOnly>{t("settings.kit.readOnly")}</KitReadOnly>
      )}
      <GeneralHelp panel="idioma" />
      <KitChoiceField
        field="locale"
        label={t(F.locale.labelKey)}
        description={t(F.locale.descriptionKey)}
        value={regional.locale}
        disabled={!engine.editable}
        busy={engine.saving}
        status={engine.fields.locale}
        onPick={(locale) => void engine.commit({ locale })}
        onRetry={() => void engine.retry("locale")}
        onPendingChange={onPending}
        columns={2}
        confirm={(from, to) => ({
          question: t("settings.general.idioma.confirm.question"),
          lines: [
            t("settings.general.idioma.confirm.team", { to: name(to) }),
            t("settings.general.idioma.confirm.format", { to }),
          ],
          footnote: t("settings.general.idioma.confirm.back"),
          keep: t("settings.general.idioma.confirm.keep", {
            from: name(from).split(" (")[0],
          }),
          confirm: t("settings.general.idioma.confirm.confirm"),
        })}
        options={(F.locale.options ?? []).map((option) => ({
          value: option.value,
          title: t(option.labelKey),
          picture: (
            <span className="ggen-pic ggen-pic--date">
              <span>
                {longDateText(now, {
                  timeZone: regional.timeZone,
                  locale: option.value,
                })}
              </span>
              <b>
                {moneyText(SAMPLE_CENTS, {
                  currency: regional.currency,
                  locale: option.value,
                })}
              </b>
            </span>
          ),
        }))}
      />
      <KitNote tone="info" icon={<Info size={15} />}>
        {t("settings.general.idioma.effect")}
      </KitNote>
    </div>
  );
}

const SAIDA_TABS = ["endereco", "mapa"] as const;

function DeliveryPart({ part }: { part: "saida" | "faixas" }) {
  const { t } = useTranslation();
  const general = useGeneral();
  const { setDeliveryDirty } = general;
  const { tab, setTab } = useKitPanelTab();
  const [dirty, setDirty] = useState(false);
  const onDirty = useCallback(
    (next: boolean) => {
      setDirty(next);
      setDeliveryDirty(part, next);
    },
    [part, setDeliveryDirty],
  );
  /*
   * DESCARTAR (reverificacao de 11/10/2026). O cartao de entregas tem os seus
   * botoes de salvar, mas nao tinha como DESISTIR: quem mudava uma taxa e
   * mudava de ideia ficava com "Alteracao nao salva" no resumo sem saida alem
   * de redigitar o valor antigo. "Descartar" (o mesmo botao e a mesma palavra
   * do rodape de rascunho da Loja publica) monta o cartao de novo: ele volta a
   * ler o que esta gravado — endereco, pino, raio, faixas e o texto de cada
   * taxa — e nada vai ao servidor.
   */
  const [version, setVersion] = useState(0);
  const discard = useCallback(() => {
    setVersion((current) => current + 1);
    // Um pino conferido e nao salvo tambem e descartado: volta ao endereco.
    if (part === "saida") setTab("endereco");
  }, [part, setTab]);
  // Conferido o endereco, o pino aparece: a aba do mapa abre sozinha.
  const onLocated = useCallback(() => setTab("mapa"), [setTab]);
  // Quem so le nao tem formulario nem mapa: uma aba so, sem a faixa de abas.
  const split = part === "saida" && general.canManageDelivery;
  useKitPanelChrome({
    tabs: part === "saida" && !split ? ["endereco"] : null,
    footer: {
      mode: "list",
      hint: t(
        dirty
          ? "settings.general.entregas.dirtyHint"
          : part === "saida"
            ? "settings.general.entregas.saidaHint"
            : "settings.general.entregas.faixasHint",
      ),
    },
    extra:
      dirty && general.canManageDelivery
        ? {
            label: t("settings.kit.footer.discard"),
            onClick: discard,
            confirmDiscard: true,
          }
        : null,
  });
  const card = (
    <div className="ggen-dloc">
      <DeliveryLocationCard
        key={version}
        token={general.token}
        canManage={general.canManageDelivery}
        part={part === "saida" ? "origin" : "zones"}
        onDirtyChange={onDirty}
        originStep={split ? (tab === "mapa" ? "map" : "address") : undefined}
        onLocated={split ? onLocated : undefined}
      />
    </div>
  );
  return (
    <div className="skit-pbody">
      {general.canManageDelivery ? null : (
        <KitReadOnly>{t("settings.general.entregas.readOnly")}</KitReadOnly>
      )}
      <GeneralHelp panel={part} />
      {part === "saida" ? (
        <KitTabsFrame tabs={split ? SAIDA_TABS : ["endereco"]} persistent>
          {/* A frase do cartao antigo; o titulo dele virou a pergunta da
              gaveta ("De onde saem as entregas?"). */}
          <KitSection hint={t("delivery.location.subtitle")}>{card}</KitSection>
        </KitTabsFrame>
      ) : (
        card
      )}
    </div>
  );
}

export function SaidaPanel() {
  return <DeliveryPart part="saida" />;
}

export function FaixasPanel() {
  return <DeliveryPart part="faixas" />;
}
