import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Info,
  KeyRound,
  LogOut,
  Search,
  Trash2,
} from "lucide-react";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import type { StorefrontAccessReset, StorefrontAccount } from "../../lib/api";
import { formatDate, formatTime } from "../../ui/formatters";
import { useStorefrontCommand } from "./storefront-admin-command";
import { KConfirm, KField } from "./storefront/clients-kit";
import { accountInitials, phoneDigits } from "./storefront/clients-format";
import { PanelNote } from "./storefront/panel-kit";

/**
 * ATENDER O TITULAR DOS DADOS (K13, LGPD; captura 51) — e, desde o contrato
 * c1, devolver o acesso a quem esqueceu a senha.
 *
 * A busca e pelo TELEFONE EXATO, nas contas da rede; nada fica em cache (o
 * cliente HTTP usa `no-store`) e a lista some na troca de sessao ou de
 * filial. Exportar, apagar, encerrar sessoes e redefinir acesso sao
 * registrados pelo servidor; apagar pede os 4 ultimos digitos e o motivo,
 * no proprio cartao, nunca num modal.
 *
 * REDEFINIR ACESSO (c1). O servidor devolve um link de USO UNICO que vale 30
 * minutos (`#redefinir=<token>`, o mesmo mecanismo de recuperacao por e-mail,
 * agora emitido pela equipe que conferiu a pessoa). Pontos, historico e
 * enderecos ficam; quando a senha nova e gravada, todas as sessoes da conta
 * caem. O link e um SEGREDO: mora so na memoria deste cartao, nao entra em
 * cache, some na troca de sessao, ao fechar e quando vence — e o botao do
 * WhatsApp abre a CONVERSA sem o link na URL (quem cola e a equipe), para o
 * segredo nao ficar no historico de navegacao.
 *
 * MARKETING (c5, decisao D5). O "aceito novidades" de quem ainda nao provou
 * ser dono do telefone fica gravado mas NAO vale; a linha da conta diz qual
 * dos dois.
 */
type Action = { id: string; kind: "erase" | "revoke" | "reset" };
type Reset = { id: string; data: StorefrontAccessReset };

function useClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/** "Copiado" no proprio botao, e nao num aviso flutuante. */
function CopyButton({
  text,
  label,
  done,
  primary,
}: {
  text: string;
  label: string;
  done: string;
  primary?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <button
      type="button"
      className={`sfx-btn${primary ? " sfx-btn--primary" : ""}`}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setCopied(true);
            if (timer.current) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => {
            // Sem area de transferencia, o link continua escrito no cartao.
          });
      }}
    >
      {copied ? (
        <Check size={16} aria-hidden="true" />
      ) : (
        <Copy size={16} aria-hidden="true" />
      )}
      {copied ? done : label}
    </button>
  );
}

/** O numero no formato do WhatsApp: com o 55 do Brasil quando faltar. */
function whatsappNumber(typed: string): string | null {
  const digits = phoneDigits(typed);
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  if (digits.length >= 12 && digits.length <= 15) return digits;
  return null;
}

export function StorefrontAccountsBlock({
  token,
  canManage,
  storeName,
}: {
  token: string | null;
  canManage: boolean;
  /** Nome da loja na mensagem do link de acesso. */
  storeName?: string;
}) {
  const { t } = useTranslation();
  const command = useStorefrontCommand(token);
  const [search, setSearch] = useState("");
  const [searched, setSearched] = useState("");
  const [accounts, setAccounts] = useState<StorefrontAccount[] | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<{ id: string; key: string } | null>(
    null,
  );
  const [reset, setReset] = useState<Reset | null>(null);
  const now = useClock(Boolean(reset));

  useEffect(
    () =>
      onAuthenticationTransition(() => {
        if (authenticationTransitionPending()) {
          setAccounts(null);
          setSearch("");
          setSearched("");
          setAction(null);
          setReason("");
          setConfirmation("");
          setReset(null);
          setResult(null);
        }
      }),
    [],
  );
  // O link vencido nao fica na tela (nem na memoria) alem do necessario.
  const expired = reset ? Date.parse(reset.data.expiresAt) <= now : false;

  async function find(event: FormEvent) {
    event.preventDefault();
    setAccounts(null);
    setResult(null);
    setAction(null);
    setReset(null);
    const value = search.trim();
    if (!value) return;
    const data = await command.run(`account-search:${value}`, (token, options) =>
      api.accounts(token, value, options),
    );
    if (data) {
      setAccounts(data.accounts);
      setSearched(value);
    }
  }

  async function exportData(id: string) {
    setResult(null);
    const data = await command.run(`account-export:${id}`, (token, options) =>
      api.accountPersonalData(token, id, options),
    );
    if (!data) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `customer-data-${id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setResult({ id, key: "storefrontV5.admin.exportReady" });
  }

  async function confirmAction(event?: FormEvent) {
    event?.preventDefault();
    if (!action) return;
    const current = action;
    if (current.kind === "reset") {
      const data = await command.run(
        `account-reset:${current.id}`,
        (token, options) =>
          api.resetAccountAccess(
            token,
            current.id,
            { phoneLast4: phoneDigits(confirmation), reason: reason.trim() },
            options,
          ),
      );
      if (data) {
        setReset({ id: current.id, data });
        setAction(null);
        setConfirmation("");
        setReason("");
      }
      return;
    }
    const data = await command.run<unknown>(
      `account-${current.kind}:${current.id}:${JSON.stringify({ confirmation, reason })}`,
      (token, options) =>
        current.kind === "erase"
          ? api.eraseAccount(
              token,
              current.id,
              { confirmation: confirmation.trim(), reason: reason.trim() },
              options,
            )
          : api.revokeAccountSessions(token, current.id, options),
    );
    if (!data) return;
    setResult({
      id: current.id,
      key:
        current.kind === "erase"
          ? "storefrontV5.admin.erasureReady"
          : "storefrontV5.admin.sessionsRevoked",
    });
    if (current.kind === "erase") {
      setAccounts((list) => list?.filter((x) => x.id !== current.id) ?? null);
      if (reset?.id === current.id) setReset(null);
    }
    setAction(null);
    setConfirmation("");
    setReason("");
  }

  if (!canManage)
    return (
      <PanelNote tone="info">{t("storefrontV5.admin.customerPermission")}</PanelNote>
    );

  const ask = (id: string, kind: Action["kind"]) => {
    setAction({ id, kind });
    setConfirmation("");
    setReason("");
    setResult(null);
    command.setError(null);
  };
  const chat = whatsappNumber(searched);

  // Com uma pergunta aberta (apagar, redefinir, encerrar sessoes), a frase de
  // abertura, os selos da conta e as notas do rodape saem da tela (M1 da
  // revisao de fidelidade): a pergunta e o que importa, e com eles o corpo
  // da gaveta rolava ~230 px a 1280x800. Continuam no DOM (Ctrl+F acha).
  return (
    <div className={`sfk-lgpd${action ? " is-acting" : ""}`}>
      <PanelNote icon={<Info size={16} />}>
        <p>{t("storefrontV5.panels.privacidade.intro")}</p>
      </PanelNote>
      <form className="sfk-searchrow" onSubmit={(event) => void find(event)}>
        <KField
          field="exactPhone"
          type="tel"
          inputMode="tel"
          label={t("storefrontV5.admin.exactPhone")}
          value={search}
          maxLength={24}
          required
          mono
          placeholder={t("storefrontV5.panels.privacidade.phonePlaceholder")}
          disabled={command.busy}
          onChange={(value) => {
            setSearch(value);
            setAccounts(null);
            setAction(null);
            setResult(null);
            setReset(null);
          }}
        />
        <button
          type="submit"
          className="sfx-btn sfx-btn--primary"
          disabled={command.busy}
        >
          <Search size={16} aria-hidden="true" />
          {t("storefrontV5.admin.search")}
        </button>
      </form>
      {command.error ? (
        <p className="sfk-f__err" role="alert">
          {command.error}
        </p>
      ) : null}
      {accounts?.length === 0 ? (
        <p className="sfx-phint" role="status">
          {t("storefrontV5.admin.noAccounts")}
        </p>
      ) : null}
      <ul className="sfk-accounts">
        {accounts?.map((account) => {
          const name = account.name ?? account.phoneMasked;
          const marketing =
            account.marketingOptIn === undefined
              ? null
              : !account.marketingOptIn
                ? "no"
                : account.marketingOptInUsable === false
                  ? "pending"
                  : "yes";
          const open = action?.id === account.id ? action.kind : null;
          const link = reset?.id === account.id ? reset.data : null;
          /*
           * Quem NAO ganha link (seguranca M2): a conta com e-mail confirmado
           * se recupera sozinha pelo "Esqueci minha senha" — sem ninguem da
           * loja no meio —, e a conta do codigo nao tem senha. O servidor
           * recusa os dois (409); a tela ja diz por que antes do toque.
           */
          const resettable =
            account.hasPassword !== false && account.recoveryEmailVerified !== true;
          const resetWhy =
            account.hasPassword === false
              ? "storefrontV5.panels.privacidade.reset.noPassword"
              : account.recoveryEmailVerified === true
                ? "storefrontV5.panels.privacidade.reset.selfRecoverable"
                : null;
          return (
            <li
              key={account.id}
              className={`sfk-account${open ? " is-acting" : ""}`}
            >
              <div className="sfk-account__head">
                <span className="sfk-avatar" aria-hidden="true">
                  {accountInitials(account.name, "··")}
                </span>
                <span className="sfk-account__t">
                  <b>{name}</b>
                  <small>
                    {account.phoneMasked} ·{" "}
                    {t("storefrontV5.panels.privacidade.since")}{" "}
                    <time dateTime={account.since}>
                      {formatDate(account.since)}
                    </time>
                    {account.lastLoginAt
                      ? ` · ${t("storefrontV5.panels.privacidade.lastLogin", {
                          date: formatDate(account.lastLoginAt),
                        })}`
                      : ""}
                  </small>
                </span>
              </div>
              <ul
                className="sfk-account__facts"
                aria-label={t("storefrontV5.panels.privacidade.facts")}
              >
                {account.hasPassword !== undefined ? (
                  <li className={account.hasPassword ? "is-ok" : undefined}>
                    {t(
                      account.hasPassword
                        ? "storefrontV5.panels.privacidade.password"
                        : "storefrontV5.panels.privacidade.noPassword",
                    )}
                  </li>
                ) : null}
                {account.phoneVerified !== undefined ? (
                  <li className={account.phoneVerified ? "is-ok" : "is-warn"}>
                    {t(
                      account.phoneVerified
                        ? "storefrontV5.panels.privacidade.phoneVerified"
                        : "storefrontV5.panels.privacidade.phoneUnverified",
                    )}
                  </li>
                ) : null}
                {account.recoveryEmailVerified !== undefined ? (
                  <li
                    className={account.recoveryEmailVerified ? "is-ok" : undefined}
                  >
                    {t(
                      account.recoveryEmailVerified
                        ? "storefrontV5.panels.privacidade.email"
                        : "storefrontV5.panels.privacidade.noEmail",
                    )}
                  </li>
                ) : null}
                {marketing ? (
                  <li
                    className={
                      marketing === "yes"
                        ? "is-ok"
                        : marketing === "pending"
                          ? "is-warn"
                          : undefined
                    }
                  >
                    {t(`storefrontV5.panels.privacidade.marketing.${marketing}`)}
                  </li>
                ) : null}
              </ul>
              {result?.id === account.id ? (
                <p className="sfx-st sfx-st--saved" role="status">
                  <Check size={14} aria-hidden="true" />
                  {t(result.key)}
                </p>
              ) : null}
              {link ? (
                <div className="sfk-reset" role="group" aria-labelledby={`sfk-reset-${account.id}`}>
                  <p className="sfk-reset__h" id={`sfk-reset-${account.id}`}>
                    <KeyRound size={16} aria-hidden="true" />
                    {expired
                      ? t("storefrontV5.panels.privacidade.reset.expired")
                      : t("storefrontV5.panels.privacidade.reset.ready", {
                          time: formatTime(link.expiresAt),
                          count: Math.max(
                            1,
                            Math.ceil((Date.parse(link.expiresAt) - now) / 60_000),
                          ),
                        })}
                  </p>
                  {expired ? null : (
                    <>
                      <input
                        className="sfk-reset__url"
                        readOnly
                        value={link.resetUrl}
                        aria-label={t("storefrontV5.panels.privacidade.reset.urlLabel")}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      {/* O caminho SEGURO primeiro (seguranca M2): a conversa
                          com o numero DA CONTA e a acao principal; copiar so
                          o link para outro numero fica atras do aviso. */}
                      <div className="sfk-reset__acts">
                        {chat ? (
                          <a
                            className="sfx-btn sfx-btn--primary"
                            href={`https://wa.me/${chat}`}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            <ExternalLink size={16} aria-hidden="true" />
                            {t("storefrontV5.panels.privacidade.reset.openChat")}
                          </a>
                        ) : null}
                        <CopyButton
                          primary={!chat}
                          text={t("storefrontV5.panels.privacidade.reset.message", {
                            name: account.name ? ` ${account.name.split(/\s+/)[0]}` : "",
                            store: storeName ?? "",
                            url: link.resetUrl,
                          })}
                          label={t("storefrontV5.panels.privacidade.reset.copyMessage")}
                          done={t("storefrontV5.panels.privacidade.reset.copied")}
                        />
                      </div>
                      <p className="sfk-f__hint">
                        {t("storefrontV5.panels.privacidade.reset.howTo")}
                      </p>
                      <details className="sfk-reset__other">
                        <summary>{t("storefrontV5.panels.privacidade.reset.otherNumber")}</summary>
                        <p className="sfk-f__hint">
                          {t("storefrontV5.panels.privacidade.reset.otherNumberWarn")}
                        </p>
                        <CopyButton
                          text={link.resetUrl}
                          label={t("storefrontV5.panels.privacidade.reset.copyLink")}
                          done={t("storefrontV5.panels.privacidade.reset.copied")}
                        />
                      </details>
                    </>
                  )}
                  <button
                    type="button"
                    className="sfx-linkbtn sfk-self-start"
                    onClick={() => setReset(null)}
                  >
                    {t("storefrontV5.panels.privacidade.reset.forget")}
                  </button>
                </div>
              ) : null}
              {open === "erase" ? (
                <form onSubmit={(event) => void confirmAction(event)}>
                  <KConfirm
                    title={t("storefrontV5.panels.privacidade.erase.title", {
                      name,
                    })}
                    body={t("storefrontV5.panels.privacidade.erase.body")}
                    confirmLabel={t("storefrontV5.panels.privacidade.erase.confirm")}
                    keepLabel={t("storefrontV5.panels.privacidade.back")}
                    busy={command.busy}
                    confirmDisabled={
                      !confirmation.trim() || reason.trim().length < 3
                    }
                    onConfirm={() => void confirmAction()}
                    onKeep={() => setAction(null)}
                  >
                    <div className="sfk-row2 sfk-row2--end">
                      <KField
                        field="confirmationPhone"
                        label={t("storefrontV5.admin.confirmationPhone")}
                        value={confirmation}
                        maxLength={24}
                        inputMode="tel"
                        mono
                        required
                        disabled={command.busy}
                        onChange={setConfirmation}
                      />
                      <KField
                        field="reason"
                        label={t("storefrontV5.admin.reason")}
                        value={reason}
                        maxLength={280}
                        required
                        disabled={command.busy}
                        onChange={setReason}
                      />
                    </div>
                  </KConfirm>
                </form>
              ) : open === "revoke" ? (
                <KConfirm
                  tone="warn"
                  title={t("storefrontV5.panels.privacidade.revoke.title", {
                    name,
                  })}
                  body={t("storefrontV5.panels.privacidade.revoke.body")}
                  confirmLabel={t("storefrontV5.panels.privacidade.revoke.confirm")}
                  keepLabel={t("storefrontV5.panels.privacidade.back")}
                  busy={command.busy}
                  onConfirm={() => void confirmAction()}
                  onKeep={() => setAction(null)}
                />
              ) : open === "reset" ? (
                <form onSubmit={(event) => void confirmAction(event)}>
                  <KConfirm
                    tone="warn"
                    title={t("storefrontV5.panels.privacidade.reset.title", {
                      name,
                    })}
                    body={t("storefrontV5.panels.privacidade.reset.body")}
                    confirmLabel={t("storefrontV5.panels.privacidade.reset.confirm")}
                    keepLabel={t("storefrontV5.panels.privacidade.back")}
                    busy={command.busy}
                    confirmDisabled={
                      phoneDigits(confirmation).length !== 4 ||
                      reason.trim().length < 3
                    }
                    onConfirm={() => void confirmAction()}
                    onKeep={() => setAction(null)}
                  >
                    {/* A conferencia da pessoa (seguranca M2): os 4 ultimos
                        digitos que ela confirma e o motivo, como na eliminacao. */}
                    <div className="sfk-row2 sfk-row2--end">
                      <KField
                        field="resetPhoneLast4"
                        label={t("storefrontV5.panels.privacidade.reset.last4")}
                        hint={t("storefrontV5.panels.privacidade.reset.last4Hint")}
                        value={confirmation}
                        maxLength={4}
                        inputMode="numeric"
                        mono
                        required
                        disabled={command.busy}
                        onChange={(value) => setConfirmation(phoneDigits(value))}
                      />
                      <KField
                        field="resetReason"
                        label={t("storefrontV5.panels.privacidade.reset.reason")}
                        placeholder={t("storefrontV5.panels.privacidade.reset.reasonPlaceholder")}
                        value={reason}
                        maxLength={280}
                        required
                        disabled={command.busy}
                        onChange={setReason}
                      />
                    </div>
                  </KConfirm>
                </form>
              ) : (
                <div className="sfk-account__acts">
                  <button
                    type="button"
                    className="sfx-btn"
                    disabled={command.busy}
                    onClick={() => void exportData(account.id)}
                  >
                    <Download size={16} aria-hidden="true" />
                    {t("storefrontV5.panels.privacidade.export")}
                  </button>
                  <button
                    type="button"
                    className="sfx-btn"
                    disabled={command.busy || account.erased || !resettable}
                    aria-describedby={resettable ? undefined : `sfk-reset-why-${account.id}`}
                    onClick={() => ask(account.id, "reset")}
                  >
                    <KeyRound size={16} aria-hidden="true" />
                    {t("storefrontV5.panels.privacidade.reset.action")}
                  </button>
                  <button
                    type="button"
                    className="sfx-btn"
                    disabled={command.busy || account.erased}
                    onClick={() => ask(account.id, "revoke")}
                  >
                    <LogOut size={16} aria-hidden="true" />
                    {t("storefrontV5.panels.privacidade.revoke.action")}
                  </button>
                  <button
                    type="button"
                    className="sfx-btn sfk-btn--dangertext"
                    disabled={command.busy || account.erased}
                    onClick={() => ask(account.id, "erase")}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    {t("storefrontV5.panels.privacidade.erase.action")}
                  </button>
                </div>
              )}
              {resetWhy && !open && !link ? (
                <p className="sfk-f__hint" id={`sfk-reset-why-${account.id}`}>
                  {t(resetWhy)}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <ul className="sfk-lgpd__facts">
        <li>{t("storefrontV5.panels.privacidade.selfDelete")}</li>
        <li>{t("storefrontV5.panels.privacidade.retention")}</li>
        <li>{t("storefrontV5.admin.localProfileBoundary")}</li>
      </ul>
    </div>
  );
}
