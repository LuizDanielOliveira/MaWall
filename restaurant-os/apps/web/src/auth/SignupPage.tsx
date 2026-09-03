import {
  Building2,
  CheckCircle2,
  Mail,
  Store,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import {
  clearSelfSignupRequestKey,
  resolveSelfSignupRequestKey,
  selfSignupErrorKey,
  selfSignupFieldErrors,
  SIGNUP_NAME_MAX,
  SIGNUP_EMAIL_MAX,
  type SelfSignupFieldError,
} from "../lib/self-signup-request";
// Mesmas duas folhas de identidade da tela de ativacao: sairam do entry em
// 03/09/2026 e viajam com o chunk desta tela.
import "../login.css";
import "../mfa.css";

/**
 * A PORTA DE ENTRADA QUE NAO EXISTIA.
 *
 * O servidor sabe criar conta sozinho: `POST /public/v1/signup` registra a
 * tentativa, faz o handoff para o provisionamento assistido (o MESMO do
 * console de super-admin, idempotente por `onboardingRunId`) e manda o convite
 * de ativacao ao e-mail informado. O trial que ele abre e o que, vencido,
 * fecha o PDV desde hoje. E `apps/web` nao tinha uma unica tela de cadastro:
 * virar cliente exigia pedir a alguem de dentro.
 *
 * POR QUE ESTA TELA NAO E LINKADA DO LOGIN.
 *
 * O funil e DEFAULT-OFF e o `env.schema` recusa liga-lo em producao. Desligado,
 * o `SelfSignupGuard` responde o MESMO 404 de rota inexistente — e o comentario
 * dele diz por que: "um 503 ou 403 diria ao mundo que o recurso existe e esta
 * desligado, e a superficie publica nao deve nem confirmar isso". Um link fixo
 * "Criar conta" na tela de login vazaria exatamente o que o guard esconde. A
 * porta existe em `/signup` e e alcancavel por endereco direto (site, campanha,
 * indicacao); quem chegar com o funil fechado le uma frase honesta, e nao um
 * "pagina nao encontrada" que mentiria duas vezes — a pagina existe, o cadastro
 * e que ainda nao abriu.
 *
 * TRES CAMPOS, E SO TRES. Plano, filial, cargo e prazo de teste nao aparecem
 * porque o DTO nao os aceita: quem decide tudo isso e o provisionamento no
 * servidor. Um funil publico que os recebesse viraria vetor de escalada.
 */
export function SignupPage() {
  const { t } = useTranslation();
  const [restaurantName, setRestaurantName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  /**
   * A ISCA. Campo invisivel: gente nao preenche, robo preenche tudo. Ele
   * precisa EXISTIR no formulario — o servico so consegue devolver o recibo
   * mudo se o robo tiver onde cair. Sem o campo, a defesa fica no servidor
   * sem gatilho.
   */
  const [website, setWebsite] = useState("");
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const invalid: SelfSignupFieldError[] = selfSignupFieldErrors({
    restaurantName,
    ownerName,
    email,
  });
  const shows = (field: SelfSignupFieldError) =>
    touched && invalid.includes(field);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (invalid.length > 0 || pending) return;
    setPending(true);
    setError(null);
    /*
     * A chave nasce ANTES do POST e sobrevive a retentativas do mesmo
     * conteudo: e ela que faz o duplo toque convergir para UM tenant em vez
     * de abrir dois. Corrigiu o e-mail? Outro conteudo, outra chave — senao a
     * correcao bateria em `SIGNUP_IDEMPOTENCY_KEY_REUSED`.
     */
    const form = { restaurantName, ownerName, email };
    const run = resolveSelfSignupRequestKey(sessionStorage, form);
    try {
      await api.selfSignup({
        clientRequestId: run.clientRequestId,
        restaurantName: restaurantName.trim(),
        ownerName: ownerName.trim(),
        email: email.trim(),
        website,
      });
      clearSelfSignupRequestKey(sessionStorage);
      setSentTo(email.trim());
    } catch (caught) {
      setError(t(selfSignupErrorKey(caught)));
    } finally {
      setPending(false);
    }
  }

  return (
    /*
      `data-ui-version="2"` NAO E DECORACAO: e o seletor sob o qual `tokens.css`
      declara TODO o vocabulario `--ros-*`. Fora dele, cada `var(--ros-...)` de
      `mfa.css` e de `login.css` resolve para nada — medido nesta propria tela
      antes do atributo: o botao de enviar saia com fundo transparente e texto
      branco sobre marfim, ilegivel, sem erro nenhum no console. O mesmo motivo
      pelo qual `RecoveryCodesPage` carrega o atributo na mesma casca.
    */
    <main className="mfa-recovery-shell" data-ui-version="2">
      <section
        className="mfa-recovery-card identity-action-card signup-card"
        aria-labelledby="signup-title"
      >
        <header>
          <span aria-hidden="true">
            <Store size={22} />
          </span>
          <div>
            <h1 id="signup-title">{t("signup.title")}</h1>
            <p>{t("signup.subtitle")}</p>
          </div>
        </header>

        {sentTo ? (
          /*
           * O RECIBO NAO PROMETE CONTA CRIADA, porque o servidor tambem nao
           * promete: a resposta e 202 e o texto dele comeca com "se os dados
           * estiverem corretos". Escrever "conta criada!" aqui seria a tela
           * afirmando mais do que o servidor afirmou — e o convite ainda
           * precisa ser aberto no e-mail para a conta virar utilizavel.
           */
          /*
            `.identity-action-finish`, e NAO `.mfa-recovery-finish`. A segunda
            tem nome de recipiente e e um BOTAO: `mfa.css` a declara duas
            vezes, e a declaracao que vence pinta fundo terracota, altura de
            controle e `:disabled`. Usada como caixa de texto — que e o que a
            tela de definir senha faz ate hoje — ela vira um retangulo laranja
            com os paragrafos enfileirados em linha e a pagina rolando de lado;
            medido nesta propria tela antes da troca.
          */
          <div className="identity-action-finish" role="status">
            <CheckCircle2 size={24} aria-hidden="true" />
            <strong>{t("signup.sentTitle")}</strong>
            <p>{t("signup.sentBody", { email: sentTo })}</p>
            <p className="signup-sent-note">{t("signup.sentNote")}</p>
            <a className="login-submit" href="/">
              {t("signup.goToLogin")}
            </a>
          </div>
        ) : (
          <form className="login-access-form" onSubmit={submit} noValidate>
            <div className="login-field-group">
              <label htmlFor="signup-restaurant">
                {t("signup.restaurantLabel")}
              </label>
              <div
                className={`login-field-control${shows("restaurantName") ? " is-invalid" : ""}`}
              >
                <Building2 size={18} aria-hidden="true" />
                <input
                  id="signup-restaurant"
                  name="restaurantName"
                  type="text"
                  autoComplete="organization"
                  maxLength={SIGNUP_NAME_MAX}
                  value={restaurantName}
                  disabled={pending}
                  aria-invalid={shows("restaurantName")}
                  aria-describedby={
                    shows("restaurantName") ? "signup-restaurant-hint" : undefined
                  }
                  placeholder={t("signup.restaurantPlaceholder")}
                  onChange={(event) => setRestaurantName(event.target.value)}
                />
              </div>
              {shows("restaurantName") && (
                <p className="signup-field-hint" id="signup-restaurant-hint">
                  {t("signup.nameHint")}
                </p>
              )}
            </div>

            <div className="login-field-group">
              <label htmlFor="signup-owner">{t("signup.ownerLabel")}</label>
              <div
                className={`login-field-control${shows("ownerName") ? " is-invalid" : ""}`}
              >
                <UserRound size={18} aria-hidden="true" />
                <input
                  id="signup-owner"
                  name="ownerName"
                  type="text"
                  autoComplete="name"
                  maxLength={SIGNUP_NAME_MAX}
                  value={ownerName}
                  disabled={pending}
                  aria-invalid={shows("ownerName")}
                  aria-describedby={
                    shows("ownerName") ? "signup-owner-hint" : undefined
                  }
                  placeholder={t("signup.ownerPlaceholder")}
                  onChange={(event) => setOwnerName(event.target.value)}
                />
              </div>
              {shows("ownerName") && (
                <p className="signup-field-hint" id="signup-owner-hint">
                  {t("signup.nameHint")}
                </p>
              )}
            </div>

            <div className="login-field-group">
              <label htmlFor="signup-email">{t("signup.emailLabel")}</label>
              <div
                className={`login-field-control${shows("email") ? " is-invalid" : ""}`}
              >
                <Mail size={18} aria-hidden="true" />
                <input
                  id="signup-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  maxLength={SIGNUP_EMAIL_MAX}
                  value={email}
                  disabled={pending}
                  aria-invalid={shows("email")}
                  aria-describedby="signup-email-hint"
                  placeholder={t("signup.emailPlaceholder")}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <p className="signup-field-hint" id="signup-email-hint">
                {shows("email") ? t("signup.emailInvalid") : t("signup.emailHint")}
              </p>
            </div>

            {/*
              A isca fica fora do fluxo de leitura, de tabulacao e de leitor de
              tela — `aria-hidden` mais `tabIndex={-1}` — e nao usa `hidden`
              nem `display:none`, que muitos robos ja sabem pular.
            */}
            <div className="signup-trap" aria-hidden="true">
              <label htmlFor="signup-website">Website</label>
              <input
                id="signup-website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
              />
            </div>

            {error && (
              <div className="login-message is-error" role="alert">
                <TriangleAlert size={16} aria-hidden="true" />
                {error}
              </div>
            )}

            <button className="login-submit" type="submit" disabled={pending}>
              {pending ? t("signup.submitting") : t("signup.submit")}
            </button>

            <p className="signup-legal">{t("signup.legal")}</p>
            <p className="signup-legal">
              {t("signup.haveAccount")}{" "}
              <a href="/">{t("signup.goToLogin")}</a>
            </p>
          </form>
        )}
      </section>
    </main>
  );
}
