import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Landmark,
  Link2Off,
  QrCode,
} from "lucide-react";
import {
  api,
  type OnlineRailProvider,
  type OnlineRailSelection,
  type PagBankAccountStatus,
} from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { formatDateTime } from "../../ui/formatters";
import "./payment-account-panel.css";

type Props = { token: string | null; canManage: boolean };

const STATUS_KEY = ["payment-account", "pagbank"] as const;
const ROUTING_KEY = ["payment-account", "routing"] as const;

/** O retorno do PagBank Connect chega como `?pagbank=...` na URL. */
function retornoDoPagBank(): string | null {
  return new URLSearchParams(window.location.search).get("pagbank");
}

function limparRetorno() {
  const url = new URL(window.location.href);
  url.searchParams.delete("pagbank");
  window.history.replaceState({}, "", url.pathname + url.search + url.hash);
}

/**
 * A CONTA PAGBANK DA FILIAL — segunda opcao ao lado do Mercado Pago.
 *
 * Mesma casca do painel do Mercado Pago (`pac`): estado, fatos e acoes. O que
 * ele acrescenta e a ESCOLHA por metodo — Pix por uma conta, cartao pela outra
 * — porque com duas contas vinculadas "para onde vai o dinheiro desta venda?"
 * precisa de uma resposta que o dono leia e mude em um toque.
 */
export function PagBankAccountPanel({ token, canManage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [falha, setFalha] = useState<string | null>(null);
  const [nota, setNota] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [email, setEmail] = useState("");
  const [taxId, setTaxId] = useState("");

  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api.paymentAccount.pagBankStatus(token as string),
    enabled: Boolean(token),
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const routing = useQuery({
    queryKey: ROUTING_KEY,
    queryFn: () => api.paymentAccount.routing(token as string),
    enabled: Boolean(token),
    staleTime: 30_000,
  });
  const mfa = useQuery({
    queryKey: ["mfa", "status"],
    queryFn: () => api.mfaStatus(token as string),
    enabled: Boolean(token) && canManage,
    staleTime: 60_000,
  });
  const semSegundoFator = mfa.data ? !mfa.data.enabled : false;

  useEffect(() => {
    const retorno = retornoDoPagBank();
    if (!retorno) return;
    limparRetorno();
    setNota(
      retorno === "vinculado" || retorno === "recusado"
        ? t(`settings.pagbank.returned.${retorno}`)
        : t("settings.pagbank.returned.other"),
    );
    void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
  }, [queryClient, t]);

  const erro = (e: unknown) =>
    setFalha(operatorErrorMessage(e, t, t("settings.pagbank.errors.generic")));

  const conectar = useMutation({
    mutationFn: () => api.paymentAccount.linkPagBank(token as string),
    onSuccess: ({ authorizationUrl }) => {
      setFalha(null);
      window.location.assign(authorizationUrl);
    },
    onError: erro,
  });
  const desconectar = useMutation({
    mutationFn: () => api.paymentAccount.unlinkPagBank(token as string),
    onSuccess: (atual) => {
      queryClient.setQueryData(STATUS_KEY, atual);
      void queryClient.invalidateQueries({ queryKey: ROUTING_KEY });
      void queryClient.invalidateQueries({
        queryKey: ["payment-account", "mercadopago"],
      });
      setConfirmando(false);
      setFalha(null);
    },
    onError: erro,
  });
  const salvarIdentidade = useMutation({
    mutationFn: () =>
      api.paymentAccount.savePagBankIdentity(token as string, {
        email: email.trim(),
        taxId: taxId.trim(),
      }),
    onSuccess: (atual) => {
      queryClient.setQueryData(STATUS_KEY, atual);
      setEmail("");
      setTaxId("");
      setFalha(null);
      setNota(t("settings.pagbank.identitySaved"));
    },
    onError: erro,
  });
  const escolher = useMutation({
    mutationFn: (body: Partial<OnlineRailSelection>) =>
      api.paymentAccount.saveRouting(token as string, body),
    onSuccess: (atual) => {
      queryClient.setQueryData(ROUTING_KEY, atual);
      // A vitrine do painel do Mercado Pago le a mesma escolha.
      void queryClient.invalidateQueries({
        queryKey: ["payment-account", "mercadopago"],
      });
      setFalha(null);
      setNota(t("settings.pagbank.routing.saved"));
    },
    onError: erro,
  });

  if (!token) return null;
  if (status.isLoading) {
    return (
      <p className="pac__hint" role="status">
        {t("settings.pagbank.loading")}
      </p>
    );
  }
  if (status.isError || !status.data) {
    return (
      <p className="pac__warn" role="alert">
        {t("settings.pagbank.loadFailed")}
      </p>
    );
  }

  const s: PagBankAccountStatus = status.data;
  const ativa = s.linked && s.state === "ACTIVE";
  const trabalhando =
    conectar.isPending ||
    desconectar.isPending ||
    salvarIdentidade.isPending ||
    escolher.isPending;
  const escolha = routing.data;

  return (
    <div className="pac pws-receiving" data-pac-state={ativa ? "VINCULADA" : "NUNCA"}>
      <header className="pac__head">
        <span className="cc-kicker">
          <Landmark size={13} aria-hidden="true" />
          {t("settings.pagbank.kicker")}
        </span>
        <h3>{t("settings.pagbank.title")}</h3>
        <p>{t("settings.pagbank.subtitle")}</p>
      </header>

      {nota ? (
        <p className="pac__hint" role="status">
          {nota}
        </p>
      ) : null}
      {falha ? (
        <p className="pac__warn" role="alert">
          {falha}
        </p>
      ) : null}

      <section className="pac__card">
        <div className="pac__status">
          <span className={`pac__badge pac__badge--${ativa ? "vinculada" : s.state === "PENDING_AUTHORIZATION" ? "pendente" : s.state === "REVOKED" ? "revogada" : s.state === "SUSPENDED" ? "suspensa" : "nunca"}`}>
            {ativa ? (
              <CheckCircle2 size={15} aria-hidden="true" />
            ) : (
              <AlertTriangle size={15} aria-hidden="true" />
            )}
            {t(`settings.pagbank.state.${s.state}`)}
          </span>
        </div>

        {!s.configured ? (
          <p className="pac__explain">{t("settings.pagbank.notConfigured")}</p>
        ) : null}

        {s.accountRef ? (
          <dl className="pac__facts">
            {s.displayName ? (
              <div>
                <dt>{t("settings.paymentAccount.facts.name")}</dt>
                <dd>{s.displayName}</dd>
              </div>
            ) : null}
            <div>
              <dt>{t("settings.pagbank.account")}</dt>
              <dd>
                <code>{s.accountRef}</code>
              </dd>
            </div>
            <div>
              <dt>{t("settings.pagbank.card")}</dt>
              <dd>
                {s.cardReady
                  ? t("settings.pagbank.cardReady")
                  : t("settings.pagbank.cardPending")}
              </dd>
            </div>
            {s.accountEmailHint || s.accountTaxIdHint ? (
              <div>
                <dt>{t("settings.pagbank.identity")}</dt>
                <dd>
                  {[s.accountEmailHint, s.accountTaxIdHint]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              </div>
            ) : null}
            {s.authorizedAt ? (
              <div>
                <dt>{t("settings.paymentAccount.facts.authorizedAt")}</dt>
                <dd>{formatDateTime(s.authorizedAt)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        {ativa && canManage && !s.identityReady ? (
          <form
            className="pac__link-options"
            onSubmit={(event) => {
              event.preventDefault();
              salvarIdentidade.mutate();
            }}
          >
            <p className="pac__warn" role="status">
              {t("settings.pagbank.identityHint")}
            </p>
            <label className="pac__field">
              <span className="pac__label">
                {t("settings.pagbank.identityEmail")}
              </span>
              <input
                type="email"
                autoComplete="email"
                value={email}
                maxLength={254}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="pac__field">
              <span className="pac__label">
                {t("settings.pagbank.identityTaxId")}
              </span>
              <input
                inputMode="numeric"
                value={taxId}
                maxLength={20}
                onChange={(event) => setTaxId(event.target.value)}
              />
            </label>
            <div className="pac__actions">
              <button
                type="submit"
                className="pac__btn pac__btn--primary"
                disabled={trabalhando || !email.trim() || !taxId.trim()}
              >
                {t("settings.pagbank.identitySave")}
              </button>
            </div>
          </form>
        ) : null}

        {canManage && s.configured && s.state !== "SUSPENDED" ? (
          <div className="pac__actions">
            <button
              type="button"
              className="pac__btn pac__btn--primary"
              disabled={trabalhando || semSegundoFator}
              onClick={() => conectar.mutate()}
            >
              <ExternalLink size={15} aria-hidden="true" />
              {conectar.isPending
                ? t("settings.pagbank.opening")
                : ativa
                  ? t("settings.pagbank.reconnect")
                  : t("settings.pagbank.connect")}
            </button>
            {s.state === "ACTIVE" || s.state === "PENDING_AUTHORIZATION" ? (
              <button
                type="button"
                className="pac__btn"
                disabled={trabalhando}
                aria-expanded={confirmando}
                onClick={() => setConfirmando((v) => !v)}
              >
                <Link2Off size={15} aria-hidden="true" />
                {t("settings.pagbank.disconnect")}
              </button>
            ) : null}
          </div>
        ) : null}
        {semSegundoFator ? (
          <p className="pac__hint" role="status">
            {t("settings.pagbank.mfaRequired")}
          </p>
        ) : null}

        {confirmando ? (
          <div className="pac__confirm" role="alertdialog">
            <p className="pac__hint">{t("settings.pagbank.disconnectConfirm")}</p>
            <div className="pac__actions">
              <button
                type="button"
                className="pac__btn pac__btn--danger"
                disabled={trabalhando}
                onClick={() => desconectar.mutate()}
              >
                {desconectar.isPending
                  ? t("settings.pagbank.disconnecting")
                  : t("settings.pagbank.disconnect")}
              </button>
              <button
                type="button"
                className="pac__btn"
                disabled={trabalhando}
                onClick={() => setConfirmando(false)}
              >
                {t("settings.pagbank.cancel")}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {escolha ? (
        <section className="pac__card" aria-labelledby="pac-routing-title">
          <h4 id="pac-routing-title" className="pac__label">
            {t("settings.pagbank.routing.title")}
          </h4>
          <p className="pac__hint">{t("settings.pagbank.routing.hint")}</p>
          {(["pix", "card"] as const).map((metodo) => (
            <fieldset
              key={metodo}
              className="pac__field"
              disabled={!canManage || trabalhando}
            >
              <legend className="pac__label">
                {metodo === "pix" ? (
                  <QrCode size={14} aria-hidden="true" />
                ) : (
                  <CreditCard size={14} aria-hidden="true" />
                )}{" "}
                {t(`settings.pagbank.routing.${metodo}`)}
              </legend>
              <div className="pac__actions" role="radiogroup">
                {(["mercadopago", "pagbank"] as OnlineRailProvider[]).map(
                  (provedor) => {
                    const indisponivel =
                      provedor === "pagbank" &&
                      (!ativa ||
                        !s.identityReady ||
                        (metodo === "card" && !s.cardReady));
                    return (
                      <button
                        key={provedor}
                        type="button"
                        role="radio"
                        aria-checked={escolha[metodo] === provedor}
                        className={`pac__btn${escolha[metodo] === provedor ? " pac__btn--primary" : ""}`}
                        disabled={indisponivel && escolha[metodo] !== provedor}
                        onClick={() =>
                          escolha[metodo] !== provedor &&
                          escolher.mutate({ [metodo]: provedor })
                        }
                      >
                        {t(`settings.pagbank.routing.${provedor}`)}
                      </button>
                    );
                  },
                )}
              </div>
              {escolha.effective &&
              escolha.effective[metodo] !== escolha[metodo] ? (
                <p className="pac__hint" role="status">
                  {t("settings.pagbank.routing.fallback", {
                    chosen: t(`settings.pagbank.routing.${escolha[metodo]}`),
                    effective: t(
                      `settings.pagbank.routing.${escolha.effective[metodo]}`,
                    ),
                  })}
                </p>
              ) : null}
            </fieldset>
          ))}
        </section>
      ) : null}
    </div>
  );
}
