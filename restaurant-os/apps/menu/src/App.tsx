import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  newClientRequestId,
  SHOP_REFUSED,
  ShopError,
  type Fulfillment,
  type MenuCategory,
  type MenuItem,
  type OnlineCharge,
  type OrderStatus,
  type PaymentIntent,
  type Quote,
  type Store,
} from "./api";
import { OrderFooter, OrderPanel } from "./components/OrderPanel";
import {
  ProductConfigurator,
  type ConfiguratorDraft,
} from "./components/ProductConfigurator";
import { Sheet } from "./components/Sheet";
import { StoreIdentity } from "./components/StoreIdentity";
import { PublicErrorBoundary } from "./components/PublicErrorBoundary";
import { money } from "./format";
import {
  AddressStep,
  EMPTY_ADDRESS_FORM,
  type AddressForm,
} from "./screens/AddressStep";
import { CheckoutScreen } from "./screens/CheckoutScreen";
import { DoneScreen } from "./screens/DoneScreen";
import { MenuScreen } from "./screens/MenuScreen";
import { ACCENT_STYLE_ID, accentStyleSheet } from "./state/accent";
import { useCart, type CartChange, type CartLine } from "./state/cart";
import { forgetCustomer, readCustomer, writeCustomer } from "./state/customer";
import { stepFromOrderStatus } from "./state/journey";
import { maximumOrderState, minimumOrderState } from "./state/menu-view";
import { extraCents, fromChoices, summarize } from "./state/modifiers";
import {
  forgetOrders,
  readOrders,
  rebuildCart,
  rememberOrder,
  type PastOrder,
} from "./state/order-history";
import { createQuoteMemory, type QuoteMemory } from "./state/quote-session";
import {
  bootRoute,
  pathFor,
  routeFromPath,
  slugFromPath,
  type Step,
} from "./state/steps";
import { t } from "./strings";

/**
 * Nome da forma de pagamento na confirmação. Mesmas três do backend, com o
 * texto seguindo a MODALIDADE — pelo mesmo motivo do seletor de pagamento.
 */
function paymentLabelOf(intent: PaymentIntent, pickup: boolean): string {
  if (intent === "CASH_ON_DELIVERY") return t.payment.cash;
  // O unico que NAO depende da modalidade: quem paga agora ja pagou, seja para
  // buscar no balcao ou receber em casa.
  if (intent === "PIX_ONLINE") return t.payment.pixOnline;
  if (intent === "CARD_ON_DELIVERY") {
    return pickup ? t.payment.cardPickup : t.payment.card;
  }
  return pickup ? t.payment.pixPickup : t.payment.pix;
}

export function App() {
  const slug = useMemo(() => slugFromPath(window.location.pathname), []);
  /**
   * A ROTA DE ABERTURA, resolvida uma vez.
   *
   * `/enviado` cai no cardapio (a confirmacao dele vive em memoria e nao
   * sobrevive ao F5); `/pedir/:slug/p/:token` NAO cai: o token e o comprovante,
   * e a tela nasce buscando o pedido no servidor. A regra inteira mora em
   * `bootRoute`, que e funcao pura e tem teste — ver o comentario de lá sobre o
   * gate de navegador que nao alcanca esta loja.
   */
  const boot = useMemo(() => bootRoute(window.location.pathname), []);
  const [store, setStore] = useState<Store | null>(null);
  const [categories, setCategories] = useState<MenuCategory[] | null>(null);
  const [open, setOpen] = useState(true);
  const [loadError, setLoadError] = useState<ShopError | null>(null);
  const [step, setStep] = useState<Step>(boot.step);
  /**
   * O TOKEN DO ACOMPANHAMENTO que esta na URL.
   *
   * Nasce do caminho (quem reabriu o link) ou do envio (quem acabou de pedir),
   * e e o que faz o comprovante sobreviver a fechar a aba. Separado de `placed`
   * de proposito: `placed` e memoria desta sessao e some no F5; o token esta na
   * barra de enderecos e no historico, e pode ser colado em qualquer aparelho.
   */
  const [trackToken, setTrackToken] = useState<string | null>(
    boot.token ?? null,
  );
  /**
   * O item aberto no configurador. `editingIndex` distingue ADICIONAR de
   * EDITAR: sem ele, editar viraria um segundo item na sacola — que é o bug que
   * o cliente só percebe no total.
   */
  const [sheet, setSheet] = useState<{
    item: MenuItem;
    editingIndex: number | null;
    draft?: ConfiguratorDraft;
  } | null>(null);
  const [orderOpen, setOrderOpen] = useState(false);
  /** Remoção com desfazer: guarda o que saiu e de onde. */
  const [undo, setUndo] = useState<{ line: CartLine; index: number } | null>(
    null,
  );
  /** O que a reconciliação com o cardápio mudou, para explicar ao cliente. */
  const [changes, setChanges] = useState<CartChange[]>([]);
  /** Anúncio discreto para leitor de tela ao somar item. */
  const [announcement, setAnnouncement] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  /**
   * O pedido enviado. Guarda o TOTAL e a forma de pagamento devolvidos/usados
   * no envio: a tela de confirmação precisa mostrá-los depois de a sacola ter
   * sido limpa, e reconstruí-los da sacola vazia daria zero.
   */
  const [placed, setPlaced] = useState<{
    token: string;
    status: OrderStatus;
    totalCents: number;
    paymentIntent: PaymentIntent;
    /**
     * O QR do Pix, quando o pedido nasceu para ser pago agora. Fica SO em
     * memoria: nada de pagamento vai para o `localStorage`, e quem recarrega
     * continua vendo o ESTADO do pagamento (que vem do servidor) sem carregar
     * um codigo de cobranca guardado no aparelho.
     */
    charge: OnlineCharge | null;
  } | null>(null);

  // Retirada e o padrao porque e o que toda loja consegue fazer; entrega
  // depende de area e de cotacao.
  const [fulfillment, setFulfillment] = useState<Fulfillment>("PICKUP");
  // O rascunho do endereco sobrevive ao envio (quem pede de novo nao redigita);
  // a cotacao NAO — o token e de uso unico e a taxa envelhece.
  //
  // E agora sobrevive tambem ao FECHAMENTO DA ABA: nasce do que o aparelho
  // lembra. Pino e GPS ficam de fora de proposito — sao leituras de um momento,
  // e restaurar um pino de semana passada colocaria o entregador num ponto que
  // ninguem confirmou hoje. O texto do endereco volta; a coordenada e refeita.
  const [addressForm, setAddressForm] = useState<AddressForm | null>(() => {
    const saved = readCustomer().address;
    return saved ? { ...EMPTY_ADDRESS_FORM, ...saved } : null;
  });
  const [quote, setQuote] = useState<Quote | null>(null);
  /**
   * O CUPOM APLICADO nesta sessao (D1).
   *
   * Mora aqui, e nao no checkout, pelo mesmo motivo do token da cotacao:
   * aplicar um cupom significa REFAZER A COTACAO — o desconto viaja assinado,
   * junto da taxa — e quem tem o endereco e a memoria de cotacao e este
   * componente. Nao vai para o `localStorage`: um codigo guardado de semana
   * passada seria aplicado sozinho num pedido novo e o cliente veria um
   * desconto sumir no envio, quando o servidor descobrisse que ele venceu.
   */
  const [couponCode, setCouponCode] = useState("");
  /**
   * Os pedidos que ESTE APARELHO ja fez nesta loja (D3).
   *
   * Lido uma vez na abertura, e nao a cada render: a lista so muda quando um
   * pedido novo e enviado ou quando o cliente a apaga, e os dois passam por
   * aqui.
   */
  const [pastOrders, setPastOrders] = useState<PastOrder[]>(() =>
    slug ? readOrders(slug) : [],
  );
  /** O que "pedir de novo" nao conseguiu trazer de volta. Ver `rebuildCart`. */
  const [rebuilt, setRebuilt] = useState<{ missing: string[] } | null>(null);
  /**
   * O token da última cotação ACEITA, guardado pela sessão inteira.
   *
   * Mora aqui, e não dentro de `AddressStep`, porque aquela tela é montada e
   * desmontada a cada ida ao checkout: uma memória nascida lá esqueceria o
   * token exatamente quando o cliente volta em "Editar endereço". É o que
   * permite o servidor devolver de graça a cotação que ele já pagou quando a
   * loja estoura o teto de consultas da hora — ver `createQuoteMemory`.
   */
  const quoteMemoryRef = useRef<QuoteMemory | null>(null);
  const quoteMemory = (quoteMemoryRef.current ??= createQuoteMemory({
    // Sessao recusada = a tela ficou velha (aba aberta desde ontem, chave
    // trocada no servidor). O caminho honesto e buscar o cabecalho da loja de
    // novo e refazer a cotacao UMA vez, sem nada disso aparecer para o cliente
    // — que nao fez nada errado e nao tem o que consertar.
    refreshSession: () =>
      slug
        ? api.store(slug).then((fresh) => fresh.cartSession)
        : Promise.resolve(null),
  }));

  const cart = useCart(slug ?? "none");

  // Uma identidade por sacola, criada quando a sacola nasce e mantida entre
  // tentativas: é o que faz o reenvio colidir na chave única do servidor em vez
  // de virar um segundo pedido na cozinha.
  const [clientRequestId, setClientRequestId] = useState(newClientRequestId);
  const [openedAt] = useState(() => Date.now());

  /**
   * CADA PASSO TEM ENDERECO.
   *
   * Sem isto o Voltar do Android no checkout SAIA do site levando a sacola
   * junto — o gesto mais natural do celular era o unico que destruia o pedido.
   * `pushState` por passo e `popstate` de volta resolvem os dois sentidos.
   */
  const goTo = useCallback(
    (next: Step, options?: { replace?: boolean; token?: string | null }) => {
      setStep(next);
      if (!slug) return;
      // O token entra no CAMINHO quando existe: `/pedir/:slug/p/:token` e o
      // endereco que sobrevive ao F5, e e ele que o botao "copiar link" copia.
      // `Referrer-Policy: origin-when-cross-origin` ja esta no servidor
      // estatico, entao o token nao viaja no referer para terceiros.
      const url = pathFor(slug, {
        step: next,
        token: options?.token ?? undefined,
      });
      // `replace` para a confirmacao: depois de enviar, o passo anterior e um
      // checkout de sacola VAZIA. Voltar para ele seria oferecer ao cliente uma
      // tela morta em vez do cardapio.
      if (options?.replace)
        window.history.replaceState({ step: next }, "", url);
      else window.history.pushState({ step: next }, "", url);
    },
    [slug],
  );

  const placedRef = useRef(false);
  placedRef.current = placed !== null;

  useEffect(() => {
    if (!slug) return;
    // Carimba a entrada atual do historico com o passo em que a pagina abriu:
    // sem isso o primeiro Voltar cairia numa entrada sem estado. O caminho
    // reescrito e o da ROTA DE ABERTURA inteira, com token: montar so o passo
    // apagaria o token da barra de enderecos no primeiro render — o
    // comprovante morreria exatamente na tela que existe para guarda-lo.
    window.history.replaceState({ step: boot.step }, "", pathFor(slug, boot));
    const onPop = () => {
      const next = routeFromPath(window.location.pathname);
      setTrackToken(next.token ?? null);
      // Voltar para `/enviado` sem pedido em memoria cai no cardapio; voltar
      // para `/p/:token` continua valendo, porque o token se reidrata sozinho.
      const dead = next.step === "done" && !next.token && !placedRef.current;
      setStep(dead ? "menu" : next.step);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // Uma vez por slug: reexecutar reescreveria a entrada do historico a cada
    // troca de passo e o Voltar deixaria de funcionar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  /**
   * A troca de passo devolve a tela ao topo e o foco ao titulo do passo novo.
   *
   * Antes o `scrollY` do cardapio continuava valendo: quem rolava ate o meio da
   * lista e tocava em "Continuar" via o checkout montar no fim da propria
   * pagina, sem o CTA a vista. E o foco de teclado caia no `body`, porque a
   * camada devolvia foco a um botao ja desmontado.
   */
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    window.scrollTo(0, 0);
    // `preventScroll`: sem ele o `focus` rola o titulo para dentro da vista e
    // DESFAZ o `scrollTo` da linha acima — medido, a tela abria em 285px. O
    // efeito seria o defeito de volta, so que por outro caminho.
    document
      .querySelector<HTMLElement>(`[data-step-title="${step}"]`)
      ?.focus({ preventScroll: true });
  }, [step]);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    const controller = new AbortController();

    // As duas requisições em PARALELO. Encadeá-las somaria uma ida-e-volta de
    // rede móvel ao tempo até o cliente ver comida na tela.
    Promise.all([
      api.store(slug, { signal: controller.signal }),
      api.menu(slug, { signal: controller.signal }),
    ])
      .then(([loadedStore, loadedMenu]) => {
        if (cancelled) return;
        setStore(loadedStore);
        setCategories(loadedMenu.categories);
        // A sessao de carrinho viaja em toda cotacao a partir daqui. Enquanto
        // o cliente nao a mandar, o contador de "cotacao sem sessao" do
        // servidor nunca zera — e ele e a condicao para o campo virar
        // obrigatorio. Nao mandar deixa a defesa teorica para sempre.
        quoteMemory.adoptSession(loadedStore.cartSession);
        // O padrao e retirada, mas existe loja que SO entrega. O cabecalho e a
        // primeira e unica chance de corrigir isso antes de o cliente montar a
        // sacola inteira e levar uma recusa no envio.
        if (
          loadedStore.fulfillment?.pickup === false &&
          loadedStore.fulfillment?.delivery === true
        ) {
          setFulfillment("DELIVERY");
        }
      })
      .catch((error: unknown) => {
        if (
          !cancelled &&
          error instanceof ShopError &&
          error.code !== "request_aborted"
        ) {
          setLoadError(error);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [slug, quoteMemory]);

  /**
   * A cor da filial vira o acento da página: o link é da marca do restaurante.
   *
   * Os CINCO tokens, e não dois. Antes só `--ros-brand` e `--ros-brand-action`
   * atravessavam, e os outros três ficavam no terracota padrão — inclusive
   * `--ros-on-brand`, que é a cor do TEXTO sobre o accent. Uma filial que
   * escolhesse amarelo recebia texto branco sobre amarelo no botão de enviar o
   * pedido. Não é estética: é o último passo do fluxo ilegível. A derivação
   * mede contraste WCAG e está em `state/accent.ts`.
   *
   * Uma FOLHA injetada, e não `style.setProperty` no `<html>`: a loja tem tema
   * claro e escuro por `prefers-color-scheme`, e estilo inline no elemento não
   * tem media query — ele venceria os dois temas com o mesmo valor.
   */
  useEffect(() => {
    const sheet = accentStyleSheet(store?.accentColor);
    const existing = document.getElementById(ACCENT_STYLE_ID);
    if (!sheet) {
      existing?.remove();
      return;
    }
    const element =
      (existing as HTMLStyleElement | null) ?? document.createElement("style");
    element.id = ACCENT_STYLE_ID;
    element.textContent = sheet;
    // Fim do `<head>`: depois de todo CSS do bundle, para empatar em
    // especificidade com os tokens de `shop.css` e vencer por ordem de fonte.
    document.head.appendChild(element);
  }, [store?.accentColor]);

  useEffect(() => {
    if (store) document.title = `${store.name} · Peça online`;
  }, [store]);

  // A loja pode fechar enquanto o cliente escolhe. Descobrir isso só no envio
  // seria a pior hora possível.
  useEffect(() => {
    if (!slug || step === "done") return;
    let controller: AbortController | null = null;
    const check = () => {
      controller?.abort();
      controller = new AbortController();
      api
        .status(slug, { signal: controller.signal })
        .then((result) => setOpen(result.open))
        .catch(() => undefined);
    };
    check();
    const timer = setInterval(check, 60_000);
    return () => {
      controller?.abort();
      clearInterval(timer);
    };
  }, [slug, step]);

  // O cardápio muda durante o serviço. Reconciliar aqui remove da sacola o que
  // esgotou e corrige preço alterado, antes de o cliente se comprometer.
  useEffect(() => {
    if (!categories) return;
    // O ITEM inteiro, e não o preço base. A linha da sacola já traz os
    // complementos somados, então um Map de preços base marcava toda linha com
    // complemento pago como "mudou de preço" e a rebaixava — alerta falso e
    // sacola somando menos do que o servidor cobra. Ver `reconcileLines`.
    const available = new Map(
      categories
        .flatMap((category) => category.items)
        .filter((item) => item.available)
        .map((item) => [item.id, item] as const),
    );
    const applied = cart.reconcile(available);
    // Mudou alguma coisa? O cliente precisa LER o que mudou antes de pagar.
    // Sumir com um item em silêncio é como o total muda sem explicação.
    if (applied.length > 0) setChanges(applied);
    // `cart.reconcile` é estável (useCallback sem dependências); incluí-lo
    // criaria um laço a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories]);

  // O aviso de "desfazer" some sozinho. Um botão permanente vira ruído, e um
  // que exige fechar manualmente cobra do cliente um gesto que ele não pediu.
  //
  // 12 s, e não 6: no celular a remoção só existe DENTRO da camada da sacola, e
  // o aviso era renderizado atrás dela (z-index 50 contra 60) — invisível pelos
  // seis segundos inteiros. A camada agora fica abaixo dele no empilhamento, e
  // a janela é do tamanho de quem precisa ler, entender e tocar.
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 12_000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  /**
   * APLICA (ou remove) UM CUPOM — refazendo a cotacao.
   *
   * POR QUE UMA COTACAO INTEIRA, e nao uma chamada so de cupom: porque cupom
   * NAO TEM ROTA PROPRIA. Uma rota anonima "validar cupom" seria um oraculo de
   * enumeracao com resposta binaria — um dicionario e um laco levantam o
   * catalogo de promocoes da loja. O desconto entra na mesma porta da taxa e
   * volta dentro do mesmo token assinado, e e por isso que aplicar um cupom
   * custa exatamente o mesmo que confirmar um endereco.
   *
   * DEVOLVE `false` EM VEZ DE LEVANTAR. Para a tela, "o servidor nao aplicou" e
   * um estado do formulario, nao um erro de rede — e a frase e a mesma para
   * todos os motivos, de proposito. A falha de REDE tambem cai em `false`: o
   * cliente tenta de novo, e distinguir aqui daria a ele uma informacao sobre o
   * cupom que nem o servidor deu.
   *
   * O CODIGO SO E ADOTADO SE O SERVIDOR APLICOU. Guardar o codigo recusado
   * faria a proxima cotacao (a que o cliente dispara ao corrigir o numero da
   * casa) levar junto um cupom que ja se sabe invalido, e a tela mostraria a
   * recusa de novo sem ninguem ter pedido.
   */
  const applyCoupon = useCallback(
    async (code: string): Promise<boolean> => {
      if (!slug) return false;
      // Remover e uma cotacao sem cupom: o token precisa voltar a ser um token
      // sem desconto, senao o envio continuaria carregando o cupom antigo.
      if (!code) {
        setCouponCode("");
        if (addressForm && fulfillment === "DELIVERY") {
          const fresh = await quoteMemory
            .quote((request) => api.quote(slug, request), {
              postalCode: addressForm.postalCode,
              number: addressForm.number.trim(),
              complement: addressForm.complement.trim() || undefined,
              reference: addressForm.reference.trim() || undefined,
              pin: addressForm.pin ?? undefined,
              gps: addressForm.gps ?? undefined,
              subtotalCents: cart.subtotalCents,
            })
            .catch(() => null);
          if (fresh) setQuote(fresh);
        }
        return true;
      }

      if (!addressForm || fulfillment !== "DELIVERY") return false;

      const fresh = await quoteMemory
        .quote((request) => api.quote(slug, request), {
          postalCode: addressForm.postalCode,
          number: addressForm.number.trim(),
          complement: addressForm.complement.trim() || undefined,
          reference: addressForm.reference.trim() || undefined,
          pin: addressForm.pin ?? undefined,
          gps: addressForm.gps ?? undefined,
          subtotalCents: cart.subtotalCents,
          couponCode: code,
        })
        .catch(() => null);

      if (!fresh) return false;
      // A cotacao nova vale de qualquer jeito (endereco, taxa e prazo podem ter
      // mudado); so o CODIGO depende de o cupom ter pegado.
      setQuote(fresh);
      if (!fresh.coupon?.applied) return false;
      setCouponCode(code);
      return true;
    },
    [slug, addressForm, fulfillment, cart.subtotalCents, quoteMemory],
  );

  const submit = useCallback(
    async (form: {
      name: string;
      phone: string;
      note: string;
      trap: string;
      payment: {
        intent: PaymentIntent;
        tenderedCents: number | null;
        note: string;
      };
    }) => {
      if (!slug) return;
      const result = await api.placeOrder(slug, {
        clientRequestId,
        customerName: form.name,
        customerPhone: form.phone,
        note: form.note || undefined,
        // O campo e EXPLICITO de proposito — implicito foi como o canal ficou
        // fixo em TAKEAWAY sem ninguem perceber.
        fulfillment,
        // Só o token vai. Taxa, distancia e coordenada gravadas no ticket saem
        // dele no servidor: mandar o valor daqui seria deixar o preco da
        // entrega na mao de quem paga.
        quoteToken:
          fulfillment === "DELIVERY"
            ? (quote?.quoteToken ?? undefined)
            : undefined,
        paymentIntent: form.payment.intent,
        cashTenderedCents: form.payment.tenderedCents,
        paymentIntentNote: form.payment.note || undefined,
        website: form.trap || undefined,
        elapsedMs: Date.now() - openedAt,
        items: cart.lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
          note: line.note ?? undefined,
          // Só ids e quantidades. O preço dos complementos é recalculado no
          // servidor a partir do cardápio, pelo mesmo motivo do troco.
          modifiers: line.modifiers?.length ? line.modifiers : undefined,
        })),
      });
      /*
       * A CONFIRMAÇÃO É RECUSADA quando o total volta zerado.
       *
       * O servidor responde à isca de robô com um sucesso OPACO: token que não
       * resolve e `totalCents: 0`. Isso é proposital e não muda — é o que
       * impede o robô de descobrir que foi barrado. Mas o cliente de carne e
       * osso pode cair nela por acidente: basta o autofill preencher o campo
       * escondido. Nesse mundo a tela mostrava "Total R$ 0,00", limpava a
       * sacola e deixava a pessoa esperando comida que nunca foi pedida.
       *
       * Aqui a sacola NÃO é limpa e a identidade do envio NÃO é trocada: o
       * cliente toca em enviar de novo e o pedido segue, com a mesma garantia
       * de não duplicar.
       */
      if (result.totalCents <= 0) {
        throw new ShopError(SHOP_REFUSED, t.errors.notPlaced);
      }

      /*
       * O APARELHO LEMBRA DESTE PEDIDO (D3).
       *
       * ANTES de limpar a sacola, que e a proxima linha — depois dela as linhas
       * ja nao existem e o "pedir de novo" nasceria vazio.
       *
       * Guarda o que o cliente ESCOLHEU (ids, quantidades, observacao,
       * complementos) e o total que o SERVIDOR devolveu. Preco de item nao
       * entra: ele e relido do cardapio na hora de reconstruir, porque preco
       * tem uma fonte so — a mesma razao pela qual o servidor revalida preco no
       * aceite.
       */
      rememberOrder({
        slug,
        token: result.trackingToken,
        placedAt: Date.now(),
        totalCents: result.totalCents,
        lines: cart.lines.map((line) => ({
          productId: line.productId,
          name: line.name,
          quantity: line.quantity,
          note: line.note,
          modifiers: line.modifiers ?? [],
        })),
      });
      setPastOrders(readOrders(slug));

      // O TOKEN ENTRA NA URL AGORA, e nao quando o cliente for procurar.
      // Antes disto "copiar link do pedido" copiava `/pedir/:slug`: quem
      // colasse abria o cardapio, e quem recarregasse perdia o pedido de vista.
      setTrackToken(result.trackingToken);
      setPlaced({
        token: result.trackingToken,
        status: result.status,
        // O total vem do SERVIDOR, não da soma local: ele é a autoridade sobre
        // preço e taxa, e mostrar a conta do cliente ao lado de outra do
        // servidor é como uma divergência de centavos vira uma ligação.
        totalCents: result.totalCents,
        paymentIntent: form.payment.intent,
        // AUSENTE NAO E ERRO: o provedor pode ter caido, e o servidor foi
        // construido para nao derrubar o pedido por isso. A tela de
        // acompanhamento diz para combinar o pagamento na entrega — o pedido
        // existe, so o QR nao saiu.
        charge: result.payment ?? null,
      });
      cart.clear();
      // Sacola nova, identidade nova: o próximo pedido não pode colidir com
      // este e receber a resposta dele.
      setClientRequestId(newClientRequestId());
      // A cotação foi consumida por este pedido. Reaproveitar o token no
      // próximo cobraria a taxa de uma distância que ninguém mediu de novo.
      setQuote(null);
      // E o cupom foi consumido junto: ele viajava DENTRO daquele token. Manter
      // o código na tela do pedido seguinte prometeria um desconto que só
      // existe depois de uma cotação nova — e cupom de uso único já teria sido
      // debitado no aceite deste.
      setCouponCode("");
      goTo("done", { replace: true, token: result.trackingToken });
    },
    [slug, clientRequestId, openedAt, cart, fulfillment, quote, goTo],
  );

  if (!slug || loadError?.status === 404) {
    return <Fallback title={t.errors.notFound} body={t.errors.notFoundHint} />;
  }

  if (loadError) {
    return (
      <Fallback
        title={t.errors.network}
        body={t.errors.networkHint}
        action={{ label: t.errors.retry, onClick: () => location.reload() }}
      />
    );
  }

  const trackingToken = trackToken ?? placed?.token ?? null;

  // Quem abre o link com token chega aqui ANTES de o cabecalho da loja voltar
  // da rede. Sem este ramo a tela caia no `else` do render principal e piscava
  // um CHECKOUT DE SACOLA VAZIA por alguns instantes — para quem so queria ver
  // se a comida saiu.
  if (step === "done" && trackingToken && !store) {
    return <Fallback title={t.track.loadingTitle} body={t.track.loadingBody} />;
  }

  // O acompanhamento abre com o que HOUVER: a memoria de quem acabou de enviar,
  // ou so o token de quem reabriu o link. As duas metades sao a mesma tela, e a
  // segunda e a razao de tudo aqui poder ser nulo — ver `DoneScreen`.
  if (step === "done" && store && (placed || trackToken)) {
    const token = trackingToken;
    return token ? (
      <PublicErrorBoundary
        surface="public-done"
        resetKey={`done:${token}`}
        contactPhone={store.contactPhone}
      >
        <DoneScreen
          slug={slug}
          store={store}
          token={token}
          initialStep={placed ? stepFromOrderStatus(placed.status) : null}
          initialTotalCents={placed?.totalCents ?? null}
          // A modalidade e a forma de pagamento vivem SO na memoria desta sessao:
          // a rota de acompanhamento nao as devolve, e nao vai devolver — a
          // allow-list dela e fechada. Quem reabriu o link recebe `null` e a tela
          // omite as linhas em vez de chutar.
          fulfillment={placed ? fulfillment : null}
          paymentLabel={
            placed
              ? paymentLabelOf(placed.paymentIntent, fulfillment === "PICKUP")
              : null
          }
          charge={placed?.charge ?? null}
          awaitingOnlinePayment={placed?.paymentIntent === "PIX_ONLINE"}
          onNewOrder={() => {
            setPlaced(null);
            setTrackToken(null);
            goTo("menu");
          }}
        />
      </PublicErrorBoundary>
    ) : null;
  }

  const minimum = minimumOrderState(
    cart.subtotalCents,
    store?.minOrderCents ?? 0,
  );
  // Os tetos que o servidor aplica no envio, medidos aqui: o bloqueio nasce na
  // sacola, e nao depois de o cliente ter digitado tudo.
  const maximum = maximumOrderState(
    cart.subtotalCents,
    cart.count,
    store?.maxOrderCents,
    store?.maxItems,
  );

  /** Abre o configurador para EDITAR uma linha que já está na sacola. */
  const editLine = (index: number) => {
    const line = cart.lines[index];
    if (!line || !categories) return;
    const item = categories
      .flatMap((category) => category.items)
      .find((candidate) => candidate.id === line.productId);
    if (!item) return;
    setOrderOpen(false);
    setSheet({
      item,
      editingIndex: index,
      draft: {
        quantity: line.quantity,
        note: line.note ?? "",
        // Reabre com as escolhas marcadas: pedir para o cliente reconfigurar
        // tudo ao editar a quantidade seria punir quem só queria mais um.
        modifiers: line.modifiers ?? [],
      },
    });
  };

  const removeLine = (index: number) => {
    const removed = cart.removeAt(index);
    if (removed) setUndo(removed);
  };

  return (
    <div className="shop">
      <StoreIdentity
        store={store}
        open={open}
        fulfillment={fulfillment}
        itemCount={cart.count}
        // A lupa só existe onde a busca existe. Nos outros dois passos ela era
        // um botão morto: o `searchRef` apontava para um input desmontado, e o
        // toque não fazia absolutamente nada.
        onSearch={
          step === "menu"
            ? () => {
                window.scrollTo({ top: 0, behavior: "smooth" });
                window.setTimeout(() => searchRef.current?.focus(), 220);
              }
            : undefined
        }
        onOpenOrder={() => setOrderOpen(true)}
      />

      {/* O pedido mudou por causa do cardápio: explica ANTES do checkout. */}
      {changes.length > 0 && step === "menu" ? (
        <div className="shop-layout" style={{ paddingBottom: 0 }}>
          <div className="shop-changed" role="alert">
            <strong>{t.cart.changedTitle}</strong>
            <ul>
              {changes.map((change, index) => (
                <li key={index}>
                  {change.kind === "removed"
                    ? t.cart.changedRemoved(change.name)
                    : t.cart.changedRepriced(
                        change.name,
                        money(change.fromCents, store?.currency ?? "BRL"),
                        money(change.toCents, store?.currency ?? "BRL"),
                      )}
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setChanges([])}>
              {t.cart.changedAck}
            </button>
          </div>
        </div>
      ) : null}

      {/*
        D3 — "PEDIR DE NOVO", no cardápio e sem conta.
        ==============================================
        Vive AQUI e não numa rota nova por duas razões. A primeira é de
        produto: o cliente que volta decide o que vai pedir no cardápio, e um
        "meus pedidos" escondido atrás de um menu é um caminho que ele não
        percorre. A segunda é de superfície: nada disto fala com o servidor —
        a lista é do aparelho, e o único jeito de reabrir um pedido é o token
        que ele já tem. Não existe (e não vai existir) busca por telefone: o
        telefone é enumerável e indexado, e o formulário "digite seu telefone"
        seria um dump da agenda de clientes da loja.
      */}
      {step === "menu" && pastOrders.length > 0 && categories ? (
        <div className="shop-layout" style={{ paddingBottom: 0 }}>
          <section className="shop-past" aria-labelledby="past-orders-title">
            <header className="shop-past__head">
              <h2 id="past-orders-title">{t.orders.title}</h2>
              <p>{t.orders.hint}</p>
            </header>
            <ul className="shop-past__list">
              {pastOrders.slice(0, 3).map((order) => (
                <li key={order.token} className="shop-past__item">
                  <div className="shop-past__facts">
                    <strong>
                      {money(order.totalCents, store?.currency ?? "BRL")}
                    </strong>
                    <span>
                      {t.orders.when(
                        new Date(order.placedAt).toLocaleDateString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                        }),
                      )}{" "}
                      · {t.orders.items(order.lines.length)}
                    </span>
                  </div>
                  <div className="shop-past__actions">
                    <button
                      type="button"
                      className="shop-btn shop-btn--ghost"
                      onClick={() => {
                        setTrackToken(order.token);
                        goTo("done", { token: order.token });
                      }}
                    >
                      {t.orders.track}
                    </button>
                    <button
                      type="button"
                      className="shop-btn shop-btn--primary"
                      onClick={() => {
                        // O cardápio de HOJE decide o que volta e por quanto.
                        // Restaurar preço do histórico somaria uma sacola de
                        // março e receberia a conta de agosto.
                        const available = new Map(
                          categories
                            .flatMap((category) => category.items)
                            .map((item) => [item.id, item] as const),
                        );
                        const { lines, missing } = rebuildCart(
                          order,
                          available,
                        );
                        for (const line of lines) {
                          const item = available.get(line.productId);
                          cart.add(
                            {
                              ...line,
                              // O resumo ("Mal passado · 2× Bacon") é o que
                              // faz duas linhas do mesmo produto se
                              // distinguirem na sacola. Recalculado do
                              // cardápio de hoje, como o preço.
                              modifierSummary: item
                                ? summarize(
                                    item,
                                    fromChoices(line.modifiers ?? []),
                                  ) || null
                                : null,
                            },
                            line.quantity,
                          );
                        }
                        setRebuilt({ missing });
                        setOrderOpen(lines.length > 0);
                      }}
                    >
                      {t.orders.again}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="shop-past__forget"
              onClick={() => {
                forgetOrders();
                setPastOrders([]);
              }}
            >
              {t.orders.forget}
            </button>
          </section>
        </div>
      ) : null}

      {/* O que "pedir de novo" NÃO conseguiu trazer. Sumir com um item em
          silêncio é como o cliente confere o total, acha estranho e não tem
          como descobrir o que mudou — a mesma regra da reconciliação da
          sacola, logo acima. */}
      {rebuilt && step === "menu" ? (
        <div className="shop-layout" style={{ paddingBottom: 0 }}>
          <div className="shop-changed" role="status">
            <strong>
              {rebuilt.missing.length > 0 && cart.count === 0
                ? t.orders.missingAll
                : t.orders.rebuilt}
            </strong>
            {rebuilt.missing.length > 0 ? (
              <ul>
                <li>{t.orders.missing(rebuilt.missing.join(", "))}</li>
              </ul>
            ) : null}
            <button type="button" onClick={() => setRebuilt(null)}>
              {t.cart.changedAck}
            </button>
          </div>
        </div>
      ) : null}

      {step === "menu" ? (
        <PublicErrorBoundary
          surface="public-menu"
          resetKey={`menu:${slug}`}
          contactPhone={store?.contactPhone}
        >
          <MenuScreen
            store={store}
            categories={categories}
            cart={cart}
            open={open}
            searchRef={searchRef}
            onPick={(item) => setSheet({ item, editingIndex: null })}
            onQuickAdd={(item) => {
              cart.add({
                productId: item.id,
                name: item.name,
                priceCents: item.priceCents,
                note: null,
              });
              setAnnouncement(
                t.item.added(
                  item.name,
                  money(
                    cart.subtotalCents + item.priceCents,
                    store?.currency ?? "BRL",
                  ),
                ),
              );
            }}
            onOpenOrder={() => setOrderOpen(true)}
            onEditLine={editLine}
            onRemoveLine={removeLine}
            onCheckout={() => goTo("checkout")}
          />
        </PublicErrorBoundary>
      ) : step === "address" ? (
        <PublicErrorBoundary
          surface="public-address"
          resetKey={`address:${slug}`}
          contactPhone={store?.contactPhone}
        >
          <AddressStep
            slug={slug}
            currency={store?.currency ?? "BRL"}
            initial={addressForm}
            memory={quoteMemory}
            // A sacola viaja com a cotacao para o desconto poder ser calculado na
            // MESMA porta que calcula a taxa (D1): cupom nao ganha rota propria.
            cart={{ subtotalCents: cart.subtotalCents, couponCode }}
            onConfirm={(confirmed, confirmedQuote) => {
              setAddressForm(confirmed);
              // O endereço CONFIRMADO é o que o aparelho lembra — não o
              // rascunho. Guardar cada tecla faria o próximo pedido nascer com
              // um CEP que o cliente estava justamente corrigindo.
              writeCustomer({
                address: {
                  postalCode: confirmed.postalCode,
                  number: confirmed.number,
                  complement: confirmed.complement,
                  reference: confirmed.reference,
                },
              });
              setQuote(confirmedQuote);
              goTo("checkout");
            }}
            onPickup={() => {
              // Fora da área não é beco sem saída: a retirada continua de pé e o
              // cliente volta com a sacola intacta.
              setFulfillment("PICKUP");
              setQuote(null);
              goTo("checkout");
            }}
            onBack={() => goTo("checkout")}
          />
        </PublicErrorBoundary>
      ) : (
        <PublicErrorBoundary
          surface="public-checkout"
          resetKey={`checkout:${slug}`}
          contactPhone={store?.contactPhone}
        >
          <CheckoutScreen
            store={store}
            cart={cart}
            open={open}
            fulfillment={fulfillment}
            onFulfillmentChange={(next) => {
              setFulfillment(next);
              // Trocar para retirada apaga a cotação: manter a taxa na tela
              // depois de escolher buscar no balcão seria cobrar por nada.
              if (next === "PICKUP") setQuote(null);
              else if (!quote) goTo("address");
            }}
            deliveryForm={addressForm}
            deliveryQuote={quote}
            couponCode={couponCode}
            onApplyCoupon={applyCoupon}
            onEditAddress={() => goTo("address")}
            onBack={() => goTo("menu")}
            onEditLine={editLine}
            onRemoveLine={removeLine}
            onForget={() => {
              // O endereço mora AQUI, e não no checkout: esquecer só o nome e o
              // telefone deixaria metade da identidade para trás.
              forgetCustomer();
              // O HISTÓRICO SAI JUNTO. "Esquecer meus dados neste aparelho" que
              // deixasse para trás a lista dos últimos pedidos — com o token de
              // cada um — cumpriria metade do que promete, e a metade que fica é
              // justamente a que reabre pedido.
              forgetOrders();
              setPastOrders([]);
              setAddressForm(null);
              setQuote(null);
              setCouponCode("");
            }}
            onSubmit={submit}
          />
        </PublicErrorBoundary>
      )}

      {sheet && store ? (
        <ProductConfigurator
          item={sheet.item}
          currency={store.currency}
          initial={sheet.draft}
          editing={sheet.editingIndex !== null}
          onClose={() => setSheet(null)}
          onConfirm={({ quantity, note, modifiers }) => {
            const selection = fromChoices(modifiers);
            const line = {
              productId: sheet.item.id,
              name: sheet.item.name,
              // O preço da LINHA já inclui os complementos. Guardar só o preço
              // base faria a sacola somar menos do que o servidor vai cobrar.
              priceCents:
                sheet.item.priceCents + extraCents(sheet.item, selection),
              note: note || null,
              modifiers,
              modifierSummary: summarize(sheet.item, selection) || null,
            };
            if (sheet.editingIndex !== null) {
              cart.replace(sheet.editingIndex, line, quantity);
            } else {
              cart.add(line, quantity);
              setAnnouncement(
                t.item.added(
                  sheet.item.name,
                  money(
                    cart.subtotalCents + sheet.item.priceCents * quantity,
                    store.currency,
                  ),
                ),
              );
            }
            setSheet(null);
          }}
        />
      ) : null}

      {/* A sacola do mobile: a MESMA lista do painel do desktop, dentro da
          camada. Dois componentes seriam duas verdades sobre o mesmo pedido. */}
      {orderOpen && store ? (
        <Sheet
          title={t.cart.title}
          onClose={() => setOrderOpen(false)}
          // O CTA vive no RODAPÉ FIXO da camada, e não no fim do corpo
          // rolável. Com 6 a 8 itens — o pedido de família, o de maior ticket —
          // "Continuar" nascia abaixo da dobra, e quem mais gasta era quem mais
          // precisava rolar para conseguir pagar. O `Sheet` já suportava
          // `footer`; só a sacola não usava.
          footer={
            cart.lines.length > 0 ? (
              <OrderFooter
                minimum={minimum}
                maximum={maximum}
                currency={store.currency}
                disabled={!open}
                onCheckout={() => {
                  setOrderOpen(false);
                  goTo("checkout");
                }}
              />
            ) : undefined
          }
        >
          <OrderPanel
            lines={cart.lines}
            currency={store.currency}
            subtotalCents={cart.subtotalCents}
            minimum={minimum}
            disabled={!open}
            onEdit={editLine}
            onRemove={removeLine}
            onStepQuantity={cart.stepQuantity}
            onBrowse={() => setOrderOpen(false)}
          />
        </Sheet>
      ) : null}

      {undo ? (
        <div className="shop-undo" role="status">
          <span>{t.cart.removed(undo.line.name)}</span>
          <button
            type="button"
            onClick={() => {
              cart.restore(undo.index, undo.line);
              setUndo(null);
            }}
          >
            {t.cart.undo}
          </button>
        </div>
      ) : null}

      {/* Live region: quem usa leitor de tela ouve o item somado e o total sem
          precisar navegar até a sacola. */}
      <span className="shop-sr" role="status" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}

function Fallback({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="shop">
      <div className="shop-wrap shop-state">
        <p className="shop-state__title">{title}</p>
        <p className="shop-state__body">{body}</p>
        {action ? (
          <button
            type="button"
            className="shop-btn shop-btn--primary"
            onClick={action.onClick}
            style={{ maxWidth: "16rem", margin: "0 auto" }}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
