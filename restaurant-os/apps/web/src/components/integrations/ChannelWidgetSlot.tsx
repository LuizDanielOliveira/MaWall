import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, LayoutPanelTop } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type IntegrationConnection } from "../../lib/api";

/**
 * SLOT DO WIDGET OFICIAL DO IFOOD (chat com o cliente, notificacoes, rastreio).
 *
 * O Widget e uma solucao EMBUTIVEL que so existe depois de configurada no
 * Portal do Desenvolvedor. Sem `config.widgetUrl` nao ha nada para embutir —
 * e a resposta certa e dizer isso, com o passo exato, em vez de renderizar um
 * iframe vazio que parece produto quebrado.
 *
 * Quando ha URL: iframe SANDBOX. O widget e conteudo de terceiro dentro da
 * nossa sessao; sem `sandbox` ele herdaria a origem da pagina hospedeira em
 * navegacao e postMessage largo. `allow-same-origin` fica de FORA de proposito
 * (com `allow-scripts` junto, a dupla anula o sandbox).
 *
 * A URL e checada antes de virar `src`: so `https:` entra. Uma config com
 * `javascript:` viraria execucao de script na nossa pagina; `http:` seria
 * conteudo misto bloqueado pelo navegador — nos dois casos a tela mostra o
 * estado honesto em vez de tentar.
 *
 * O CAMPO DE URL MORA AQUI, e nao no formulario de taxas: o painel que diz
 * "nenhum widget configurado" precisa ser o mesmo em que se cola a URL vinda
 * do Portal. Sem ele, `config.widgetUrl` era so leitura — o dono seguia a
 * instrucao do checklist de prontidao, gerava a URL la fora e voltava para uma
 * tela sem onde escrever; o item `widget_configured` ficava ACTION_REQUIRED
 * para sempre, a menos que alguem editasse o Postgres a mao.
 *
 * Campo VAZIO limpa a configuracao (grava `null`), que e como se desliga o
 * widget sem apagar a conexao. String vazia nao serve: o backend a trataria
 * como valor, e o slot mostraria "URL invalida" em vez de "nao configurado".
 */

/**
 * Nao exportada de proposito: este modulo so pode exportar o componente
 * (`react-refresh/only-export-components` conta cada export extra como divida
 * de lint, e o contrato desta onda le o FONTE, nao o modulo).
 */
function isEmbeddableWidgetUrl(value: string | null | undefined) {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function ChannelWidgetSlot({
  token,
  connection,
}: {
  token: string;
  connection: IntegrationConnection;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const rawUrl = connection.config?.widgetUrl ?? null;
  const embeddable = isEmbeddableWidgetUrl(rawUrl);
  const [draft, setDraft] = useState(rawUrl ?? "");

  const trimmed = draft.trim();
  // Vazio = limpar (grava `null`). Preenchido so vale se for embutivel: salvar
  // uma URL que o iframe vai recusar trocaria o estado "nao configurado" por um
  // "configurado" que nao carrega nada.
  const valid = trimmed.length === 0 || isEmbeddableWidgetUrl(trimmed);
  const dirty = trimmed !== (rawUrl ?? "");

  const save = useMutation({
    mutationFn: () =>
      api.updateIntegrationConnection(token, connection.publicId, {
        // So a chave do widget: o PATCH do servidor MESCLA o config sobre o
        // existente, e reenviar taxas daqui sobrescreveria com dado de cache.
        config: { widgetUrl: trimmed.length > 0 ? trimmed : null },
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData<IntegrationConnection[]>(
        ["integrations", "connections"],
        (current) =>
          current?.map((item) =>
            item.publicId === updated.publicId ? { ...item, ...updated } : item,
          ),
      );
      // O checklist de prontidao le o MESMO campo: sem invalidar, o item
      // continuaria vermelho ao lado de um widget ja configurado.
      void queryClient.invalidateQueries({
        queryKey: ["integrations", "readiness"],
      });
    },
  });

  return (
    <section
      className="integration-subpanel integration-widget"
      aria-labelledby="integration-widget-title"
    >
      <header>
        <LayoutPanelTop size={16} aria-hidden="true" />
        <div>
          <strong id="integration-widget-title">
            {t("integrations.center.widget.title")}
          </strong>
          <span>{t("integrations.center.widget.subtitle")}</span>
        </div>
      </header>

      {embeddable && rawUrl ? (
        <>
          <iframe
            className="integration-widget-frame"
            title={t("integrations.center.widget.frameTitle")}
            src={rawUrl}
            sandbox="allow-scripts allow-forms allow-popups"
            referrerPolicy="no-referrer"
            loading="lazy"
          />
          <a
            className="integration-widget-open"
            href={rawUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            <ExternalLink size={13} aria-hidden="true" />{" "}
            {t("integrations.center.widget.openExternal")}
          </a>
        </>
      ) : (
        <div className="integration-widget-empty" role="status">
          <p>
            {t(
              rawUrl
                ? "integrations.center.widget.invalidUrl"
                : "integrations.center.widget.notConfigured",
            )}
          </p>
          <p className="integration-widget-step">
            {t("integrations.center.widget.portalStep")}
          </p>
        </div>
      )}

      <form
        className="integration-widget-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid || !dirty || save.isPending) return;
          save.mutate();
        }}
      >
        <label htmlFor="integration-widget-url">
          {t("integrations.center.widget.urlLabel")}
          <input
            id="integration-widget-url"
            type="url"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            maxLength={500}
            value={draft}
            placeholder={t("integrations.center.widget.urlPlaceholder")}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <small>{t("integrations.center.widget.urlHint")}</small>
        <div className="integration-widget-form-actions">
          <button
            className="cust-primary"
            type="submit"
            disabled={!valid || !dirty || save.isPending}
          >
            {save.isPending
              ? t("integrations.center.widget.saving")
              : t("integrations.center.widget.save")}
          </button>
        </div>
        {/* Cada estado com nome proprio: URL que o iframe recusaria nao pode
            ser salva calada, e "salvo" so aparece depois do 2xx. */}
        {!valid && (
          <small className="wizard-field-error" role="alert">
            {t("integrations.center.widget.urlInvalid")}
          </small>
        )}
        {save.isError && (
          <small className="wizard-field-error" role="alert">
            {t("integrations.center.widget.saveError")}
          </small>
        )}
        {save.isSuccess && !dirty && (
          <small className="integration-widget-saved" role="status">
            {t("integrations.center.widget.saved")}
          </small>
        )}
      </form>
    </section>
  );
}
