import { operatorErrorMessage } from "../../lib/operator-error";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Copy, ExternalLink, Link2, TriangleAlert } from "lucide-react";
import {
  api,
  type StorefrontConfig,
  type StorefrontConfigInput,
} from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
import { CouponsBlock } from "./CouponsBlock";
import { StorefrontDefenseBlock } from "./StorefrontDefenseBlock";
import { StorefrontIdentityBlock } from "./StorefrontIdentityBlock";
import {
  StorefrontHoursBlock,
  StorefrontPauseBlock,
} from "./StorefrontHoursBlock";
import {
  MAX_PUBLIC_ORDER_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { useToast } from "../../ui/components";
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

/**
 * Os cinco assuntos da loja online.
 *
 * Sao CINCO e nao os dez do plano de produto porque so existem cinco com
 * conteudo real hoje. Aba vazia com nome bonito ("Marketing", "Analytics",
 * "SEO") e promessa que a tela nao cumpre — o dono clica, encontra o nada, e
 * passa a desconfiar das outras nove.
 *
 * A ordem e de FREQUENCIA de uso, nao de importancia: publicar e conferir o
 * link e o que se faz toda semana; mexer em teto de fraude, quase nunca.
 */
const SECTIONS = [
  { id: "visao", label: "settings.storefront.nav.overview" },
  { id: "aparencia", label: "settings.storefront.nav.appearance" },
  { id: "atendimento", label: "settings.storefront.nav.service" },
  { id: "pagamento", label: "settings.storefront.nav.payment" },
  { id: "capacidade", label: "settings.storefront.nav.capacity" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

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
  const toast = useToast();
  const queryClient = useQueryClient();
  const [section, setSection] = useState<SectionId>("visao");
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
        operatorErrorMessage(error, t, t("settings.storefront.saveFailed")),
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
      // O sucesso era MUDO: cada campo grava sozinho no blur, sem botao de
      // salvar, e o dono nao tinha como distinguir "salvou" de "nada
      // aconteceu". Um toast por mutacao concluida — o mesmo padrao do painel
      // de Personalizacao — e nao um por campo tocado: quem ajusta tres tetos
      // em sequencia ve tres confirmacoes, uma por PUT que de fato terminou.
      toast.success(t("settings.storefront.saved"));
      void invalidate();
    },
    onError: (error: unknown) => {
      setFailure(
        operatorErrorMessage(error, t, t("settings.storefront.saveFailed")),
      );
      /*
       * O CACHE OTIMISTA NAO PODE SOBREVIVER A UM PUT QUE FALHOU.
       *
       * O campo de aviso (`notice`) digita direto no cache da query para a
       * tela acompanhar as teclas; se o PUT do blur falha, o cache continua
       * afirmando um aviso que a vitrine NAO tem — e o banner de erro convive
       * na mesma tela com o texto "salvo" que nunca foi. Reler do servidor
       * devolve a tela ao unico estado que ela pode afirmar: o gravado.
       */
      void invalidate();
    },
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
    <div className="sfp" data-sfp-active={section}>
      <header className="sfp__head">
        <h3>{t("settings.storefront.title")}</h3>
        <p>{t("settings.storefront.subtitle")}</p>
      </header>

      {/*
        A PAGINA GIGANTESCA VIRA CINCO ASSUNTOS.
        =======================================
        Eram 2.400 linhas numa rolagem so, misturando aparencia, operacao,
        pagamento, fraude e limites tecnicos — o dono de restaurante abria isto
        e nao sabia onde parar de ler.

        Uma OBJECAO legitima ficou registrada aqui em prosa por quem escreveu o
        bloco de defesa: ele era o segundo da pagina de proposito, porque
        "durante um ataque ninguem rola a tela lendo secao por secao". Continua
        verdade — e e por isso que a navegacao nao piora nada: com ela, o modo
        defensivo fica a UM clique de qualquer ponto, enquanto antes exigia
        rolar por cima de quatro blocos. Um clique e menos que uma rolagem.

        As abas sao de LEITURA, nao de salvamento: cada campo continua gravando
        no `blur`, como antes. Nao ha rascunho a perder ao trocar de assunto —
        se houvesse, trocar de aba viraria uma forma de perder trabalho.
      */}
      <nav className="sfp__nav" aria-label={t("settings.storefront.nav.label")}>
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={
              section === item.id ? "sfp__nav-item is-active" : "sfp__nav-item"
            }
            aria-current={section === item.id ? "true" : undefined}
            onClick={() => setSection(item.id)}
          >
            {t(item.label)}
          </button>
        ))}
      </nav>

      {failure ? (
        <p className="sfp__failure" role="alert">
          <TriangleAlert size={14} /> {failure}
        </p>
      ) : null}

      <section data-sfp-section="visao" className="sfp__block">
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
        <section data-sfp-section="visao" className="sfp__block sfp__block--link">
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
      {/*
        PIX ONLINE — o campo existia no banco e era lido em quatro pontos do
        servico de pedidos, sem NENHUMA tela que gravasse: so dava para ligar
        com SQL direto. Aqui ele passa a ser configuravel.

        A frase de honestidade nao e enfeite, e ela TROCOU DE LADO em
        25/08/2026. Enquanto `release-capabilities.ts` forcava
        `PUBLIC_PIX_ONLINE=false` em producao, ela existia para o dono nao
        concluir que o sistema estava quebrado ao ligar e nao ver Pix na loja.

        Com o canario do Pix a capacidade deixou de ser parede, e este radio
        virou a UNICA coisa entre a loja e um cliente pagando de verdade — sem
        deploy, sem revisao de codigo, no clique. O aviso agora diz o contrario
        (`payment.releaseNotice`), porque manter o texto antigo seria colocar um
        "nao acontece nada" exatamente na frente do gesto que passou a
        acontecer.
      */}
      {/*
        O FUNIL — a primeira vez que o dono consegue ver se o link VENDE.
        Antes so existiam contadores a partir do ticket criado: quantos abriram
        a loja e fecharam a aba era invisivel, e sem a metade de cima nao ha
        conversao.

        A conversao nula (sem visita) mostra um traco, e nao "0%": zero por
        cento afirmaria que ninguem que entrou comprou, e o numero apareceria
        errado justamente na loja recem-publicada, que e quando o dono olha.
      */}
      {/*
        O FUNIL E OPCIONAL NA RESPOSTA, E A TELA PRECISA HONRAR ISSO.

        No servidor o contador de visita entra como `@Optional()`: contar visita
        e observabilidade, e um controller que nao sobe por falta do contador
        seria a observabilidade derrubando a coisa observada. Ler `data.funnel`
        sem guarda desfazia essa decisao no cliente — uma API sem o funil (build
        anterior, rollback, ou o proprio opcional ausente) derrubava a tela de
        Configuracoes INTEIRA no ErrorBoundary, levando junto aparencia,
        atendimento, pagamento e capacidade, que nao dependem de funil nenhum.
      */}
      {data.funnel ? (
      <section data-sfp-section="visao" className="sfp__block">
        <div className="sfp__section-head">
          <h4>{t("settings.storefront.funnel.title")}</h4>
          <p className="sfp__hint">
            {t("settings.storefront.funnel.window", {
              hours: data.funnel.windowHours,
            })}
          </p>
        </div>
        <dl className="sfp__funnel">
          <div>
            <dt>{t("settings.storefront.funnel.visits")}</dt>
            <dd>{data.funnel.visits}</dd>
          </div>
          <div>
            <dt>{t("settings.storefront.funnel.orders")}</dt>
            <dd>{data.funnel.orders}</dd>
          </div>
          <div>
            <dt>{t("settings.storefront.funnel.conversion")}</dt>
            <dd>
              {data.funnel.conversionPercent === null
                ? "—"
                : `${data.funnel.conversionPercent}%`}
            </dd>
          </div>
        </dl>
      </section>
      ) : null}

      <section data-sfp-section="pagamento" className="sfp__block">
        <div className="sfp__section-head">
          <h4>{t("settings.storefront.payment.title")}</h4>
          <p className="sfp__hint">
            {t("settings.storefront.payment.subtitle")}
          </p>
        </div>

        <fieldset className="sfp__theme" disabled={!canManage}>
          <legend className="sfp__label">
            {t("settings.storefront.payment.pixLabel")}
          </legend>
          <div className="sfp__theme-options">
            {(["DISABLED", "OFFERED", "REQUIRED"] as const).map((mode) => (
              <label key={mode} className="sfp__theme-option">
                <input
                  type="radio"
                  name="storefront-pix"
                  value={mode}
                  checked={data.onlinePixMode === mode}
                  onChange={() => update.mutate({ onlinePixMode: mode })}
                />
                <span>
                  {t(`settings.storefront.payment.pix.${mode.toLowerCase()}`)}
                </span>
              </label>
            ))}
          </div>
          <p className="sfp__hint">
            {t(
              `settings.storefront.payment.pixHint.${data.onlinePixMode.toLowerCase()}`,
            )}
          </p>
        </fieldset>

        {/*
          VALE-REFEICAO NA PORTA.

          Fica ABAIXO do Pix online e nao dentro dele porque nao e a mesma
          decisao: o Pix online move dinheiro antes do aceite, o vale e a mesma
          maquininha que ja sai com o entregador.

          ESTE INTERRUPTOR E A SEGUNDA CHAVE, NAO A UNICA. Ate 24/09/2026 este
          comentario dizia que aqui "nao ha capacidade global", e que ligar
          aqui "LIGA de verdade, hoje". Ha: `PUBLIC_VOUCHER_ON_DELIVERY`, na
          env do servidor, e o cliente so ve o vale com as DUAS ligadas
          (public-store.controller.ts, `onDeliveryPayment.voucher`). A trava de
          certificacao dela caiu em 14/09/2026 e o dono decidiu ligar a global
          depois (tarefa 22); enquanto ela estiver desligada, ligar aqui GUARDA
          a politica e nada aparece para o cliente — e esta tela ainda nao diz
          isso ao dono. No dia em que a global virar, toda filial com este
          interruptor ligado passa a oferecer o vale na mesma hora.

          O texto do lado desligado diz o custo, e nao so o estado: "esta
          desligado" nao informa nada a quem nunca soube que podia ligar.
        */}
        <Toggle
          label={t("settings.storefront.payment.voucher.label")}
          hint={
            data.acceptsVoucher
              ? t("settings.storefront.payment.voucher.on")
              : t("settings.storefront.payment.voucher.off")
          }
          checked={data.acceptsVoucher}
          disabled={!canManage}
          onChange={(acceptsVoucher) => update.mutate({ acceptsVoucher })}
        />

        {/*
          CARTAO PAGO NO SITE.

          Fica ao lado do vale e nao dentro do bloco do Pix: sao formas que
          convivem, e uma loja pode oferecer as duas, so uma ou nenhuma. O que
          ele NAO reaproveita do Pix e o interruptor de tres estados — nao
          existe "exigir cartao", porque quem quer o dinheiro antes de produzir
          ja tem o Pix, que e mais barato para a loja e nao vira contestacao
          meses depois.

          Os dois campos de parcelamento so aparecem com o cartao LIGADO, pela
          mesma regra do limiar de Pix logo abaixo: controle inerte na tela e
          um controle que ensina errado.
        */}
        <Toggle
          label={t("settings.storefront.payment.card.label")}
          hint={
            data.acceptsOnlineCard
              ? t("settings.storefront.payment.card.on")
              : t("settings.storefront.payment.card.off")
          }
          checked={data.acceptsOnlineCard}
          disabled={!canManage}
          onChange={(acceptsOnlineCard) =>
            update.mutate({ acceptsOnlineCard })
          }
        />

        {data.acceptsOnlineCard ? (
          <>
            <div className="sfp__pair">
              <NumberField
                label={t("settings.storefront.payment.card.installments")}
                unit={t(
                  "settings.storefront.payment.card.installmentsUnit",
                )}
                value={data.cardMaxInstallments}
                step={1}
                // O teto de 12 e o piso de 1 sao os MESMOS do DTO e do CHECK
                // do banco. Antes o valor fora da faixa era RECORTADO em
                // silencio (digitar 20 gravava 12 sem aviso); agora ele vira
                // erro no campo — o servidor continua sendo a autoridade.
                min={1}
                max={12}
                disabled={!canManage}
                onCommit={(cardMaxInstallments) =>
                  update.mutate({ cardMaxInstallments })
                }
              />
              <MoneyField
                label={t("settings.storefront.payment.card.minInstallment")}
                valueCents={data.cardMinInstallmentCents}
                // O teto proprio deste campo e o maior pedido que o LINK
                // aceita, nao o teto da plataforma (R$ 100 mil): um piso por
                // parcela acima da maior sacola possivel nao configura nada —
                // ele so apaga o parcelamento inteiro sem dizer por que.
                maxCents={data.maxOrderCents}
                disabled={!canManage}
                onCommit={(cardMinInstallmentCents) =>
                  update.mutate({ cardMinInstallmentCents })
                }
              />
            </div>
            <p className="sfp__hint">
              {t("settings.storefront.payment.card.installmentsHint")}{" "}
              {t("settings.storefront.payment.card.minInstallmentHint")}
            </p>
            <p className="sfp__note">
              <TriangleAlert size={14} aria-hidden="true" />
              {t("settings.storefront.payment.card.releaseNotice")}
            </p>
          </>
        ) : null}

        {/* O limiar so faz sentido quando a exigencia e POR VALOR. Mostra-lo
            nos outros dois modos seria oferecer um controle inerte. */}
        {data.onlinePixMode === "REQUIRED" ? (
          <>
            <MoneyField
              label={t("settings.storefront.payment.prepayAbove")}
              valueCents={data.prepayAboveCents}
              disabled={!canManage}
              onCommit={(prepayAboveCents) =>
                update.mutate({ prepayAboveCents })
              }
            />
            {/*
              PISO ZERO JA E "SO ONLINE" — e ninguem tinha como saber disso.

              A comparacao e `total > piso` dos dois lados, entao um piso zero
              torna a exigencia valida para todo pedido: dinheiro, cartao na
              porta e vale somem da tela do cliente. Isso e um comportamento
              real e provado, mas ate aqui era uma DEDUCAO — o dono lia
              "exigir acima de R$ 0,00" e nao tinha como concluir que acabara
              de fechar a loja para pagamento na entrega.

              A frase e o conserto, e nao um interruptor novo. Um "so online"
              ao lado do piso seria uma SEGUNDA regra decidindo a mesma coisa,
              e as duas divergiriam no primeiro ajuste — marcada "so online" e
              com piso em R$ 50, ninguem saberia dizer qual vale.
            */}
            {data.prepayAboveCents === 0 ? (
              <p className="sfp__hint" role="note">
                {t("settings.storefront.payment.onlineOnly")}
              </p>
            ) : null}
          </>
        ) : null}

        {/*
          RETENCAO DE PAGAMENTO ONLINE — invariante, nao preferencia.

          O campo antigo segue no contrato da API para compatibilidade com
          clientes e bancos ja provisionados, mas nao decide mais se a cozinha
          recebe um pedido sem liquidacao. Exibir um interruptor gravavel aqui
          seria prometer uma escolha que o backend corretamente ignora.
        */}
        <div className="sfp__toggle" role="note">
          <div className="sfp__toggle-text">
            <span className="sfp__label">
              {t("settings.storefront.payment.paymentFirst.label")}
            </span>
            <p className="sfp__hint">
              {t("settings.storefront.payment.paymentFirst.enforced")}
            </p>
          </div>
          <Check size={18} aria-hidden="true" />
        </div>

        <p className="sfp__note">
          <TriangleAlert size={14} aria-hidden="true" />
          {t("settings.storefront.payment.releaseNotice")}
        </p>
      </section>

      {/*
        O QUE SE PAGA NA PORTA — bloco proprio, e nao mais uma linha no de cima.

        As duas coisas nao sao a mesma: a secao anterior descreve dinheiro que
        entra ANTES, dentro do site, com cobranca e estorno; esta descreve o que
        acontece quando o entregador toca a campainha. Junta-las obrigaria quem
        le a saber que "vale-refeicao" nao e pagamento online.

        AS TRES NASCEM LIGADAS e sao o padrao do delivery brasileiro. Quem quer
        a loja so-online desliga as tres aqui e liga o Pix (e/ou o cartao) na
        secao de cima — e o servidor recusa desligar TUDO, porque uma loja sem
        nenhuma forma de pagamento fica no ar mostrando uma lista vazia ao
        cliente que ja montou a sacola inteira.
      */}
      {/*
        `data-sfp-section="pagamento"`, o MESMO valor da secao de cima e nao um
        terceiro: o seletor de abas casa com `~=` (lista de palavras separadas
        por espaco), entao um valor proprio como "pagamento-na-porta" nao
        casaria com aba nenhuma — o bloco existiria no DOM e ficaria escondido
        em todas elas. Sao dois blocos do mesmo assunto para quem opera, e uma
        aba so para quem procura.
      */}
      <section data-sfp-section="pagamento" className="sfp__block">
        <h3 className="sfp__title">
          {t("settings.storefront.onDelivery.title")}
        </h3>
        <p className="sfp__hint">{t("settings.storefront.onDelivery.hint")}</p>

        <Toggle
          label={t("settings.storefront.onDelivery.cash.label")}
          hint={
            data.acceptsCashOnDelivery
              ? t("settings.storefront.onDelivery.cash.on")
              : t("settings.storefront.onDelivery.cash.off")
          }
          checked={data.acceptsCashOnDelivery}
          disabled={!canManage}
          onChange={(acceptsCashOnDelivery) =>
            update.mutate({ acceptsCashOnDelivery })
          }
        />
        <Toggle
          label={t("settings.storefront.onDelivery.card.label")}
          hint={
            data.acceptsCardOnDelivery
              ? t("settings.storefront.onDelivery.card.on")
              : t("settings.storefront.onDelivery.card.off")
          }
          checked={data.acceptsCardOnDelivery}
          disabled={!canManage}
          onChange={(acceptsCardOnDelivery) =>
            update.mutate({ acceptsCardOnDelivery })
          }
        />
        <Toggle
          label={t("settings.storefront.onDelivery.pix.label")}
          hint={
            data.acceptsPixOnDelivery
              ? t("settings.storefront.onDelivery.pix.on")
              : t("settings.storefront.onDelivery.pix.off")
          }
          checked={data.acceptsPixOnDelivery}
          disabled={!canManage}
          onChange={(acceptsPixOnDelivery) =>
            update.mutate({ acceptsPixOnDelivery })
          }
        />
      </section>

      <div data-sfp-section="capacidade">
      <StorefrontDefenseBlock
        data={data}
        disabled={!canManage}
        pending={update.isPending}
        branchId={user?.branchId ?? null}
        onCommit={(patch) => update.mutate(patch)}
      />
      </div>

      <section data-sfp-section="visao" className="sfp__block">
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

      <section data-sfp-section="atendimento" className="sfp__block sfp__grid">
        <MoneyField
          label={t("settings.storefront.minOrder")}
          valueCents={data.minOrderCents}
          disabled={!canManage}
          onCommit={(minOrderCents) =>
            update.mutate({ minOrderCents })
          }
        />
        {/*
          OS DOIS TEMPOS VIAJAM NO MESMO PUT — e este e o conserto de um furo
          real, nao um capricho.

          A guarda do servidor contra min > max so dispara quando os DOIS
          campos vem no MESMO corpo (`storefront-admin.service.ts`). Como cada
          campo daqui gravava sozinho no blur, a guarda nunca via o par: dava
          para gravar minimo 60 / maximo 30 em dois PUTs verdes, e a loja
          publica passava a prometer um intervalo de preparo de tras para
          frente. Cada commit agora leva o irmao LIDO DO ESTADO GRAVADO, e o
          `validate` barra o par invertido aqui mesmo, apontando o campo.
        */}
        <NumberField
          label={t("settings.storefront.prepMin")}
          unit={t("settings.storefront.unitMinutes")}
          value={data.prepMinutesMin}
          step={5}
          min={1}
          max={240}
          disabled={!canManage}
          validate={(value) =>
            value > data.prepMinutesMax
              ? t("settings.storefront.prepOrder.minAboveMax", {
                  max: data.prepMinutesMax,
                })
              : null
          }
          onCommit={(prepMinutesMin) =>
            update.mutate({
              prepMinutesMin,
              prepMinutesMax: data.prepMinutesMax,
            })
          }
        />
        <NumberField
          label={t("settings.storefront.prepMax")}
          unit={t("settings.storefront.unitMinutes")}
          value={data.prepMinutesMax}
          step={5}
          min={1}
          max={240}
          disabled={!canManage}
          validate={(value) =>
            value < data.prepMinutesMin
              ? t("settings.storefront.prepOrder.maxBelowMin", {
                  min: data.prepMinutesMin,
                })
              : null
          }
          onCommit={(prepMinutesMax) =>
            update.mutate({
              prepMinutesMin: data.prepMinutesMin,
              prepMinutesMax,
            })
          }
        />
      </section>

      {/*
        HORARIO DE FUNCIONAMENTO (C1) — a UI que faltava para um backend
        completo. Sem faixa cadastrada a loja publica cai no fallback de turno
        do PDV: abre e fecha junto com o CAIXA, num horario que nenhum cliente
        conhece. Os dois blocos tem query propria (mesma chave, um fetch): o
        retrato de horarios nao vem no `storefront-config` e coloca-lo la
        obrigaria este painel inteiro a recarregar a cada faixa salva.

        Dois wrappers, e nao um: cada filho direto de `.sfp` recebe o `gap` do
        grid — dentro de um wrapper so, os dois blocos ficariam colados.
      */}
      <div data-sfp-section="atendimento">
        <StorefrontHoursBlock token={token} canManage={canManage} />
      </div>
      <div data-sfp-section="atendimento">
        <StorefrontPauseBlock token={token} canManage={canManage} />
      </div>

      {/* PROMOCOES. Cinco rotas de CRUD de cupom existiam, testadas, e nenhuma
          tela do admin as chamava — o modulo prometia uma administracao que
          nunca nasceu. Mora aqui e nao em aba propria porque e onde o SERVIDOR
          ja disse que cupom mora: `v1/storefront/coupons`, ao lado de `config`,
          com `branch.manage` — a mesma permissao que este painel inteiro exige,
          e por isso `canManage` serve sem prop nova. */}
      <CouponsBlock token={token} canManage={canManage} />

      {/* PZ1: logo, capa e "sobre" com a previa do que o cliente ve. Ate aqui a
          unica personalizacao visual do produto existia inteira no servidor e
          nao tinha um campo sequer na tela. */}
      <div data-sfp-section="aparencia">
        <StorefrontIdentityBlock
          data={data}
          storeName={storeName}
          disabled={!canManage}
          onCommit={(patch) => update.mutate(patch)}
        />
      </div>

      <section data-sfp-section="atendimento" className="sfp__block">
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
        <section data-sfp-section="visao" className="sfp__block">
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

/**
 * A FAIXA DO SERVIDOR MORA NO CAMPO, e o erro aparece NO campo.
 *
 * Antes, `min={0}` valia para os tres usos e nenhum teto existia: o DTO aceita
 * preparo de 1 a 240 e parcelas de 1 a 12, entao "0 minutos" ou "300 minutos"
 * passavam daqui e voltavam como um 400 cru no banner do topo — longe do campo
 * que o causou, na lingua do validador. Agora cada uso declara a faixa REAL do
 * DTO, e o valor fora dela vira uma frase ao lado do proprio campo, sem ida a
 * rede. O servidor continua sendo a autoridade; aqui so se evita a viagem.
 *
 * `validate` e a regra que UMA faixa nao expressa (min > max entre DOIS
 * campos): devolve a frase do erro, ou null para deixar passar.
 */
function NumberField({
  label,
  unit,
  value,
  step,
  min,
  max,
  disabled,
  onCommit,
  validate,
}: {
  label: string;
  unit: string;
  value: number;
  step: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  validate?: (value: number) => string | null;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(String(value));
    setError(null);
  }, [value]);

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
          min={min}
          max={max}
          disabled={disabled}
          aria-invalid={error !== null || undefined}
          onChange={(event) => setDraft(event.target.value)}
          // Salva ao SAIR do campo, nao a cada tecla: digitar "20" nao pode
          // gravar "2" no caminho.
          onBlur={() => {
            const parsed = Number(draft);
            if (!Number.isFinite(parsed)) {
              setDraft(String(value));
              setError(null);
              return;
            }
            const rounded = Math.round(parsed);
            if (rounded < min || rounded > max) {
              setError(
                t("settings.storefront.defense.outOfRange", { min, max }),
              );
              return;
            }
            const custom = validate?.(rounded) ?? null;
            if (custom) {
              setError(custom);
              return;
            }
            setError(null);
            if (rounded !== value) onCommit(rounded);
          }}
        />
      </div>
      {error !== null && <small role="alert">{error}</small>}
    </label>
  );
}

function MoneyField({
  label,
  valueCents,
  maxCents = MAX_PUBLIC_ORDER_CENTS,
  disabled,
  onCommit,
}: {
  label: string;
  valueCents: number;
  /** Teto proprio do campo. Sem ele, vale o teto da plataforma. */
  maxCents?: number;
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
    maxCents,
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
