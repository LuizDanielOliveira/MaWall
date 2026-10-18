import { DialogPresence, DialogSurface } from "../../ui/dialog-presence";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ReceivingPath } from "./ReceivingPath";
import "./personal-workspaces.css";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  Landmark,
  Link2Off,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { api, type MercadoPagoAccountStatus } from "../../lib/api";
import {
  operatorErrorMessage,
  serverErrorCode,
} from "../../lib/operator-error";
/*
 * `formatDateTime` e nao `Date#toLocaleString()`.
 *
 * O segundo le o fuso e o idioma DO APARELHO, e o app tem uma regionalizacao
 * canonica por filial: um dono em Manaus abrindo o painel num notebook em
 * horario de Brasilia leria a autorizacao com uma hora de diferenca. Numa data
 * de vinculo isso e confusao; no dia em que a mesma funcao for copiada para uma
 * tela de conciliacao, e uma cobranca no dia errado.
 */
import { formatDateTime } from "../../ui/formatters";
import "./payment-account-panel.css";

type Props = {
  token: string | null;
  canManage: boolean;
};

/**
 * A TELA DO VINCULO — o botao que faltava para o dinheiro chegar no lugar certo.
 *
 * O servidor sabia vincular conta desde o dia em que o OAuth entrou; o que nao
 * existia era onde clicar. Enquanto isso, toda cobranca Pix desta filial
 * respondia "esta filial ainda nao vinculou uma conta de recebimento" — uma
 * recusa correta, sobre uma acao que o dono nao tinha como executar.
 *
 * Esta tela nao mostra credencial nenhuma, e nao poderia: o par de tokens vai
 * do Mercado Pago direto para o cofre do servidor, no callback. O navegador ve
 * apenas o numero da conta que recebe, que e endereco e nao segredo — do mesmo
 * tipo que vai impresso dentro de um QR Code.
 */

/** O que a tela decide desenhar. Deriva do par (configured, state). */
type Situacao =
  | "SEM_OAUTH"
  | "SEM_FILIAL"
  | "VINCULADA"
  | "PENDENTE"
  | "REVOGADA"
  | "SUSPENSA"
  | "NUNCA";

function situacaoDe(status: MercadoPagoAccountStatus): Situacao {
  if (!status.configured) return "SEM_OAUTH";
  if (status.lastErrorCode === "BRANCH_REQUIRED") return "SEM_FILIAL";
  if (status.linked) return "VINCULADA";
  if (status.state === "PENDING_AUTHORIZATION") return "PENDENTE";
  if (status.state === "REVOKED") return "REVOGADA";
  if (status.state === "SUSPENDED") return "SUSPENSA";
  return "NUNCA";
}

/**
 * Quantos dias antes do vencimento a tela comeca a avisar.
 *
 * Trinta, e nao sete. O servidor ja tenta renovar sozinho com sete dias de
 * folga (ver MARGEM_DE_RENOVACAO_MS); avisar tambem em sete transformaria o
 * aviso ao humano em algo que so aparece quando a maquina ja esta na ultima
 * tentativa. Trinta da tempo de alguem agir num dia util.
 */
const AVISO_DE_RENOVACAO_EM_DIAS = 30;

/**
 * O resultado que o callback do OAuth devolve na URL.
 *
 * Quem volta do Mercado Pago cai em `/settings?mercadopago=<resultado>`, porque
 * o callback e uma navegacao de NAVEGADOR e nao uma chamada de API: devolver
 * JSON ali seria uma tela branca com chaves na cara do lojista, no momento
 * exato em que ele acabou de autorizar acesso a conta bancaria dele.
 */
function resultadoDoCallback(): string | null {
  return new URLSearchParams(window.location.search).get("mercadopago");
}

/**
 * Tira o parametro da URL depois de ler.
 *
 * Sem isto, um F5 mostraria de novo "conta vinculada" — ou pior, o aviso de
 * recusa — sobre um estado que ja mudou desde entao. O `replaceState` nao
 * empilha historico: o botao voltar continua indo para onde o lojista estava.
 */
function limparResultadoDaUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete("mercadopago");
  window.history.replaceState({}, "", url.pathname + url.search + url.hash);
}

export function PaymentAccountPanel({ token, canManage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [falha, setFalha] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [confirmandoDesvinculo, setConfirmandoDesvinculo] = useState(false);
  // Trocar a conta que recebe e a acao mais consequente da tela: pede a mesma
  // confirmacao que o desvinculo ja pedia, mostrando QUAL conta recebe hoje.
  const [confirmandoTroca, setConfirmandoTroca] = useState(false);
  const [ambienteEscolhido, setAmbienteEscolhido] = useState<
    "production" | "sandbox" | null
  >(null);
  const [notaLocal, setNotaLocal] = useState<string | null>(null);
  const motivoRef = useRef<HTMLInputElement | null>(null);
  const trocaRef = useRef<HTMLDivElement | null>(null);
  const [retornoDoProvedor, setRetornoDoProvedor] = useState<string | null>(
    null,
  );

  const consulta = useQuery({
    queryKey: ["payment-account", "mercadopago"],
    queryFn: () => api.paymentAccount.mercadoPagoStatus(token as string),
    enabled: Boolean(token),
    // O vinculo e o estado que mais muda POR FORA (revogacao no painel do
    // provedor, renovacao que falha): mesma cadencia do painel vizinho.
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  /*
   * O RETORNO DO PROVEDOR E LIDO UMA VEZ, E RECARREGA O ESTADO.
   *
   * O parametro na URL diz o que o callback ACHA que aconteceu; a consulta diz
   * o que de fato ficou gravado. Mostrar so o parametro seria confiar numa
   * mensagem de navegacao para afirmar que a filial passou a receber dinheiro.
   */
  useEffect(() => {
    const resultado = resultadoDoCallback();
    if (!resultado) return;
    setRetornoDoProvedor(resultado);
    limparResultadoDaUrl();
    void queryClient.invalidateQueries({
      queryKey: ["payment-account", "mercadopago"],
    });
    // A maquininha depende da mesma linha ACTIVE + credencial.
    void queryClient.invalidateQueries({ queryKey: ["payment-terminals"] });
  }, [queryClient]);

  // Abrir a confirmacao de desvinculo leva o foco ao campo de motivo: sem isto
  // o leitor de tela nao recebe retorno nenhum do clique.
  useEffect(() => {
    if (!confirmandoDesvinculo) return;
    motivoRef.current?.focus();
    motivoRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [confirmandoDesvinculo]);
  // A confirmacao de TROCA (que redireciona dinheiro) tambem move o foco: ela
  // nasceu em #187 com aria-expanded/aria-controls, mas sem foco.
  useEffect(() => {
    if (!confirmandoTroca) return;
    trocaRef.current?.focus();
    trocaRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [confirmandoTroca]);

  /*
   * O SEGUNDO FATOR, PERGUNTADO ANTES DO CLIQUE.
   *
   * Vincular e trocar a conta passam pelo step-up financeiro, que recusa quem
   * nao tem MFA cadastrado (`MFA_ENROLLMENT_REQUIRED`). A frase da recusa ja
   * era traduzida (#185); o que faltava era nao oferecer o botao a quem so
   * pode ser recusado. Consulta barata, so para quem pode gerir.
   */
  const mfa = useQuery({
    queryKey: ["mfa", "status"],
    queryFn: () => api.mfaStatus(token as string),
    enabled: Boolean(token) && canManage,
    staleTime: 60_000,
  });
  const semSegundoFator = mfa.data ? !mfa.data.enabled : false;
  const ambienteDoVinculo =
    ambienteEscolhido ??
    (consulta.data?.environment === "sandbox" ? "sandbox" : "production");

  const vincular = useMutation({
    mutationFn: () =>
      api.paymentAccount.linkMercadoPago(token as string, ambienteDoVinculo),
    onSuccess: ({ authorizationUrl }) => {
      setFalha(null);
      setConfirmandoTroca(false);
      /*
       * NAVEGACAO NA MESMA ABA, de proposito.
       *
       * `window.open` cairia no bloqueador de pop-up de qualquer navegador
       * moderno, porque a abertura acontece dentro de um `await` e ja perdeu o
       * gesto do usuario. Um botao que "nao faz nada" em metade dos aparelhos
       * e pior que uma aba a menos — e a volta traz o lojista de novo para ca,
       * com o resultado na URL.
       */
      window.location.assign(authorizationUrl);
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  const desvincular = useMutation({
    mutationFn: () =>
      api.paymentAccount.unlinkMercadoPago(
        token as string,
        motivo.trim() || undefined,
      ),
    onSuccess: (atualizado) => {
      queryClient.setQueryData(["payment-account", "mercadopago"], atualizado);
      // O painel da maquininha, logo abaixo, le a mesma linha que acabou de
      // perder a credencial: sem invalidar, ele continuaria dizendo "pareada".
      void queryClient.invalidateQueries({ queryKey: ["payment-terminals"] });
      setFalha(null);
      setMotivo("");
      setConfirmandoDesvinculo(false);
      setRetornoDoProvedor(null);
      setNotaLocal(t("settings.paymentAccount.unlink.done"));
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  function mensagemDe(erro: unknown): string {
    const code = serverErrorCode(erro);
    if (code === "MERCADOPAGO_OAUTH_NOT_CONFIGURED") {
      return t("settings.paymentAccount.errors.notConfigured");
    }
    // Conta SUSPENSA no provedor: o vinculo e recusado antes de qualquer
    // escrita (03/09), e a frase manda para o painel do Mercado Pago, nao
    // para o suporte do MaWall.
    if (code === "MERCADOPAGO_ACCOUNT_SUSPENDED") {
      return t("settings.paymentAccount.errors.suspended");
    }
    if (code === "MERCADOPAGO_BRANCH_REQUIRED") {
      return t("settings.paymentAccount.errors.branchRequired");
    }
    // Sem codigo conhecido: o tradutor unico (5xx → "nada foi alterado", 429,
    // frase de operador do servidor), nunca "Erro HTTP ... em /path".
    return operatorErrorMessage(
      erro,
      t,
      t("settings.paymentAccount.errors.generic"),
    );
  }

  if (!token) return null;

  if (consulta.isLoading) {
    return (
      <p className="pac__loading">{t("settings.paymentAccount.loading")}</p>
    );
  }

  /*
   * O retorno do provedor e a falha de acao aparecem ANTES de qualquer ramo:
   * ate 03/09 o ramo de "nao consegui carregar" engolia os dois, e quem
   * voltava do Mercado Pago com a consulta falhando lia so "nao foi possivel
   * carregar" — sem saber se a autorizacao valeu.
   */
  const avisos = (
    <>
      {retornoDoProvedor ? (
        <p
          className={
            retornoDoProvedor === "vinculado" && consulta.data?.linked
              ? "pac__callback pac__callback--ok"
              : "pac__callback pac__callback--warn"
          }
          role="status"
        >
          {retornoDoProvedor === "vinculado"
            ? consulta.data?.linked
              ? t(
                  consulta.data.environment === "sandbox"
                    ? "settings.paymentAccount.callback.linkedSandbox"
                    : "settings.paymentAccount.callback.linked",
                )
              : t("settings.paymentAccount.callback.linkedUnverified")
            : t(
                `settings.paymentAccount.callback.${retornoDoProvedor}`,
                t("settings.paymentAccount.callback.refused"),
              )}
        </p>
      ) : null}
      {notaLocal ? (
        <p className="pac__callback pac__callback--ok" role="status">
          {notaLocal}
        </p>
      ) : null}
      {falha ? (
        <p className="pac__failure" role="alert">
          {falha}
        </p>
      ) : null}
    </>
  );

  if (consulta.isError || !consulta.data) {
    return (
      <div className="pac">
        <Cabecalho />
        {avisos}
        <p className="pac__failure" role="alert">
          {t("settings.paymentAccount.loadFailed")}
        </p>
        <button
          type="button"
          className="pac__btn pac__btn--primary pac__retry"
          onClick={() => void consulta.refetch()}
        >
          <RefreshCw size={15} aria-hidden="true" />
          {t("common.retry")}
        </button>
      </div>
    );
  }

  const status = consulta.data;
  const situacao = situacaoDe(status);
  const emTrabalho = vincular.isPending || desvincular.isPending;
  const renovacaoProxima =
    status.renewalDueInDays !== null &&
    status.renewalDueInDays <= AVISO_DE_RENOVACAO_EM_DIAS;
  const autorizacaoVencida =
    situacao === "VINCULADA" &&
    status.renewalDueInDays !== null &&
    status.renewalDueInDays < 0;
  const emSandbox = status.environment === "sandbox";
  /*
   * O cracha diz a verdade que o dono le num relance. "Recebendo" em verde ao
   * lado de "a autorizacao venceu", ou sobre uma conta de teste, era duas
   * afirmacoes opostas na mesma linha — e a que se le e a verde.
   */
  const cracha: { classe: string; chave: string; ok: boolean } =
    situacao === "VINCULADA" && emSandbox
      ? { classe: "sandbox_linked", chave: "VINCULADA_SANDBOX", ok: false }
      : autorizacaoVencida
        ? { classe: "vencida", chave: "VINCULADA_VENCIDA", ok: false }
        : {
            classe: situacao.toLowerCase(),
            chave: situacao,
            ok: situacao === "VINCULADA",
          };
  const storefront = status.storefront;

  function Cabecalho() {
    return (
      <header className="pac__head">
        <span className="cc-kicker">
          <Landmark size={13} aria-hidden="true" />
          {t("settings.paymentAccount.kicker")}
        </span>
        <h3>{t("settings.paymentAccount.title")}</h3>
        <p>{t("settings.paymentAccount.subtitle")}</p>
      </header>
    );
  }

  return (
    <div className="pac pws-receiving" data-pac-state={situacao}>
      <Cabecalho />
      <ReceivingPath current="account" />

      {avisos}

      <dl
        className="pws-facts"
        aria-label={t("settings.personalWorkspace.receiving.online")}
      >
        <div>
          <dt>{t("settings.personalWorkspace.receiving.account")}</dt>
          <dd>
            {status.displayName ??
              status.accountRef ??
              t(`settings.paymentAccount.state.${cracha.chave}`)}
          </dd>
        </div>
        <div>
          <dt>{t("settings.personalWorkspace.receiving.pix")}</dt>
          <dd>
            {t(
              `settings.personalWorkspace.receiving.${!storefront ? "unread" : storefront.pixMode === "disabled" ? "no" : "yes"}`,
            )}
          </dd>
        </div>
        <div>
          <dt>{t("settings.personalWorkspace.receiving.card")}</dt>
          <dd>
            {t(
              `settings.personalWorkspace.receiving.${!storefront ? "unread" : storefront.cardOffered ? "yes" : "no"}`,
            )}
          </dd>
        </div>
      </dl>

      <section className="pac__card">
        <div className="pac__status">
          <span className={`pac__badge pac__badge--${cracha.classe}`}>
            {cracha.ok ? (
              <CheckCircle2 size={15} aria-hidden="true" />
            ) : (
              <AlertTriangle size={15} aria-hidden="true" />
            )}
            {t(`settings.paymentAccount.state.${cracha.chave}`)}
          </span>
          {emSandbox && situacao !== "VINCULADA" ? (
            /*
             * FILIAL EM SANDBOX DENTRO DE PRODUCAO E UM ERRO SILENCIOSO.
             *
             * O QR nasce, a comanda fecha, e o dinheiro nao existe. O ambiente
             * sai do PREFIXO do token vivo, e por isso vale a pena gritar: nao
             * ha nenhum outro sintoma ate alguem conferir o extrato.
             */
            <span className="pac__badge pac__badge--sandbox">
              <ShieldAlert size={15} aria-hidden="true" />
              {t("settings.paymentAccount.sandbox")}
            </span>
          ) : null}
        </div>

        <p className="pac__explain">
          {situacao === "VINCULADA" && emSandbox
            ? t("settings.paymentAccount.explain.VINCULADA_SANDBOX")
            : t(`settings.paymentAccount.explain.${situacao}`)}
        </p>

        {situacao === "VINCULADA" && storefront?.pixMode === "disabled" ? (
          /*
           * VINCULADA MAS A LOJA NAO OFERECE PIX. `linked` responde "existe
           * credencial"; a vitrine pergunta tambem pela capability global e
           * pela politica da filial. Sem esta linha o painel dizia "o Pix
           * credita a conta abaixo" para uma loja que nao mostra Pix a ninguem.
           */
          <p className="pac__warn" role="status">
            {t("settings.paymentAccount.storefront.pixOff")}
          </p>
        ) : null}
        {situacao === "VINCULADA" &&
        status.cardReady &&
        storefront &&
        !storefront.cardOffered ? (
          <p className="pac__warn" role="status">
            {t("settings.paymentAccount.storefront.cardOff")}
          </p>
        ) : null}

        {status.accountRef ? (
          <dl className="pac__facts">
            {status.displayName ? (
              <div>
                <dt>{t("settings.paymentAccount.facts.name")}</dt>
                <dd>{status.displayName}</dd>
              </div>
            ) : null}
            <div>
              <dt>{t("settings.paymentAccount.facts.account")}</dt>
              <dd>
                <code>{status.accountRef}</code>
              </dd>
            </div>
            {status.authorizedAt ? (
              <div>
                <dt>{t("settings.paymentAccount.facts.authorizedAt")}</dt>
                <dd>{formatDateTime(status.authorizedAt)}</dd>
              </div>
            ) : null}
            {status.revokedAt ? (
              <div>
                <dt>{t("settings.paymentAccount.facts.revokedAt")}</dt>
                <dd>{formatDateTime(status.revokedAt)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        {situacao === "VINCULADA" && renovacaoProxima ? (
          <p className="pac__warn" role="status">
            {status.renewalDueInDays !== null && status.renewalDueInDays < 0
              ? t("settings.paymentAccount.renewal.expired")
              : status.renewalDueInDays === 0
                ? t("settings.paymentAccount.renewal.today")
                : t("settings.paymentAccount.renewal.soon", {
                    count: status.renewalDueInDays ?? 0,
                  })}
          </p>
        ) : null}

        {situacao === "VINCULADA" && !status.cardReady ? (
          /*
           * VINCULADA E SEM CARTAO — o estado que a tela nao sabia contar.
           *
           * Nao e uma `Situacao` propria de proposito: o cracha continua
           * dizendo "Recebendo", porque a conta REALMENTE recebe. O que falta e
           * uma forma de pagamento, e transformar isso num estado de erro faria
           * um lojista com Pix funcionando achar que esta parado.
           */
          <p className="pac__warn" role="status">
            {t("settings.paymentAccount.cardPending")}
          </p>
        ) : null}

        {situacao === "SEM_FILIAL" ? (
          <p className="pac__hint">
            <Building2 size={15} aria-hidden="true" />
            {t("settings.paymentAccount.branchHint")}
          </p>
        ) : null}

        {canManage &&
        situacao !== "SEM_OAUTH" &&
        situacao !== "SEM_FILIAL" &&
        // Suspensa e decisao do MaWall: o botao nao aparece, e o servidor
        // recusa (`MERCADOPAGO_ACCOUNT_SUSPENDED`) se alguem tentar por fora.
        situacao !== "SUSPENSA" ? (
          <div className="pac__link-options">
            <label className="pac__field">
              <span className="pac__label">
                {t("settings.paymentAccount.environment.label")}
              </span>
              <select
                value={ambienteDoVinculo}
                disabled={emTrabalho || semSegundoFator}
                aria-describedby="pac-environment-help"
                onChange={(event) => {
                  setAmbienteEscolhido(
                    event.target.value === "sandbox" ? "sandbox" : "production",
                  );
                  setConfirmandoTroca(false);
                }}
              >
                <option value="production">
                  {t("settings.paymentAccount.environment.production")}
                </option>
                <option value="sandbox">
                  {t("settings.paymentAccount.environment.sandbox")}
                </option>
              </select>
            </label>
            <p className="pac__hint" id="pac-environment-help">
              {t("settings.paymentAccount.environment.help")}
            </p>
            {ambienteDoVinculo === "sandbox" ? (
              <p className="pac__warn" role="status">
                {t("settings.paymentAccount.environment.testNotice")}
              </p>
            ) : null}
            <p className="pac__hint">
              {t("settings.paymentAccount.environment.sessionHint")}
            </p>
            <div className="pac__actions">
              <button
                type="button"
                className="pac__btn pac__btn--primary"
                disabled={emTrabalho || semSegundoFator}
                aria-describedby={
                  semSegundoFator ? "pac-mfa-required" : undefined
                }
                aria-expanded={
                  situacao === "VINCULADA" ? confirmandoTroca : undefined
                }
                aria-controls={
                  situacao === "VINCULADA" ? "pac-relink-confirm" : undefined
                }
                onClick={() =>
                  situacao === "VINCULADA"
                    ? setConfirmandoTroca((v) => !v)
                    : vincular.mutate()
                }
              >
                <ExternalLink size={15} aria-hidden="true" />
                {vincular.isPending
                  ? t("settings.paymentAccount.actions.opening")
                  : situacao === "VINCULADA"
                    ? t("settings.paymentAccount.actions.relink")
                    : t("settings.paymentAccount.actions.link")}
              </button>

              {status.state === "ACTIVE" || status.state === "SUSPENDED" ? (
                <button
                  type="button"
                  className="pac__btn"
                  disabled={emTrabalho}
                  aria-expanded={confirmandoDesvinculo}
                  aria-controls="pac-unlink-confirm"
                  onClick={() => setConfirmandoDesvinculo((v) => !v)}
                >
                  <Link2Off size={15} aria-hidden="true" />
                  {t("settings.paymentAccount.actions.unlink")}
                </button>
              ) : null}
              {status.state === "PENDING_AUTHORIZATION" ? (
                /*
                 * Pendente nao e vinculo: o rotulo honesto e "cancelar a
                 * autorizacao em andamento", e o servidor devolve a filial a
                 * "sem conta" em vez de gravar uma revogacao que nao houve.
                 */
                <button
                  type="button"
                  className="pac__btn"
                  disabled={emTrabalho}
                  onClick={() => desvincular.mutate()}
                >
                  <Link2Off size={15} aria-hidden="true" />
                  {desvincular.isPending
                    ? t("settings.paymentAccount.unlink.working")
                    : t("settings.paymentAccount.actions.cancelPending")}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {semSegundoFator ? (
          <p className="pac__hint" id="pac-mfa-required" role="status">
            {t("settings.paymentAccount.mfaRequired")}
          </p>
        ) : null}

        <DialogPresence>
          {confirmandoTroca && situacao === "VINCULADA" ? (
            <DialogSurface
              as="div"
              className="pac__confirm"
              id="pac-relink-confirm"
              ref={trocaRef}
              role="alertdialog"
              aria-labelledby="pac-relink-confirm-text"
              tabIndex={-1}
            >
              <p className="pac__hint" id="pac-relink-confirm-text">
                {t("settings.paymentAccount.relink.body", {
                  account: status.accountRef ?? "—",
                })}
              </p>
              <p className="pac__hint">
                {t("settings.paymentAccount.environment.confirm", {
                  environment: t(
                    `settings.paymentAccount.environment.${ambienteDoVinculo}`,
                  ),
                })}
              </p>
              <div className="pac__actions">
                <button
                  type="button"
                  className="pac__btn pac__btn--primary"
                  disabled={emTrabalho}
                  onClick={() => vincular.mutate()}
                >
                  {vincular.isPending
                    ? t("settings.paymentAccount.actions.opening")
                    : t("settings.paymentAccount.relink.confirm")}
                </button>
                <button
                  type="button"
                  className="pac__btn"
                  disabled={emTrabalho}
                  onClick={() => setConfirmandoTroca(false)}
                >
                  {t("settings.paymentAccount.relink.cancel")}
                </button>
              </div>
            </DialogSurface>
          ) : null}
        </DialogPresence>

        {confirmandoDesvinculo ? (
          /*
           * A CONFIRMACAO PEDE UM MOTIVO, mas NAO o exige.
           *
           * Exigir texto para uma acao urgente — o lojista descobriu que
           * autorizou com a conta pessoal e cada venda esta caindo no lugar
           * errado — produz "a" digitado com pressa, que nao e trilha, e sim
           * ruido fingindo ser trilha. A prova de quem desligou vem da sessao e
           * do segundo fator, nao deste campo.
           */
          <div className="pac__confirm" id="pac-unlink-confirm">
            <label className="pac__field">
              <span className="pac__label">
                {t("settings.paymentAccount.unlink.reasonLabel")}
              </span>
              <input
                ref={motivoRef}
                type="text"
                maxLength={100}
                value={motivo}
                placeholder={t(
                  "settings.paymentAccount.unlink.reasonPlaceholder",
                )}
                onChange={(event) => setMotivo(event.target.value)}
              />
            </label>
            <p className="pac__hint">
              {t("settings.paymentAccount.unlink.warning")}
            </p>
            <div className="pac__actions">
              <button
                type="button"
                className="pac__btn pac__btn--danger"
                disabled={emTrabalho}
                onClick={() => desvincular.mutate()}
              >
                {desvincular.isPending
                  ? t("settings.paymentAccount.unlink.working")
                  : t("settings.paymentAccount.unlink.confirm")}
              </button>
              <button
                type="button"
                className="pac__btn"
                disabled={emTrabalho}
                onClick={() => {
                  setConfirmandoDesvinculo(false);
                  setMotivo("");
                }}
              >
                {t("settings.paymentAccount.unlink.cancel")}
              </button>
            </div>
          </div>
        ) : null}

        {consulta.dataUpdatedAt ? (
          <p className="pac__hint pac__updated">
            {t("settings.paymentAccount.updatedAt", {
              at: formatDateTime(
                new Date(consulta.dataUpdatedAt).toISOString(),
              ),
            })}
          </p>
        ) : null}
      </section>
    </div>
  );
}
