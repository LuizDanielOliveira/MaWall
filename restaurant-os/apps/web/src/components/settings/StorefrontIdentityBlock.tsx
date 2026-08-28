import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImageOff, TriangleAlert } from "lucide-react";
import type { StorefrontConfig, StorefrontConfigInput } from "../../lib/api";
import { useImageProbe } from "../../lib/image-probe";
import {
  adviseImage,
  formatImageBytes,
  type ImageUsage,
} from "../../lib/image-weight";

/**
 * PZ1 — A CARA DA LOJA GANHA OS CAMPOS QUE FALTAVAM.
 *
 * O DEFEITO QUE ISTO FECHA. `logoUrl` existia inteiro no servidor — DTO,
 * escrita, leitura e ate o tipo deste front — e nao tinha UM input em lugar
 * nenhum. Grep por `logo` em `components/settings/`: vazio. Na pratica, por
 * logo exigia chamar o PUT na mao. A unica personalizacao visual que o produto
 * tinha era inalcancavel, e duas lojas diferentes abriam o link identicas.
 *
 * POR QUE A PREVIA E OBRIGATORIA, E NAO ENFEITE. O storefront cai nas INICIAIS
 * do nome quando nao ha logo (ou quando o endereco colado nao carrega). Sem
 * mostrar isso aqui, o dono descobre o proprio fallback pelo cliente — que e a
 * pior ordem possivel para descobrir qualquer coisa. A previa usa o MESMO
 * caminho de decisao da loja: endereco vazio ou imagem que falhou no `onError`
 * caem nas iniciais, e a previa diz por escrito qual dos dois aconteceu.
 *
 * POR QUE OS TRES CAMPOS SAO SO TEXTO. Nao existe upload em nenhum ponto deste
 * sistema (nem API, nem admin, nem loja): todo caminho de imagem e uma URL
 * colada. Fingir um seletor de arquivo seria prometer o que nao existe — entao
 * a tela ASSUME a limitacao e diz onde ela machuca: o endereco precisa comecar
 * com https, porque a CSP da loja publica so permite `img-src 'self' data:
 * https:` e uma imagem em http some sem erro nenhum na tela do cliente.
 *
 * A SEGUNDA COISA QUE A LIMITACAO COBRA: O PESO. Sem upload nao ha
 * redimensionamento — o servidor entrega ao cliente o arquivo exato que este
 * campo apontar. A capa e o pior caso do sistema inteiro: `StoreCover` a
 * carrega em `eager` com `fetchPriority="high"`, ou seja, ela disputa a rede
 * ANTES de qualquer prato, e uma foto de celular crua ali nao deixa a loja
 * lenta — deixa a loja parecendo quebrada nos primeiros segundos. Por isso os
 * dois campos de imagem MEDEM o que foi colado (ver `ImageWeightNote`), em vez
 * de esperar o cliente reclamar que o link nao abre.
 */

type Props = {
  data: StorefrontConfig;
  /** Nome da filial: e o que a loja publica mostra, e a base das iniciais. */
  storeName: string;
  disabled: boolean;
  onCommit: (patch: Partial<StorefrontConfigInput>) => void;
};

/** O mesmo teto do banco (`publicStoreDescription` e `VarChar(280)`). */
const DESCRIPTION_MAX = 280;

/**
 * Copia deliberada de `apps/menu/src/state/menu-view.ts`.
 *
 * Os dois apps nao compartilham pacote, e a alternativa — aproximar "mais ou
 * menos" o fallback — produziria uma previa que mente justamente no caso que
 * ela existe para mostrar. Se a regra da loja mudar, esta linha muda junto.
 */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/** Endereco colado em http: a loja bloqueia e o cliente ve um vazio. */
function isInsecureUrl(raw: string) {
  return /^http:\/\//i.test(raw.trim());
}

/**
 * Mascara LEVE do telefone: deixa passar so digito, espaco, parenteses, "+" e
 * hifen, no teto de 24 do banco (`publicStoreContactPhone` e `VarChar(24)`,
 * `MaxLength(24)` no DTO). Nao formata sozinha — DDI, ramal e "ou WhatsApp"
 * nao cabem numa mascara rigida, e o dono sabe escrever o proprio numero.
 */
function sanitizePhone(raw: string) {
  return raw.replace(/[^\d()+\-\s]/g, "").slice(0, 24);
}

/**
 * A MESMA regua da loja publica (`apps/menu/src/components/StoreContact.tsx`):
 * com menos de 8 digitos o numero e tratado como rabisco e NAO aparece para o
 * cliente. Repetir a regua aqui e o que permite avisar em vez de gravar um
 * telefone que silenciosamente nao existe na vitrine.
 */
function phoneDigits(raw: string) {
  return raw.replace(/\D/g, "");
}

export function StorefrontIdentityBlock({
  data,
  storeName,
  disabled,
  onCommit,
}: Props) {
  const { t } = useTranslation();

  // Os tres rascunhos moram AQUI, e nao dentro de cada campo, porque a previa
  // precisa acompanhar a digitacao. Guardar o rascunho no filho deixaria a
  // previa um passo atras — mostrando o valor antigo enquanto o dono olha o
  // novo, que e exatamente o tipo de defasagem que faz perder a confianca na
  // previa inteira.
  const [logoDraft, setLogoDraft] = useState(data.logoUrl ?? "");
  const [coverDraft, setCoverDraft] = useState(data.coverUrl ?? "");
  const [descriptionDraft, setDescriptionDraft] = useState(
    data.description ?? "",
  );
  const [phoneDraft, setPhoneDraft] = useState(data.contactPhone ?? "");

  useEffect(() => setLogoDraft(data.logoUrl ?? ""), [data.logoUrl]);
  useEffect(() => setCoverDraft(data.coverUrl ?? ""), [data.coverUrl]);
  useEffect(
    () => setDescriptionDraft(data.description ?? ""),
    [data.description],
  );
  useEffect(() => setPhoneDraft(data.contactPhone ?? ""), [data.contactPhone]);

  // Aviso, e nao bloqueio: o servidor aceita o numero curto, mas a loja o
  // esconde. Gravar avisando e melhor que recusar — o dono pode estar colando
  // por partes — e o aviso sobrevive ao refetch porque o valor curto volta.
  const phoneTooShort =
    phoneDraft.trim().length > 0 && phoneDigits(phoneDraft).length < 8;

  return (
    <section className="sfp__block" aria-labelledby="sfp-identity-title">
      <div className="sfp__section-head">
        <h4 id="sfp-identity-title">
          {t("settings.storefront.identity.title")}
        </h4>
        <p className="sfp__hint">
          {t("settings.storefront.identity.subtitle")}
        </p>
      </div>

      <IdentityPreview
        storeName={storeName}
        logoUrl={logoDraft.trim()}
        coverUrl={coverDraft.trim()}
        description={descriptionDraft.trim()}
      />

      <ThemeField
        value={data.theme}
        disabled={disabled}
        onCommit={(theme) => onCommit({ theme })}
      />

      <p className="sfp__note">
        <TriangleAlert size={14} aria-hidden="true" />
        {t("settings.storefront.identity.hosting")}
      </p>

      <UrlField
        id="sfp-logo"
        label={t("settings.storefront.identity.logoLabel")}
        hint={t("settings.storefront.identity.logoHint")}
        usage="logo"
        value={logoDraft}
        disabled={disabled}
        onChange={setLogoDraft}
        onCommit={(value) => onCommit({ logoUrl: value })}
      />

      <UrlField
        id="sfp-cover"
        label={t("settings.storefront.identity.coverLabel")}
        hint={t("settings.storefront.identity.coverHint")}
        usage="cover"
        value={coverDraft}
        disabled={disabled}
        onChange={setCoverDraft}
        onCommit={(value) => onCommit({ coverUrl: value })}
      />

      {/*
        `div` com `label htmlFor`, e nao um `label` envolvendo tudo.

        O padrao antigo desta tela embrulha campo, dica e contador dentro do
        mesmo `<label>` — e ai o nome acessivel do campo vira o paragrafo
        inteiro, lido de uma vez a cada foco. Aqui o rotulo nomeia, e dica e
        contador chegam por `aria-describedby`, que e o que a leitura por voz
        anuncia DEPOIS do nome.
      */}
      <div className="sfp__field">
        <label className="sfp__label" htmlFor="sfp-description">
          {t("settings.storefront.identity.descriptionLabel")}
        </label>
        <textarea
          id="sfp-description"
          className="sfp__textarea"
          value={descriptionDraft}
          // `maxLength` e o mesmo do banco: cortar aqui evita que o dono
          // escreva um paragrafo inteiro e o servidor recuse o texto todo.
          maxLength={DESCRIPTION_MAX}
          rows={3}
          disabled={disabled}
          aria-describedby="sfp-description-hint sfp-description-counter"
          placeholder={t("settings.storefront.identity.descriptionPlaceholder")}
          onChange={(event) => setDescriptionDraft(event.target.value)}
          onBlur={(event) =>
            onCommit({ description: event.target.value.trim() || null })
          }
        />
        <p className="sfp__hint" id="sfp-description-hint">
          {t("settings.storefront.identity.descriptionHint")}
        </p>
        {/* Sem `aria-live`: um contador que fala a cada tecla transforma a
            leitura por voz em ruido, e o numero ja chega pelo `describedby`. */}
        <p className="sfp__counter" id="sfp-description-counter">
          {t("settings.storefront.identity.counter", {
            chars: descriptionDraft.length,
            max: DESCRIPTION_MAX,
          })}
        </p>
      </div>

      {/*
        O TELEFONE QUE A LOJA JA MOSTRAVA SEM NINGUEM PODER GRAVAR.

        `publicStoreContactPhone` existia inteiro no servidor — DTO, escrita,
        leitura — e a vitrine o consome em CINCO pontos: o bloco de contato e
        as telas de erro, que sem ele mandam o cliente "falar com a loja" sem
        dizer como. O mesmo defeito do logo que abre este arquivo: campo vivo
        no backend, inalcancavel pela tela. A dica diz ONDE o cliente ve,
        porque e isso que decide se o dono preenche.
      */}
      <div className="sfp__field">
        <label className="sfp__label" htmlFor="sfp-phone">
          {t("settings.storefront.identity.phoneLabel")}
        </label>
        <input
          id="sfp-phone"
          type="tel"
          className="sfp__input"
          inputMode="tel"
          autoComplete="off"
          spellCheck={false}
          maxLength={24}
          value={phoneDraft}
          disabled={disabled}
          aria-invalid={phoneTooShort || undefined}
          aria-describedby="sfp-phone-hint"
          placeholder={t("settings.storefront.identity.phonePlaceholder")}
          onChange={(event) => setPhoneDraft(sanitizePhone(event.target.value))}
          // Grava ao SAIR do campo, como todos os vizinhos deste bloco.
          onBlur={(event) =>
            onCommit({
              contactPhone: sanitizePhone(event.target.value).trim() || null,
            })
          }
        />
        {phoneTooShort ? (
          <p className="sfp__note sfp__note--warn" role="status">
            <TriangleAlert size={14} aria-hidden="true" />
            {t("settings.storefront.identity.phoneTooShort")}
          </p>
        ) : null}
        <p className="sfp__hint" id="sfp-phone-hint">
          {t("settings.storefront.identity.phoneHint")}
        </p>
      </div>
    </section>
  );
}

/**
 * O QUE O CLIENTE VE — capa, marca, nome e o texto de "sobre".
 *
 * A ordem e a proporcao sao as da loja, nao um mosaico decorativo: a capa em
 * 1200x630 (o recorte que aplicativo de mensagem usa), a marca quadrada por
 * cima dela e o nome dominando o texto. Uma previa com outra geometria
 * ensinaria o dono a escolher a foto errada.
 */
function IdentityPreview({
  storeName,
  logoUrl,
  coverUrl,
  description,
}: {
  storeName: string;
  logoUrl: string;
  coverUrl: string;
  description: string;
}) {
  const { t } = useTranslation();
  const [logoFailed, setLogoFailed] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);

  // Endereco novo merece chance nova: sem isto, uma URL quebrada deixaria a
  // previa presa no estado de falha mesmo depois de o dono colar outra.
  useEffect(() => setLogoFailed(false), [logoUrl]);
  useEffect(() => setCoverFailed(false), [coverUrl]);

  const showCover = coverUrl.length > 0 && !coverFailed;
  const showLogo = logoUrl.length > 0 && !logoFailed;

  return (
    <div className="sfp__preview">
      <span className="sfp__preview-tag">
        {t("settings.storefront.identity.previewTitle")}
      </span>

      <div className="sfp__preview-frame">
        <div className="sfp__preview-cover">
          {showCover ? (
            <img
              src={coverUrl}
              alt=""
              onError={() => setCoverFailed(true)}
              decoding="async"
            />
          ) : (
            <span className="sfp__preview-empty">
              <ImageOff size={16} aria-hidden="true" />
              {t("settings.storefront.identity.previewNoCover")}
            </span>
          )}
        </div>

        <div className="sfp__preview-body">
          {showLogo ? (
            <img
              className="sfp__preview-mark"
              src={logoUrl}
              alt=""
              onError={() => setLogoFailed(true)}
              decoding="async"
            />
          ) : (
            <span className="sfp__preview-mark is-fallback" aria-hidden="true">
              {initialsOf(storeName)}
            </span>
          )}
          <div className="sfp__preview-text">
            <strong>{storeName}</strong>
            {description ? (
              <p>{description}</p>
            ) : (
              <p className="sfp__preview-missing">
                {t("settings.storefront.identity.previewNoDescription")}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Falha de carregamento vira TEXTO, e nao so um quadrado diferente: o
          dono precisa saber que o endereco esta errado, nao achar que a loja
          escolheu mostrar as iniciais. */}
      {logoFailed ? (
        <p className="sfp__note sfp__note--warn" role="status">
          <TriangleAlert size={14} aria-hidden="true" />
          {t("settings.storefront.identity.previewBrokenLogo")}
        </p>
      ) : null}
      {coverFailed ? (
        <p className="sfp__note sfp__note--warn" role="status">
          <TriangleAlert size={14} aria-hidden="true" />
          {t("settings.storefront.identity.previewBrokenCover")}
        </p>
      ) : null}

      <p className="sfp__hint">
        {t("settings.storefront.identity.previewHint")}
      </p>
    </div>
  );
}

function UrlField({
  id,
  label,
  hint,
  usage,
  value,
  disabled,
  onChange,
  onCommit,
}: {
  id: string;
  label: string;
  hint: string;
  /** Qual regua de peso vale aqui: a marca e pequena, a capa e a maior de todas. */
  usage: ImageUsage;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onCommit: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  const insecure = isInsecureUrl(value);

  return (
    <div className="sfp__field">
      <label className="sfp__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="url"
        className="sfp__input"
        inputMode="url"
        spellCheck={false}
        autoCapitalize="off"
        maxLength={500}
        value={value}
        disabled={disabled}
        aria-invalid={insecure || undefined}
        aria-describedby={`${id}-hint ${id}-weight`}
        placeholder={t("settings.storefront.identity.urlPlaceholder")}
        onChange={(event) => onChange(event.target.value)}
        // Grava ao SAIR do campo, como os vizinhos desta tela: salvar a cada
        // tecla mandaria um PUT por caractere de uma URL de 80 caracteres.
        onBlur={(event) => onCommit(event.target.value.trim() || null)}
      />
      {insecure ? (
        <p className="sfp__note sfp__note--warn" role="status">
          <TriangleAlert size={14} aria-hidden="true" />
          {t("settings.storefront.identity.insecureUrl")}
        </p>
      ) : null}
      <ImageWeightNote id={`${id}-weight`} usage={usage} url={value} />
      <p className="sfp__hint" id={`${id}-hint`}>
        {hint}
      </p>
    </div>
  );
}

/**
 * O PESO DO QUE FOI COLADO — a conta que so aparecia na fatura do cliente.
 *
 * A previa acima ja responde "carregou?" e "e a imagem certa?". Falta a
 * pergunta que nenhuma tela deste sistema fazia: "quanto isso custa para
 * ABRIR?". Sem upload nao ha variante gerada — o celular do cliente baixa o
 * arquivo original inteiro, e capa de 6 MB e o caso comum, nao o extremo.
 *
 * A DIMENSAO E O SINAL PRIMARIO porque e o unico garantido: `naturalWidth`
 * atravessa origem, o peso nao. Quando o servidor da foto permite ler os
 * bytes, o aviso os cita e os traduz em segundos de espera; quando nao
 * permite, a linha do peso simplesmente nao existe. Inventar o numero seria
 * pior do que nao te-lo — o dono agiria sobre uma estimativa que ninguem mediu.
 *
 * AVISO, NUNCA BLOQUEIO. O campo continua salvando: pode ser a unica foto que
 * a loja tem hoje, e trocar "loja lenta" por "loja sem capa" nao e progresso.
 */
function ImageWeightNote({
  id,
  usage,
  url,
}: {
  id: string;
  usage: ImageUsage;
  url: string;
}) {
  const { t, i18n } = useTranslation();
  const probe = useImageProbe(url);

  if (probe.status === "idle") return null;

  if (probe.status === "loading") {
    return (
      <p className="sfp__hint" id={id}>
        {t("imageAdvice.measuring")}
      </p>
    );
  }

  // A previa cai nas iniciais quando o endereco falha, e o bloco de falha dela
  // ja diz isso. Aqui basta nao mentir um veredito sobre foto que nao existe.
  if (probe.status === "broken") return null;

  const { measurement } = probe;
  const advice = adviseImage(usage, measurement);

  return (
    <p
      className={`sfp__weight sfp__weight--${advice.level}`}
      id={id}
      role="status"
    >
      <strong>
        {t("imageAdvice.size", {
          width: measurement.width,
          height: measurement.height,
        })}
        {measurement.bytes === null ? null : (
          <>
            {" · "}
            {t("imageAdvice.weight", {
              size: formatImageBytes(measurement.bytes, i18n.language),
              seconds: advice.slow4gSeconds,
            })}
          </>
        )}
      </strong>
      <span>
        {t(`imageAdvice.${advice.level}`, {
          shown: advice.shownWidth,
          ideal: advice.idealWidth,
        })}
      </span>
    </p>
  );
}

/**
 * O TEMA DA VITRINE — e por que ele nasceu como um defeito.
 *
 * A loja publica aplicava a paleta escura por `prefers-color-scheme`, usando os
 * MESMOS tokens do sistema de gestao. Consequencia: todo restaurante aberto num
 * celular no modo escuro aparecia como "um painel administrativo escuro com a
 * logo do dono" — e nao havia campo nenhum para dizer o contrario.
 *
 * Radios nativos, e nao um `<select>`: sao tres opcoes curtas, e o dono precisa
 * VER as tres para entender que "automatico" existe. Dentro de um select, a
 * opcao que ele nao abriu nao existe para ele.
 *
 * A consequencia de cada escolha fica escrita embaixo, e nao dentro do rotulo:
 * tres rotulos com duas linhas viram um paredao que ninguem le.
 */
function ThemeField({
  value,
  disabled,
  onCommit,
}: {
  value: StorefrontConfig["theme"];
  disabled: boolean;
  onCommit: (theme: StorefrontConfig["theme"]) => void;
}) {
  const { t } = useTranslation();
  const options: Array<StorefrontConfig["theme"]> = ["light", "dark", "auto"];

  return (
    <fieldset className="sfp__theme" disabled={disabled}>
      <legend className="sfp__label">
        {t("settings.storefront.identity.themeLabel")}
      </legend>
      <div className="sfp__theme-options">
        {options.map((option) => (
          <label key={option} className="sfp__theme-option">
            <input
              type="radio"
              name="storefront-theme"
              value={option}
              checked={value === option}
              onChange={() => onCommit(option)}
            />
            <span>{t(`settings.storefront.identity.theme.${option}`)}</span>
          </label>
        ))}
      </div>
      <p className="sfp__hint">
        {t(`settings.storefront.identity.themeHint.${value}`)}
      </p>
    </fieldset>
  );
}
