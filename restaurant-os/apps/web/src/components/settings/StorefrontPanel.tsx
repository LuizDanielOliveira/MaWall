import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Copy, ExternalLink, Link2, TriangleAlert } from "lucide-react";
import {
  api,
  type StorefrontConfig,
  type StorefrontConfigInput,
} from "../../lib/api";
import { useAuth } from "../../auth/auth-context";
import { StorefrontDefenseBlock } from "./StorefrontDefenseBlock";
import { StorefrontIdentityBlock } from "./StorefrontIdentityBlock";
import {
  MAX_PUBLIC_ORDER_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import "./storefront-panel.css";

type Props = {
  token: string | null;
  canManage: boolean;
};

/**
 * A origem publica do storefront. Em desenvolvimento o app do cardapio roda
 * numa porta propria; em producao vem da variavel de build, porque o link e de
 * outro dominio — o admin e a loja publica NAO compartilham origem de proposito.
 */
const STOREFRONT_ORIGIN =
  (import.meta.env.VITE_STOREFRONT_ORIGIN as string | undefined) ??
  (import.meta.env.DEV ? "http://localhost:5176" : window.location.origin);

function linkFor(slug: string) {
  return `${STOREFRONT_ORIGIN}/pedir/${slug}`;
}

/** Mesma forma canonica que o backend aceita. Validar aqui evita ida a rede. */
const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

function normalize(raw: string) {
  return (
    raw
      .toLowerCase()
      .normalize("NFD")
      // Marcas combinantes (U+0300–U+036F) escritas por codigo e nao pelo
      // caractere invisivel: o literal sobrevive mal a copia e a formatador.
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
  );
}

export function StorefrontPanel({ token, canManage }: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [slugDraft, setSlugDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const {
    data,
    isLoading,
    isError,
    error: loadError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["storefront-config"],
    queryFn: () => api.storefront.config(token as string),
    enabled: Boolean(token),
  });

  /**
   * O nome da filial e o que a loja publica mostra no cabecalho — e, sem logo,
   * e dele que saem as iniciais do fallback. A previa de identidade precisa do
   * nome de VERDADE: inventar "Sua loja" mostraria umas iniciais que o cliente
   * nunca vai ver.
   */
  const branchQuery = useQuery({
    queryKey: ["branches", "current"],
    queryFn: () => api.branchesCurrent(token as string),
    enabled: Boolean(token),
    staleTime: 300_000,
  });

  useEffect(() => {
    if (data?.slug) setSlugDraft(data.slug);
  }, [data?.slug]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["storefront-config"] });

  const claim = useMutation({
    mutationFn: (slug: string) =>
      api.storefront.claimSlug(token as string, slug),
    onSuccess: () => {
      setFailure(null);
      void invalidate();
    },
    onError: (error: unknown) =>
      setFailure(
        error instanceof Error
          ? error.message
          : t("settings.storefront.saveFailed"),
      ),
  });

  const update = useMutation({
    // O que ENTRA no PUT, nao o que sai do GET: `slug`, `retiredSlugs` e
    // `quoteQuota` sao de leitura, e o backend rejeita corpo com campo
    // desconhecido.
    mutationFn: (patch: Partial<StorefrontConfigInput>) =>
      api.storefront.update(token as string, patch),
    onSuccess: () => {
      setFailure(null);
      void invalidate();
    },
    onError: (error: unknown) =>
      setFailure(
        error instanceof Error
          ? error.message
          : t("settings.storefront.saveFailed"),
      ),
  });

  if (isLoading) {
    return <p className="sfp__loading">{t("settings.storefront.loading")}</p>;
  }

  /*
   * CARGA QUE FALHOU NAO E CARGA QUE CONTINUA.
   *
   * Antes, `isLoading || !data` reaproveitava o texto de "Carregando" para o
   * caso em que a leitura JA TERMINOU e falhou (500, 403, sessao expirada): o
   * painel ficava carregando para sempre, sem erro e sem botao. E esta e a
   * UNICA tela onde o endereco publico da loja e criado, entao o dono de uma
   * conta recem-provisionada ficava sem caminho nenhum, olhando uma tela que
   * mentia sobre o proprio estado. Falha de leitura agora aparece como falha,
   * com o motivo que o servidor deu e um botao de tentar de novo.
   */
  if (isError || !data) {
    const detail = loadError instanceof Error ? loadError.message : null;
    return (
      <div className="sfp">
        <header className="sfp__head">
          <h3>{t("settings.storefront.title")}</h3>
        </header>
        <p className="sfp__failure" role="alert">
          <TriangleAlert size={14} /> {t("settings.storefront.loadFailed")}
        </p>
        {detail ? <p className="sfp__hint">{detail}</p> : null}
        <button
          type="button"
          className="sfp__btn sfp__btn--primary sfp__retry"
          onClick={() => void refetch()}
          disabled={isFetching}
        >
          {isFetching ? t("settings.storefront.loading") : t("common.retry")}
        </button>
      </div>
    );
  }

  const normalized = normalize(slugDraft);
  const slugChanged = normalized !== (data.slug ?? "");
  const slugValid = SLUG_SHAPE.test(normalized);
  const storeName =
    branchQuery.data?.name ??
    t("settings.storefront.identity.storeNameFallback");

  async function copyLink(slug: string) {
    try {
      await navigator.clipboard.writeText(linkFor(slug));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Area de transferencia bloqueada (http, permissao negada): o link fica
      // visivel na tela de qualquer forma, entao nao ha o que reportar.
    }
  }

  return (
    <div className="sfp">
      <header className="sfp__head">
        <h3>{t("settings.storefront.title")}</h3>
        <p>{t("settings.storefront.subtitle")}</p>
      </header>

      {failure ? (
        <p className="sfp__failure" role="alert">
          <TriangleAlert size={14} /> {failure}
        </p>
      ) : null}

      <section className="sfp__block">
        <label className="sfp__field">
          <span className="sfp__label">
            {t("settings.storefront.address.label")}
          </span>
          <div className="sfp__slug">
            <span className="sfp__prefix">{STOREFRONT_ORIGIN}/pedir/</span>
            <input
              type="text"
              value={slugDraft}
              onChange={(event) => setSlugDraft(event.target.value)}
              onBlur={() => setSlugDraft(normalize(slugDraft))}
              placeholder={t("settings.storefront.address.placeholder")}
              disabled={!canManage}
              spellCheck={false}
              autoCapitalize="off"
            />
          </div>
          {/* O aviso mais importante da tela. Sem ele, o dono troca o endereco
              achando que e reversivel e descobre depois que o cartao impresso
              parou de funcionar. */}
          <p className="sfp__hint">{t("settings.storefront.address.hint")}</p>
        </label>

        {slugChanged ? (
          <button
            type="button"
            className="sfp__btn sfp__btn--primary"
            disabled={!slugValid || claim.isPending || !canManage}
            onClick={() => claim.mutate(normalized)}
          >
            {claim.isPending
              ? t("settings.storefront.address.saving")
              : t("settings.storefront.address.save")}
          </button>
        ) : null}
      </section>

      {data.slug ? (
        <section className="sfp__block sfp__block--link">
          <div className="sfp__linkrow">
            <Link2 size={16} />
            <code className="sfp__url">{linkFor(data.slug)}</code>
          </div>
          <div className="sfp__actions">
            <button
              type="button"
              className="sfp__btn sfp__btn--ghost"
              onClick={() => void copyLink(data.slug as string)}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied
                ? t("settings.storefront.link.copied")
                : t("settings.storefront.link.copy")}
            </button>
            <a
              className="sfp__btn sfp__btn--ghost"
              href={linkFor(data.slug)}
              target="_blank"
              rel="noreferrer noopener"
            >
              <ExternalLink size={14} />
              {t("settings.storefront.link.open")}
            </a>
          </div>
        </section>
      ) : null}

      {/*
        A DEFESA VEM AQUI, E NAO NO FIM.

        Ela e a segunda coisa do painel de proposito: durante um ataque ninguem
        rola a tela lendo secao por secao. Antes destes botoes a unica acao
        disponivel ao dono era DESPUBLICAR O LINK — o atacante escolhia a hora
        em que a loja fechava. Deixar isto abaixo do aviso do topo e da lista de
        enderecos antigos seria esconder o unico gesto que importa na pior hora.
      */}
      <StorefrontDefenseBlock
        data={data}
        disabled={!canManage}
        pending={update.isPending}
        branchId={user?.branchId ?? null}
        onCommit={(patch) => update.mutate(patch)}
      />

      <section className="sfp__block">
        <Toggle
          label={t("settings.storefront.published.label")}
          hint={
            data.enabled
              ? t("settings.storefront.published.on")
              : t("settings.storefront.published.off")
          }
          checked={data.enabled}
          disabled={!canManage || !data.slug}
          onChange={(enabled) => update.mutate({ enabled })}
        />

        {/* As duas modalidades decidem o que o cliente ve na primeira tela do
            link. Elas moram no banco desde o comeco, mas nao tinham como ser
            mudadas: a loja nascia so com retirada e a entrega inteira ficava
            inalcancavel. */}
        <Toggle
          label={t("settings.storefront.pickup.label")}
          hint={
            data.acceptsPickup
              ? t("settings.storefront.pickup.on")
              : t("settings.storefront.pickup.off")
          }
          checked={data.acceptsPickup}
          disabled={!canManage}
          onChange={(acceptsPickup) => update.mutate({ acceptsPickup })}
        />

        <Toggle
          label={t("settings.storefront.delivery.label")}
          hint={
            data.acceptsDelivery
              ? t("settings.storefront.delivery.on")
              : t("settings.storefront.delivery.off")
          }
          checked={data.acceptsDelivery}
          disabled={!canManage}
          onChange={(acceptsDelivery) => update.mutate({ acceptsDelivery })}
        />

        {/*
          O INTERRUPTOR VOLTOU A FUNCIONAR.

          Ele passou um tempo desligado e rotulado como "ainda nao esta em
          funcionamento", porque gravava a preferencia e nenhum ponto do caminho
          de entrada lia o valor — o dono podia liga-lo e seguir com pedidos
          parados, acreditando estar no automatico.

          Agora o aceite automatico chama o MESMO caminho do aceite humano: as
          mesmas travas de preco divergente, item esgotado e prazo vencido. Se
          alguma barrar, o pedido volta para a fila e espera decisao — que e o
          comportamento correto, porque preco que mudou no meio do caminho e
          decisao de gente.

          O texto assume os dois lados da escolha, porque os dois sao legitimos
          e dependem de haver alguem olhando a tela.
        */}
        <Toggle
          label={t("settings.storefront.autoAccept.label")}
          hint={
            data.autoAccept
              ? t("settings.storefront.autoAccept.on")
              : t("settings.storefront.autoAccept.off")
          }
          checked={data.autoAccept}
          disabled={!canManage}
          onChange={(autoAccept) => update.mutate({ autoAccept })}
        />
      </section>

      <section className="sfp__block sfp__grid">
        <MoneyField
          label={t("settings.storefront.minOrder")}
          valueCents={data.minOrderCents}
          disabled={!canManage}
          onCommit={(minOrderCents) =>
            update.mutate({ minOrderCents })
          }
        />
        <NumberField
          label={t("settings.storefront.prepMin")}
          unit={t("settings.storefront.unitMinutes")}
          value={data.prepMinutesMin}
          step={5}
          disabled={!canManage}
          onCommit={(value) =>
            update.mutate({ prepMinutesMin: Math.round(value) })
          }
        />
        <NumberField
          label={t("settings.storefront.prepMax")}
          unit={t("settings.storefront.unitMinutes")}
          value={data.prepMinutesMax}
          step={5}
          disabled={!canManage}
          onCommit={(value) =>
            update.mutate({ prepMinutesMax: Math.round(value) })
          }
        />
      </section>

      {/* PZ1: logo, capa e "sobre" com a previa do que o cliente ve. Ate aqui a
          unica personalizacao visual do produto existia inteira no servidor e
          nao tinha um campo sequer na tela. */}
      <StorefrontIdentityBlock
        data={data}
        storeName={storeName}
        disabled={!canManage}
        onCommit={(patch) => update.mutate(patch)}
      />

      <section className="sfp__block">
        <label className="sfp__field">
          <span className="sfp__label">
            {t("settings.storefront.notice.label")}
          </span>
          <input
            type="text"
            value={data.notice ?? ""}
            maxLength={200}
            disabled={!canManage}
            onChange={(event) =>
              queryClient.setQueryData<StorefrontConfig>(
                ["storefront-config"],
                (current) =>
                  current
                    ? { ...current, notice: event.target.value }
                    : current,
              )
            }
            onBlur={(event) =>
              update.mutate({ notice: event.target.value.trim() || null })
            }
            placeholder={t("settings.storefront.notice.placeholder")}
          />
          <p className="sfp__hint">{t("settings.storefront.notice.hint")}</p>
        </label>
      </section>

      {data.retiredSlugs.length > 0 ? (
        <section className="sfp__block">
          <span className="sfp__label">
            {t("settings.storefront.retired.label")}
          </span>
          <p className="sfp__hint">{t("settings.storefront.retired.hint")}</p>
          <ul className="sfp__retired">
            {data.retiredSlugs.map((slug) => (
              <li key={slug}>
                <code>/pedir/{slug}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="sfp__toggle">
      <div className="sfp__toggle-text">
        <span className="sfp__label">{label}</span>
        <p className="sfp__hint">{hint}</p>
      </div>
      <label className="sfp__switch">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span aria-hidden="true" />
      </label>
    </div>
  );
}

function NumberField({
  label,
  unit,
  value,
  step,
  disabled,
  onCommit,
}: {
  label: string;
  unit: string;
  value: number;
  step: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => setDraft(String(value)), [value]);

  return (
    <label className="sfp__field">
      <span className="sfp__label">{label}</span>
      <div className="sfp__number">
        <span className="sfp__unit">{unit}</span>
        <input
          type="number"
          inputMode="decimal"
          value={draft}
          step={step}
          min={0}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          // Salva ao SAIR do campo, nao a cada tecla: digitar "20" nao pode
          // gravar "2" no caminho.
          onBlur={() => {
            const parsed = Number(draft);
            if (Number.isFinite(parsed) && parsed >= 0) onCommit(parsed);
            else setDraft(String(value));
          }}
        />
      </div>
    </label>
  );
}

function MoneyField({
  label,
  valueCents,
  disabled,
  onCommit,
}: {
  label: string;
  valueCents: number;
  disabled?: boolean;
  onCommit: (valueCents: number) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => formatCurrency(valueCents));
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setDraft(formatCurrency(valueCents));
    setTouched(false);
  }, [valueCents]);
  const parsed = parseMoneyInput(draft, {
    minCents: 0,
    maxCents: MAX_PUBLIC_ORDER_CENTS,
  });

  return (
    <label className="sfp__field">
      <span className="sfp__label">{label}</span>
      <div className="sfp__number">
        <input
          type="text"
          inputMode="decimal"
          value={draft}
          disabled={disabled}
          aria-invalid={touched && !parsed.ok}
          onChange={(event) => {
            setDraft(event.target.value.slice(0, 128));
            setTouched(true);
          }}
          onBlur={() => {
            setTouched(true);
            if (parsed.ok && parsed.cents !== valueCents) onCommit(parsed.cents);
          }}
        />
      </div>
      {touched && !parsed.ok && (
        <small role="alert">{t(moneyInputErrorKey(parsed.code))}</small>
      )}
    </label>
  );
}
