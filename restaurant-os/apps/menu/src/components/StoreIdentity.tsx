import { useEffect, useState } from 'react';
import type { Store } from '../api';
import { Icon } from './Icon';
import { initialsOf } from '../state/menu-view';
import { nextOpenView } from '../state/next-open';
import type { StoreAvailabilityObservation } from '../state/store-availability';
import { Sheet } from './Sheet';
import { StoreContact } from './StoreContact';
import { t } from '../strings';

/**
 * A IDENTIDADE DA LOJA, EM TRÊS SUPERFÍCIES.
 *
 * Antes havia uma só, e ela era renderizada em TODOS os passos: capa, logo,
 * nome, estado, aviso e "Sobre o restaurante" apareciam de novo no fechamento e
 * na confirmação. Medido em 375×812: **532px — 66% do viewport — de apresentação
 * repetida antes de "Finalizar pedido"**. Quem está pagando não precisa ser
 * reapresentado ao restaurante.
 *
 * E "Sobre o restaurante" vinha ANTES do cardápio. Com capa, descrição e um
 * cliente que já pediu antes, o primeiro produto começava a **1263px — 1,56
 * viewport** de rolagem. A pessoa abriu o link para pedir comida e via, nesta
 * ordem, uma foto, um cartão de visita, um texto institucional e o histórico
 * dela mesma.
 *
 * As três superfícies agora são:
 *
 *   `StoreHero`      capa + nome + estado + prazo + aviso. **Só no cardápio.**
 *   `StoreBar`       barra compacta que aparece ao rolar: marca, estado, busca,
 *                    sacola. É o que sobra da identidade depois do topo.
 *   `StoreInfoDrawer` "Sobre", endereço, telefone, histórico e o crédito da
 *                    plataforma. Sob demanda, atrás de um botão.
 *
 * O cabeçalho `<h1>` vive no hero, e o hero só existe no cardápio — então
 * "exatamente um `<h1>` por tela" passa a ser garantido pela ESTRUTURA e não por
 * uma bandeira `primary` que qualquer chamador podia passar errado. Fechamento e
 * confirmação já têm o `<h1>` deles.
 */

/**
 * A CAPA — 1200x630, o mesmo recorte que WhatsApp e Instagram usam na prévia.
 *
 * Três decisões, e cada uma evita um jeito de a loja ficar pior COM a capa do
 * que sem ela:
 *
 * 1. FALHA VOLTA AO ESTADO SEM CAPA. O endereço é colado de fora — Google
 *    Imagens, Drive, um site que sai do ar. Esses links expiram e bloqueiam
 *    hotlink. Uma faixa rasgada no topo faz a loja parecer abandonada; sumir em
 *    silêncio devolve exatamente a tela que existia antes do campo.
 *
 * 2. `width`/`height` reservam a proporção antes de o byte chegar. Sem eles a
 *    capa empurra o cardápio para baixo ao carregar, e o toque que a pessoa já
 *    tinha mirado cai noutro produto — é CLS que vira pedido errado.
 *
 * 3. `alt=""` e `aria-hidden`. É decoração: o nome da loja está no `h1` logo
 *    abaixo, e um leitor de tela anunciando "capa de Mel" antes do nome só
 *    atrasa quem já sabe onde está.
 */
function StoreCover({ store }: { store: Store }) {
  const [failed, setFailed] = useState(false);
  const url = store.coverUrl;

  // `https:` porque a CSP da página é `img-src 'self' data: https:` — um
  // endereço `http://` seria bloqueado pelo navegador e o cliente veria um vazio
  // sem explicação. O painel já avisa isso na hora de colar; aqui é a rede.
  if (!url || !/^https:\/\//i.test(url)) return null;

  if (failed) {
    return (
      <div className="shop-cover" aria-hidden="true">
        <div className="shop-cover__fallback">
          <span>{initialsOf(store.name)}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="shop-cover" aria-hidden="true">
      <img
        src={url}
        alt=""
        width={1200}
        height={630}
        sizes="100vw"
        loading="eager"
        fetchPriority="high"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
      {/*
        O VÉU (scrim) é um IRMÃO absoluto da imagem, nunca um pai de texto:
        `background-image`/gradiente em ANCESTRAL de texto torna o contraste
        IMENSURÁVEL e reprova a catraca do gate de navegador. Por isso o texto
        do hero mora FORA da capa, logo abaixo dela — o véu só assenta a foto
        na página e dá chão para a logo sobreposta.
      */}
      <i className="shop-cover__scrim" />
    </div>
  );
}

function StoreMark({ store, small }: { store: Store; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  const className = small ? 'shop-mark is-small' : 'shop-mark';

  if (store.logoUrl && !failed) {
    return (
      <img
        className={className}
        src={store.logoUrl}
        alt=""
        onError={() => setFailed(true)}
        loading="eager"
        decoding="async"
        width={small ? 36 : 64}
        height={small ? 36 : 64}
        referrerPolicy="no-referrer"
      />
    );
  }

  // Sem logo, as iniciais no campo de cor da marca. É identidade de verdade
  // (constante, do restaurante) e não um ícone genérico de garfo e faca.
  return (
    <span className={`${className} is-fallback`} aria-hidden="true">
      {initialsOf(store.name)}
    </span>
  );
}

function stateLabelOf(availability: StoreAvailabilityObservation): string {
  if (availability.state === 'open') return t.store.openNow;
  if (availability.state === 'closed') return t.store.closedNow;
  if (availability.state === 'stale') return t.store.statusStale;
  return t.store.statusChecking;
}

function closedReason(reason: string | null): string | null {
  if (reason === 'CLOSED_BY_SCHEDULE') return t.store.closedBySchedule;
  if (reason === 'CLOSED_BY_PAUSE') return t.store.closedByPause;
  if (reason === 'NO_SHIFT') return t.store.noShift;
  return null;
}

/**
 * O TOPO DO CARDÁPIO — e só do cardápio.
 *
 * Responde às três perguntas dos primeiros segundos (que loja é esta, ela está
 * aberta, como o pedido chega) e sai da frente. O que era prosa institucional
 * virou um botão: quem quer saber a história do restaurante toca "Informações";
 * quem quer jantar rola meia tela a menos.
 */
export function StoreHero({
  store,
  availability,
  skeletonVisible = true,
  onOpenInfo,
  side = null,
}: {
  store: Store | null;
  availability: StoreAvailabilityObservation;
  /**
   * O esqueleto é ADIADO pelo App: carga rápida pinta direto o cabeçalho
   * real (nenhuma troca, nenhum salto de layout); só a carga lenta ganha o
   * esqueleto — sobre a página ainda vazia, onde nada existente se move.
   */
  skeletonVisible?: boolean;
  onOpenInfo: () => void;
  /**
   * A COLUNA DIREITA do cartão (Tela 04 do mockup, .d-side): no desktop o
   * seletor de modalidade mora DENTRO do cartão de identidade. Quem decide o
   * que entra (e em qual viewport) é o App — este componente só dá o lugar.
   * Renderizada também no esqueleto, para a chegada dos dados não empurrar o
   * cartão (CLS).
   */
  side?: React.ReactNode;
}) {
  const open = availability.state === 'open';
  /*
   * O "QUANDO ABRE" do cartão fechado (veredito 28/08, 3ª rodada): a conta —
   * hoje/amanhã/dia, e quanto falta — mora em `state/next-open.ts`, pura e
   * com teste. `Date.now()` na renderização é suficiente porque o poll de
   * disponibilidade re-renderiza o cartão a cada ciclo: a contagem anda
   * sozinha, sem cronômetro próprio.
   */
  const opening =
    availability.state === 'closed' && availability.nextOpenAt && store
      ? nextOpenView(
          availability.nextOpenAt,
          Date.now(),
          store.locale,
          store.timezone,
        )
      : null;

  if (!store) {
    if (!skeletonVisible) return null;
    return (
      <header className="shop-identity" aria-busy="true">
        <div className="shop-identity__inner">
          <div className="shop-skeleton shop-skeleton--logo" />
          <div className="shop-identity__text">
            <div className="shop-skeleton shop-skeleton--title" />
            <div className="shop-skeleton shop-skeleton--line" />
          </div>
          {/*
            O BOTAO REAL, desabilitado — nao um retangulo cinza. O motivo e
            CLS: em 360px o botao nao cabe na primeira linha e QUEBRA para uma
            segunda; um placeholder de largura chutada quebra diferente do
            botao de verdade e o cabecalho muda de altura quando os dados
            chegam — a pagina inteira pula sob o dedo. O botao real quebra
            IGUAL nos dois estados, em qualquer largura e escala de texto.
          */}
          <button
            type="button"
            className="shop-identity__info"
            disabled
            aria-label={t.store.infoAction}
          >
            <Icon name="info" />
          </button>
          {side ? <div className="shop-identity__side">{side}</div> : null}
        </div>
      </header>
    );
  }

  const closedDetail =
    availability.state === 'closed' ? closedReason(availability.reason) : null;

  /*
   * A MESMA guarda do StoreCover (https, senão a CSP bloqueia): quem decide
   * entre capa e FAIXA é o hero, porque a faixa só existe quando capa nenhuma
   * vai montar. É um fundo decorativo (irmão do cartão, nunca ancestral de
   * texto) que faz a marca abraçar o topo mesmo sem foto — o cartão branco de
   * identidade pousa sobre ela do mesmo jeito que pousa sobre a capa.
   */
  const hasCover = Boolean(
    store.coverUrl && /^https:\/\//i.test(store.coverUrl),
  );

  return (
    <>
      {hasCover ? (
        <StoreCover store={store} />
      ) : (
        <div className="shop-identity__band" aria-hidden="true">
          {/* O CARDUME da capa sem foto (mockup .cover .fishes): traco
              decorativo sobre o gradiente quente — a paridade pinta os dois
              na cor da marca da filial. */}
          <svg
            className="shop-identity__fishes"
            viewBox="0 0 390 172"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M40 40c14-11 30-11 44 0-14 11-30 11-44 0Zm44 0 12-8v16l-12-8Z" />
            <path d="M300 120c11-9 24-9 35 0-11 9-24 9-35 0Zm35 0 10-6v12l-10-6Z" />
            <path d="M120 140c9-7 19-7 28 0-9 7-19 7-28 0Zm28 0 8-5v10l-8-5Z" />
            <circle cx="95" cy="36" r="1.6" />
            <circle cx="342" cy="116" r="1.4" />
            <circle cx="155" cy="137" r="1.3" />
          </svg>
        </div>
      )}
      <header className="shop-identity">
        <div className="shop-identity__inner">
          <StoreMark store={store} />

          <div className="shop-identity__text">
            {/*
              O KICKER do cartao de identidade (Onda Paridade, Tela 01): a
              etiqueta uppercase ACIMA do nome. So existe quando o payload
              traz descricao — conteudo REAL da filial, nunca texto inventado.
              Uma linha com reticencias: e etiqueta, nao prosa (a prosa
              inteira continua na gaveta de Informacoes).
            */}
            {store.description ? (
              <p className="shop-identity__kicker" aria-hidden="true">
                {store.description}
              </p>
            ) : null}
            {/*
              O alvo de foco do passo "cardápio". A troca de passo leva o foco
              ao título do passo novo — sem isso ele caía no `body` e quem
              navega por teclado recomeçava do topo do documento a cada tela.

              O "i" DE INFORMACOES mora AO LADO DO NOME (veredito 28/08, 2a
              rodada): nem linha propria, nem chip na fileira de pilulas — um
              circulo quieto de 44px que pertence a identidade.
            */}
            <span className="shop-identity__titlerow">
              <h1 data-step-title="menu" tabIndex={-1}>
                {store.name}
              </h1>
              <button
                type="button"
                className="shop-identity__info"
                onClick={onOpenInfo}
                aria-label={t.store.infoAction}
              >
                <Icon name="info" />
              </button>
            </span>

            {/*
              A MODALIDADE NAO E REPETIDA AQUI.
              O seletor "Como voce quer receber" agora vive logo abaixo, no topo
              do cardapio — dizer "Retirada no balcao" nesta linha e de novo cem
              pixels adiante nao informa duas vezes, informa que uma das duas e
              rotulo e a outra e controle, e o cliente tem de descobrir qual.
              Aqui fica so o que o seletor NAO responde: se da para pedir agora e
              em quanto tempo fica pronto.
            */}
            <p className="shop-identity__ops">
              {/*
                O ESTADO AINDA NAO CONFERIDO e um PILL de largura fixa, nao a
                frase "Conferindo se esta aberto". O motivo e CLS medido: a
                frase longa QUEBRA a linha de operacao (e empurra o botao de
                informacoes para outra fileira), e quando o status chega o
                rotulo encolhe para "Aberto agora" — a linha desquebra, o
                prazo salta 114px de coluna e a pagina inteira sobe 27px sem
                nenhum gesto do cliente. O gate mediu exatamente esse pulo
                como 0.125 de CLS. O pill tem a largura do rotulo final, entao
                o header nasce com a geometria em que vai ficar; a frase
                continua existindo para o leitor de tela, onde nunca quebrou
                linha nenhuma.
              */}
              {availability.state === 'unknown' ? (
                <>
                  <span
                    className="shop-skeleton shop-ops-pending"
                    aria-hidden="true"
                  />
                  <span className="shop-sr">{stateLabelOf(availability)}</span>
                </>
              ) : (
                <span
                  className={
                    open ? 'shop-state-dot is-open' : 'shop-state-dot is-closed'
                  }
                >
                  <i aria-hidden="true" />
                  {stateLabelOf(availability)}
                </span>
              )}
              <span aria-hidden="true">·</span>
              {/* O prazo em PÍLULA neutra (Onda Beleza): o separador "·" some
                  por CSS entre pílulas, mas segue no DOM para o texto corrido
                  do leitor de tela continuar pontuado. */}
              <span className="shop-ops-pill">
                {/* O relogio da Tela 01: desenho ao lado do prazo. */}
                <Icon name="clock" />
                {t.store.prepReady(store.prepMinutes.min, store.prepMinutes.max)}
              </span>
            </p>

            {/*
              A LOJA FECHADA responde a única pergunta de quem chegou agora:
              QUANDO abre. Uma faixa própria — relógio, "Abre hoje às 19:16"
              em destaque, o motivo em voz baixa e, quando falta pouco, a
              pílula com a contagem ("em 2 h 15 min"). A linha corrida
              anterior obrigava o cliente a saber que dia é e fazer a conta.
            */}
            {availability.state === 'closed' && (opening || closedDetail) ? (
              <div className="shop-identity__closed">
                <span
                  className="shop-identity__closed-icon"
                  aria-hidden="true"
                >
                  <Icon name="clock" />
                </span>
                <p className="shop-identity__closed-text">
                  <strong>
                    {opening
                      ? opening.kind === 'today'
                        ? t.store.opensToday(opening.time)
                        : opening.kind === 'tomorrow'
                          ? t.store.opensTomorrow(opening.time)
                          : t.store.opensOn(opening.weekday, opening.time)
                      : closedDetail}
                  </strong>
                  {opening && closedDetail ? (
                    <small>{closedDetail}</small>
                  ) : null}
                </p>
                {opening?.countdown ? (
                  <span className="shop-identity__closed-eta">
                    {t.store.opensCountdown(opening.countdown)}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {side ? <div className="shop-identity__side">{side}</div> : null}
        </div>

        {/*
          O AVISO DA LOJA — um, e no fim do cabeçalho.
          Fica depois do estado e do prazo de propósito: é a informação que o
          restaurante quis acrescentar, não a que decide se dá para pedir.
        */}
        {store.notice ? (
          <p className="shop-identity__notice" role="status">
            {store.notice}
          </p>
        ) : null}
      </header>
    </>
  );
}

/**
 * A BARRA COMPACTA que aparece ao rolar.
 *
 * Devolve as duas ações que a pessoa procura quando já está no meio do
 * cardápio — buscar e ver o pedido — e o estado da loja, que é o único fato do
 * topo que continua valendo enquanto ela escolhe.
 *
 * Nunca carrega `<h1>`: o título da tela é o do hero, e um segundo `<h1>` faria
 * o leitor de tela anunciar dois títulos de página para o mesmo documento.
 */
export function StoreBar({
  store,
  availability,
  itemCount,
  compact,
  onSearch,
  onOpenOrder,
}: {
  store: Store | null;
  availability: StoreAvailabilityObservation;
  itemCount: number;
  /**
   * Quem observa o sentinela agora e o App (useStickyHeader): o sentinela
   * mudou de casa para DEPOIS da busca do fluxo — a barra so nasce quando a
   * busca do hero ja saiu da tela, senao ficavam duas "buscas" visiveis por
   * ~125px de rolagem (veredito 28/08, captura do dono).
   */
  compact: boolean;
  /**
   * Ausente nos passos que NÃO têm busca. A lupa era renderizada nos quatro
   * passos e o `searchRef` apontava para um input já desmontado em dois deles:
   * um botão morto no lugar mais visível da barra. Botão que não faz nada é
   * pior que botão que não existe — ele consome o único gesto que a pessoa
   * tinha em mente.
   */
  onSearch?: () => void;
  onOpenOrder: () => void;
}) {
  const open = availability.state === 'open';

  return (
    <>
      <div
        className={compact ? 'shop-sticky is-visible' : 'shop-sticky'}
        aria-hidden={!compact}
      >
        {store ? (
          <div className="shop-sticky__inner">
            <StoreMark store={store} small />
            <div className="shop-sticky__text">
              <strong>{store.name}</strong>
              <span
                className={
                  open ? 'shop-state-dot is-open' : 'shop-state-dot is-closed'
                }
              >
                <i aria-hidden="true" />
                {stateLabelOf(availability)}
              </span>
            </div>
            {onSearch ? (
              <button
                type="button"
                className="shop-sticky__action"
                onClick={onSearch}
                tabIndex={compact ? 0 : -1}
                aria-label={t.menu.searchPlaceholder}
              >
                <SearchGlyph />
              </button>
            ) : null}
            {itemCount > 0 ? (
              <button
                type="button"
                className="shop-sticky__action is-order"
                onClick={onOpenOrder}
                tabIndex={compact ? 0 : -1}
                aria-label={t.cart.openWithCount(itemCount)}
              >
                <BagGlyph />
                <b>{itemCount}</b>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

/**
 * TUDO QUE SAIU DO TOPO.
 *
 * "Sobre o restaurante", endereço, telefone e o crédito da plataforma. Reusa o
 * `Sheet` em vez de desenhar outra camada: foco preso, Escape fecha, o foco
 * volta para o botão que abriu, e a página de trás fica `inert`. Uma segunda
 * implementação de modal foi historicamente o motivo de o Escape fechar uma
 * camada e não a outra.
 */
export function StoreInfoDrawer({
  store,
  onClose,
  children,
}: {
  store: Store;
  onClose: () => void;
  /** O histórico deste aparelho, que só o `App` sabe montar. */
  children?: React.ReactNode;
}) {
  return (
    <Sheet title={t.store.infoTitle} onClose={onClose}>
      <div className="shop-info">
        {store.description ? (
          <section className="shop-info__block">
            <h3>{t.store.aboutTitle}</h3>
            <p>{store.description}</p>
          </section>
        ) : null}

        {store.addressLabel ? (
          <section className="shop-info__block">
            <h3>{t.store.addressTitle}</h3>
            <p>{store.addressLabel}</p>
            {/*
              "Como chegar" é um link para o mapa do aparelho e não um mapa
              embutido: embutir custaria bytes e um provedor a mais na CSP, para
              entregar menos do que o app de mapas que a pessoa já tem aberto.
            */}
            <a
              className="shop-info__link"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                store.addressLabel,
              )}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t.store.directions}
            </a>
          </section>
        ) : null}

        {/*
          O telefone reusa `StoreContact` em vez de montar outro `tel:`. Ele
          normaliza para `+55` e some sozinho quando a filial nao publicou
          numero — um `href` montado aqui a mao produziria um numero que o
          discador do celular nao completa, e o cliente descobriria isso no
          momento em que ja precisava da loja.
        */}
        {/* `StoreContact` devolve `null` sem telefone publicado — sem esta
            guarda a gaveta mostraria o titulo "Telefone" sobre o vazio. */}
        {store.contactPhone ? (
          <section className="shop-info__block">
            <h3>{t.store.phoneTitle}</h3>
            <StoreContact store={store} />
          </section>
        ) : null}

        {/*
          NAO ha bloco de prazo nem de pedido minimo aqui. O prazo ja esta no
          cabecalho da loja, e o minimo ja e dito onde ele decide alguma coisa —
          na sacola, como "Faltam R$ 12,00", e na barra inferior. Repetir os dois
          na gaveta seria um terceiro lugar para a mesma informacao ficar
          desatualizada.
        */}
        {children}

        <p className="shop-platform-credit">{t.store.platformCredit}</p>
      </div>
    </Sheet>
  );
}

/**
 * Passou do cabeçalho?
 *
 * `IntersectionObserver` sobre um sentinela, com fallback para `scroll` quando
 * o navegador não tem o observer. Medir a posição a cada quadro custaria
 * trabalho de layout em toda rolagem, numa tela que precisa caber em 200ms de
 * INP.
 *
 * Exportado (veredito 28/08): o sentinela agora e renderizado pelo
 * MenuScreen, DEPOIS da busca do fluxo — e o MenuScreen monta mais tarde que
 * o App. Por isso o ref e um CALLBACK que rearma o observer quando o
 * elemento troca de identidade, e nao um ref mudo que o efeito unico nunca
 * reveria.
 */
export function useStickyHeader() {
  const [compact, setCompact] = useState(false);
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sentinel) {
      setCompact(false);
      return;
    }
    const Observer = (
      window as Window & {
        IntersectionObserver?: typeof IntersectionObserver;
      }
    ).IntersectionObserver;
    if (typeof Observer !== 'function') {
      const onScroll = () =>
        setCompact(sentinel.getBoundingClientRect().top < 0);
      onScroll();
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => window.removeEventListener('scroll', onScroll);
    }
    const observer = new Observer(([entry]) => {
      setCompact(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel]);

  return { compact, sentinelRef: setSentinel };
}

function SearchGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="10.8" cy="10.8" r="6.6" />
      <path d="M15.6 15.6l4.8 4.8" />
    </svg>
  );
}

function BagGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5.4 7.8h13.2l-1.2 11.4h-10.8l-1.2-11.4Z" />
      <path d="M9 7.8V6a3 3 0 0 1 6 0v1.8" />
    </svg>
  );
}
