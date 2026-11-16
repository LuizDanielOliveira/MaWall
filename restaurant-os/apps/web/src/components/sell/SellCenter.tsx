import "./sell-locale";
import { realBrandId, useBrandLens } from "../../lib/brand-lens";
import { productInBrand } from "../../lib/brand-lens-scope";
import { DialogPresence } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { flushSync } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Minus, Plus, Search, ShoppingBag, Trash2 } from "lucide-react";
import {
  api,
  type Bill,
  type Category,
  type PaymentMethod,
  type Product,
} from "../../lib/api";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { isCashRegisterRequired } from "../../lib/payment-error-code.js";
import { useOperationalFlags } from "../../lib/use-operational-flags";
import { useAuth } from "../../auth/use-auth";
import { RegisterPaymentForm } from "../billing/RegisterPaymentForm";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "../../lib/remote-data-state";
import { formatCurrency } from "../../ui/formatters";
import { emberPointerDown } from "../../ui/press-ember";
import { flyTo } from "../../ui/fly-to";
import { Button, type ButtonActionState } from "../../ui/components/Button";
import { RollingNumber } from "../../ui/components/RollingNumber";
// Direto do modulo, como Button e RollingNumber: o barril de ui/components e
// dublado nos testes de comportamento (so Modal), e o esqueleto tem de existir
// la tambem.
import { Skeleton } from "../../ui/components/Skeleton";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  addCartLine,
  cartItemCount,
  cartToDirectItems,
  cartTotalCents,
  changeCartQuantity,
  productIsSellable,
  productNeedsChoice,
  removeCartLine,
  type DirectCartEntry,
  type DirectCartLine,
} from "../orders/direct-cart";
import { ProductChoiceDialog } from "../modifiers/ProductChoiceDialog";
import {
  clearSellDraftIdempotencyKey,
  newSellDraftId,
  sellDraftIdempotencyKey,
} from "./sell-draft.js";
import "./sell.css";

const SellCompletionPanel = retryableLazyComponent(() =>
  import("./sell-completion-entry").then((module) =>
    module.loadSellCompletion(),
  ),
);

/** Chave do chip "Sem categoria": produto sem categoryId agrupa aqui. */
const UNCATEGORIZED = "__uncategorized__";

/**
 * Quantos tons de categoria existem no design system (`--ros-cat-1` a
 * `--ros-cat-6`, design-system/v2/tokens.css). A setima categoria volta ao
 * primeiro tom: nao ha cor "certa" para Calabresa, so a garantia de que a
 * MESMA categoria tem o MESMO tom em todo o balcao — ladrilho, chip e sacola.
 */
const CATEGORY_TONES = 6;
/*
 * A ORDEM DO CARDAPIO, UMA SO: chips, grupos e tons saem deste comparador.
 * `sortOrder` manda; o nome desempata para que duas categorias com o mesmo
 * `sortOrder` nao troquem de lugar (e de tom) entre uma resposta e outra.
 */
const compareCategories = (a: Category, b: Category) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/*
 * ENTRADA E SAIDA DA GRADE NA TROCA DE CHIP.
 *
 * Trocar de categoria troca a grade inteira; sem ajuda, React desmonta o que
 * saiu e monta o que entrou no mesmo quadro e a tela pisca. E a mesma
 * transicao de vista por linha que Mesas usa (features/operations/
 * TablesSection.tsx:121-153): o ladrilho que fica DESLIZA ate a posicao nova,
 * o que sai desvanece, o que entra chega. A marca `data-vt` vive no bloco dos
 * grupos so DURANTE a troca, porque `view-transition-name` deixado na grade
 * faria a troca de tema (design-system/v2/theme-transition.css) fatiar o
 * catalogo em dezenas de grupos. Copiado, e nao importado, porque Mesas nao o
 * exporta; quando uma terceira tela precisar, vira modulo de ui/.
 *
 * Abre so no toque do chip, nunca na busca: cada tecla chega mais rapido do
 * que a transicao dura, e uma transicao por tecla seria ruido, nao informacao.
 *
 * O CABECALHO DE GRUPO VIAJA COM OS LADRILHOS. So os ladrilhos tinham nome;
 * `h3.sell-group-head` caia no crossfade do grupo `root` e o titulo da
 * categoria piscava no lugar enquanto os ladrilhos dele deslizavam. Cada
 * cabecalho leva `grupo-<id>` na mesma classe de tempo.
 *
 * A SACOLA USA A MESMA TECNICA NA SAIDA. Remover uma linha (lixeira, ou o
 * menos com quantidade 1) desmontava o `li` no mesmo quadro; com `data-vt`
 * na sacola durante o clique, a linha que sai desvanece e as de baixo sobem
 * ate a posicao nova. Sem rAF nem timer: o navegador anima, e sem
 * `startViewTransition` (ou com movimento reduzido) e a remocao seca de antes.
 */
const QUEUE_TRANSITION_ATTR = "data-vt";

/**
 * `view-transition-name` e um `<custom-ident>`: letras, digitos, hifen e
 * sublinhado. A linha da sacola e identificada pela assinatura da escolha
 * (`produto::modificadorx2|outro`, orders/direct-cart.js), que carrega `:` e
 * `|`; o navegador descartaria a declaracao inteira e a linha cairia no
 * crossfade do `root` sem avisar. Aqui cada caractere fora do alfabeto vira
 * hifen. Duas linhas so se distinguem pela escolha, entao a troca preserva a
 * unicidade na pratica (dois hifens seguidos nunca saem de um id de produto).
 */
const transitionIdent = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "-");

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => {
    finished?: Promise<unknown>;
  };
};

function withQueueTransition(stream: HTMLElement | null, update: () => void) {
  const doc = globalThis.document as ViewTransitionDocument | undefined;
  // Primeira tranca do movimento reduzido; a folha e a segunda (sell.css).
  const reduced = globalThis.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  )?.matches;
  if (!doc?.startViewTransition || reduced || !stream) {
    update();
    return;
  }
  stream.setAttribute(QUEUE_TRANSITION_ATTR, "on");
  const clear = () => stream.removeAttribute(QUEUE_TRANSITION_ATTR);
  try {
    // `flushSync` porque a segunda foto da transicao e tirada no quadro
    // seguinte: um setState agendado ainda nao repintou e a troca "anima"
    // para nada (TablesSection.tsx:134-141 explica o mesmo).
    const transition = doc.startViewTransition(() => flushSync(update));
    const finished = transition?.finished;
    if (finished && typeof finished.then === "function") {
      finished.then(clear, clear);
    } else {
      clear();
    }
  } catch {
    clear();
    update();
  }
}

/**
 * VENDER — a tela de quem atende em pe, no celular, sem mesa.
 *
 * POR QUE ELA EXISTE. O sistema nasceu dine-in: toda venda comecava por uma
 * mesa. Quem vende na rua, na feira ou num quiosque nao tem mesa nenhuma, e
 * pedir para essa pessoa navegar ate Pedidos, abrir um modal e escolher um
 * canal e pedir tres toques a mais em pe, com o cliente esperando.
 *
 * O backend ja aceitava venda sem mesa (`POST /orders/direct` com canal
 * COUNTER/TAKEAWAY, e `Order.tableSessionId` sempre foi opcional). O que
 * faltava era uma superficie que colocasse isso na frente. Esta tela nao
 * inventa regra de negocio: ela e um caminho curto para o mesmo endpoint.
 *
 * DESENHO PARA A RUA, nao para a mesa:
 * - alvo de toque grande, uma coluna, nada de hover como unica afordancia;
 * - o total fica FIXO na base, sempre visivel — e o numero que importa quando
 *   alguem esta com dinheiro na mao;
 * - nome do cliente e opcional e fica por ultimo: pedir cadastro antes de
 *   cobrar e o jeito mais rapido de perder a venda;
 * - o botao de registrar mostra o valor, para a pessoa conferir sem rolar.
 *
 * COMPLEMENTO E PARTE DA VENDA, nao um extra do salao. Produto com grupo
 * obrigatorio ("Ponto da carne") entrava na sacola e o registro devolvia 400 em
 * toda tentativa, porque nao havia onde escolher: o balcao nao vendia o
 * hamburguer da casa por este caminho. O toque agora abre o seletor quando o
 * produto tem grupo vinculado, e a sacola passou a ser uma lista de LINHAS —
 * dois pontos de carne diferentes sao duas linhas com precos diferentes.
 */

export function SellCenter({
  token,
  onRemoteStateChange,
}: {
  token: string | null;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const { user } = useAuth();
  const { allowOverpayment } = useOperationalFlags(token);
  /*
   * O TROCO E REGRA DA FILIAL, nao enfeite da tela: com `allowOverpayment`
   * desligado o servidor RECUSA receber mais do que o saldo, entao oferecer o
   * campo seria um beco. `RegisterPaymentForm` ja trata as duas pontas.
   */
  const canReceive = Boolean(
    user?.permissions?.includes("bill.payment.register"),
  );
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<DirectCartLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  /*
   * A VENDA ABRE UMA CONTA JA COBRADA, E ATE HOJE NINGUEM A RECEBIA AQUI.
   *
   * `direct-order.service.ts` cria o `Bill` em PAYMENT_REQUESTED no mesmo
   * instante do pedido. Ou seja: toda venda de balcao nascia cobrada e ficava
   * esperando alguem receber em OUTRA tela. O operador com o cliente na frente
   * e dinheiro na mao tinha que sair da Vender, achar a conta na Conta ou no
   * Caixa, e receber la.
   *
   * Nada faltava no servidor: a resposta do `POST /orders/direct` ja devolve o
   * pedido com `bill` inteiro (id, total, pago), e `registerBillPayment` existe
   * desde sempre. Faltava a superficie.
   *
   * Guardamos a CONTA, e nao so o codigo: o codigo o operador le em voz alta, o
   * saldo e o que ele cobra.
   */
  const [lastSale, setLastSale] = useState<{
    code: string;
    bill: Bill | null;
  } | null>(null);
  /*
   * Caixa fechado nao encerra a tentativa: o servidor devolve
   * CASH_REGISTER_REQUIRED e a filial decide entre CAIXA, CARTEIRA (com motivo
   * declarado) ou BLOQUEADO — `bills/payment-destination.ts` diz que o bloqueio
   * "nao e um erro final: e a pergunta que a tela transforma em escolha".
   */
  const [completionBusy, setCompletionBusy] = useState(false);
  const [walletPrompt, setWalletPrompt] = useState(false);
  const [walletReason, setWalletReason] = useState("");
  /** Produto aguardando escolha de complemento. `null` = nenhum dialogo. */
  const [choosing, setChoosing] = useState<Product | null>(null);
  const submitting = useRef(false);
  /*
   * A identidade do rascunho em curso. Ela so roda quando a venda CONFIRMA
   * (ver `onSuccess`): se rodasse ao falhar, a retentativa criaria um pedido
   * novo em vez de receber o anterior — que e exatamente o defeito que este
   * campo existe para fechar.
   */
  const draftIdRef = useRef(newSellDraftId());
  // Alvo do voo do item: o total na barra fixa, que e o que rola em seguida.
  const totalRef = useRef<HTMLDivElement | null>(null);
  // "Registrar venda" confirma com o risco verde por 1,4 s (Movimento Brasa).
  const [justRegistered, setJustRegistered] = useState(false);
  useEffect(() => {
    if (!justRegistered) return;
    const timer = window.setTimeout(() => setJustRegistered(false), 1400);
    return () => window.clearTimeout(timer);
  }, [justRegistered]);

  const productsQuery = useQuery({
    queryKey: ["sell", "products"],
    enabled: Boolean(token),
    // `limit` NAO e aceito por /products (forbidNonWhitelisted devolve 400).
    queryFn: () => api.products(token as string, { isActive: true }),
    // Cadencia garantida < staleAfterMs (5min): W/2 impede o stale-refetch
    // permanente no balcao parado.
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  /*
   * CATEGORIAS COMO FILTRO DE UM TOQUE. Quem atende em pe nao digita: com
   * quarenta produtos a busca por texto era o unico caminho. As categorias
   * vem do mesmo cadastro do cardapio; sem categoria cadastrada, nenhum chip
   * aparece e a tela fica como era. A consulta e a mesma chave do cardapio
   * (["categories"]), entao o cache e compartilhado.
   */
  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    enabled: Boolean(token),
    queryFn: () => api.categories(token as string),
    staleTime: 5 * 60_000,
  });
  const [categoryId, setCategoryIdState] = useState<string | null>(null);
  // Bloco dos grupos: recebe `data-vt` durante a troca de chip (ver acima).
  const groupsRef = useRef<HTMLDivElement | null>(null);
  const setCategoryId = (next: string | null) =>
    withQueueTransition(groupsRef.current, () => setCategoryIdState(next));
  // A sacola: recebe `data-vt` enquanto uma linha sai (ver acima).
  const cartRef = useRef<HTMLElement | null>(null);

  // Dentro de uma marca, a venda e dela e so oferece o cardapio dela.
  const { activeBrandId, switchCount } = useBrandLens();
  const streetSale = user?.operationalView === "STREET";
  const sellable = useMemo(
    () =>
      (productsQuery.data ?? []).filter(
        (product) =>
          productIsSellable(product, { streetSale }) &&
          productInBrand(product, activeBrandId),
      ),
    [activeBrandId, productsQuery.data, streetSale],
  );
  const saleBrandId = realBrandId(activeBrandId);
  // A sacola fica com o que a marca nova vende: o resto sairia no nome errado.
  const seenSwitch = useRef(switchCount);
  useEffect(() => {
    if (seenSwitch.current === switchCount) return;
    seenSwitch.current = switchCount;
    const here = new Set(sellable.map((product) => product.id));
    setLines((current) => current.filter((line) => here.has(line.productId)));
  }, [sellable, switchCount]);
  const categoryChips = useMemo(() => {
    const counts = new Map<string | null, number>();
    for (const product of sellable) {
      const key = product.categoryId ?? null;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const named = (categoriesQuery.data ?? [])
      .filter((category: Category) => counts.has(category.id))
      .sort(compareCategories)
      .map((category: Category) => ({
        id: category.id as string | null,
        name: category.name,
        count: counts.get(category.id) ?? 0,
      }));
    if (counts.has(null) && named.length > 0) {
      named.push({ id: UNCATEGORIZED, name: "", count: counts.get(null) ?? 0 });
    }
    return named;
  }, [sellable, categoriesQuery.data]);
  const categoryNames = useMemo(
    () =>
      new Map(
        (categoriesQuery.data ?? []).map((category: Category) => [
          category.id,
          category.name,
        ]),
      ),
    [categoriesQuery.data],
  );
  /*
   * COR QUE SIGNIFICA: UM TOM POR CATEGORIA, O MESMO EM TODO O BALCAO.
   *
   * A categoria e dado dinamico — nao existe cor "certa" para Calabresa. O que
   * existe e a garantia de que o ladrilho, o chip e a linha da sacola da MESMA
   * categoria recebem o MESMO tom. O tom sai da POSICAO da categoria na ordem
   * do cardapio (`compareCategories`: `sortOrder`, depois nome — a mesma
   * ordem dos chips, da esquerda para a direita), nunca do nome em si:
   * `index % 6 + 1` vira `data-cat="N"` e a folha resolve `--sell-cat`
   * (sell.css). Reordenar o cardapio muda o tom das categorias — aceitavel, e
   * o operador ve a mudanca na fileira de chips, que e a legenda. "Sem
   * categoria" nao entra: sem categoria, sem cor.
   *
   * A POSICAO E NA LISTA COMPLETA DE CATEGORIAS, NUNCA NOS CHIPS VISIVEIS. Os
   * chips so mostram categorias com produto vendavel agora; se o tom saisse
   * deles, esgotar uma categoria no meio do turno (o cardapio recarrega a
   * cada 150 s) apagaria o chip dela e recoloriria TODAS as seguintes — e a
   * linha da sacola de um produto dela perderia tom e rotulo. Com a lista
   * completa, esgotar nao muda tom nenhum: a categoria some da fileira e as
   * outras ficam onde estavam. Uma categoria nova no fim do cardapio tambem
   * nao mexe nas anteriores; so uma inserida no meio (ou reordenada) mexe.
   */
  const categoryTone = useMemo(() => {
    const tones = new Map<string, number>();
    [...(categoriesQuery.data ?? [])]
      .sort(compareCategories)
      .forEach((category: Category, index) => {
        tones.set(category.id, (index % CATEGORY_TONES) + 1);
      });
    return tones;
  }, [categoriesQuery.data]);
  // A linha da sacola so guarda `productId`; o tom dela vem do produto, e o
  // mapa inclui os indisponiveis porque a linha pode sobreviver ao produto —
  // e o rotulo vem de `categoryNames`, que cobre o cardapio inteiro, entao a
  // linha de uma categoria esgotada continua com tom e nome.
  const categoryByProduct = useMemo(
    () =>
      new Map(
        (productsQuery.data ?? []).map((product) => [
          product.id,
          product.categoryId ?? null,
        ]),
      ),
    [productsQuery.data],
  );
  const toneOfProduct = (productId: string) => {
    const category = categoryByProduct.get(productId);
    return category ? categoryTone.get(category) : undefined;
  };
  // "Todos" e o estado inicial; um chip selecionado que sumiu do cardapio
  // volta para "Todos" em vez de deixar a grade vazia sem explicacao.
  const activeCategory =
    categoryId !== null && !categoryChips.some((chip) => chip.id === categoryId)
      ? null
      : categoryId;

  const products = useMemo(() => {
    const scoped =
      activeCategory === null
        ? sellable
        : sellable.filter(
            (product) =>
              (product.categoryId ?? UNCATEGORIZED) === activeCategory,
          );
    const term = search.trim().toLowerCase();
    if (!term) return scoped;
    return scoped.filter((product) =>
      product.name.toLowerCase().includes(term),
    );
  }, [sellable, activeCategory, search]);
  /*
   * A GRADE E AGRUPADA POR CATEGORIA, NA ORDEM DOS CHIPS.
   *
   * Com "Todos" cada categoria vira um grupo com cabecalho no padrao de Mesas
   * (features/operations/TablesSection.tsx: icone, rotulo, divisor,
   * contagem). A contagem e VERDADEIRA porque o catalogo inteiro esta no
   * cliente: `api.products` e uma consulta so, sem pagina (`/products` nem
   * aceita `limit`), entao o numero do cabecalho e o numero de ladrilhos
   * abaixo dele — com a busca ativa, os que a busca deixou. Com um chip
   * selecionado sobra um grupo, e o cabecalho fica: e ele que diz, pela cor
   * e pelo nome, em que categoria o operador esta.
   */
  const groups = useMemo(() => {
    const byCategory = new Map<string, Product[]>();
    for (const product of products) {
      const key = product.categoryId ?? UNCATEGORIZED;
      const bucket = byCategory.get(key);
      if (bucket) bucket.push(product);
      else byCategory.set(key, [product]);
    }
    const ordered: Array<{
      key: string;
      /** `null` = grupo sem cabecalho (produto sem chip). */
      name: string | null;
      tone: number | undefined;
      products: Product[];
    }> = categoryChips
      .filter((chip) => chip.id !== null && byCategory.has(chip.id))
      .map((chip) => ({
        key: chip.id as string,
        name: chip.id === UNCATEGORIZED ? t("sell.uncategorized") : chip.name,
        tone:
          chip.id === UNCATEGORIZED
            ? undefined
            : categoryTone.get(chip.id as string),
        products: byCategory.get(chip.id as string) as Product[],
      }));
    // Produto cuja categoria nao tem chip (cadastro sem categoria nenhuma, ou
    // categoria que sumiu do cardapio): a grade continua inteira, num grupo
    // final SEM cabecalho — nao ha nome nem tom a inventar para ele.
    const rest = [...byCategory.entries()]
      .filter(([key]) => !ordered.some((group) => group.key === key))
      .flatMap(([, bucket]) => bucket);
    if (rest.length > 0) {
      ordered.push({
        key: "__rest__",
        name: null,
        tone: undefined,
        products: rest,
      });
    }
    return ordered;
  }, [products, categoryChips, categoryTone, t]);
  const sellableProductIds = useMemo(
    () =>
      new Set(
        (productsQuery.data ?? [])
          .filter((product) => productIsSellable(product, { streetSale }))
          .map((product) => product.id),
      ),
    [productsQuery.data, streetSale],
  );
  const unavailableLines = lines.filter(
    (line) => !sellableProductIds.has(line.productId),
  );
  const productsState = deriveRemoteDataState({
    signals: [productsQuery],
    hasData: productsQuery.data !== undefined,
    isEmpty:
      productsQuery.data !== undefined && productsQuery.data.length === 0,
    online,
    staleAfterMs: 5 * 60_000,
  });

  useEffect(() => {
    onRemoteStateChange?.(productsState, productsQuery.dataUpdatedAt);
  }, [onRemoteStateChange, productsQuery.dataUpdatedAt, productsState]);

  const totalCents = useMemo(() => cartTotalCents(lines), [lines]);
  const itemCount = useMemo(() => cartItemCount(lines), [lines]);
  // Quantidade por produto para o selo no ladrilho (duas linhas do mesmo
  // produto com escolhas diferentes somam no mesmo selo).
  const quantityByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of lines) {
      map.set(line.productId, (map.get(line.productId) ?? 0) + line.quantity);
    }
    return map;
  }, [lines]);

  /**
   * Um toque no produto. Com grupo vinculado, abre o seletor; sem grupo, soma
   * direto — pedir confirmacao para uma agua seria um toque a mais em pe.
   */
  const pick = (product: Product, origin?: HTMLElement) => {
    if (
      submitting.current ||
      completionBusy ||
      !sellableProductIds.has(product.id)
    )
      return;
    /*
     * A VENDA SEGUINTE NAO APAGA A CONTA QUE AINDA NAO FOI PAGA.
     *
     * Antes disto o toque no ladrilho zerava `lastSale` — era so um
     * comprovante, e perder o codigo nao custava dinheiro. Agora ele carrega
     * um SALDO: zera-lo com o cliente devendo tiraria da tela a unica pista de
     * que falta receber, e o operador so descobriria na conferencia da gaveta.
     * Paga, ela sai; devendo, ela vira a faixa da barra de cima e continua
     * visivel enquanto a proxima sacola e montada.
     */
    setLastSale((current) => {
      if (!current?.bill) return null;
      return current.bill.status === "CLOSED" ? null : current;
    });
    if (productNeedsChoice(product)) {
      setChoosing(product);
      return;
    }
    flyTo(origin ?? null, totalRef.current);
    setLines((current) =>
      addCartLine(current, {
        productId: product.id,
        name: product.name,
        unitPriceCents: product.priceCents,
      }),
    );
  };

  const addChosen = (entry: DirectCartEntry) => {
    if (submitting.current || !sellableProductIds.has(entry.productId)) return;
    setChoosing(null);
    setLines((current) => addCartLine(current, entry));
  };

  const clearCart = () => {
    if (submitting.current) return;
    withQueueTransition(cartRef.current, () => setLines([]));
  };

  const changeQuantity = (lineId: string, delta: number) => {
    if (submitting.current) return;
    const line = lines.find((entry) => entry.id === lineId);
    if (delta > 0 && (!line || !sellableProductIds.has(line.productId))) return;
    setLines((current) => changeCartQuantity(current, lineId, delta));
  };

  const sale = useMutation({
    mutationFn: async (draft: {
      customerName: string;
      lines: DirectCartLine[];
    }) => {
      /*
       * A CHAVE E DO RASCUNHO, NAO DA TENTATIVA.
       *
       * Antes disto, `api.createDirectOrder` nao mandava chave e `apiFetch`
       * carimbava um UUID novo a cada chamada. O servidor exige idempotencia
       * nesta rota e deduplica por (escopo, chave) mais a impressao digital do
       * corpo — mas com chave nova nao ha o que deduplicar. O toque duplo ja
       * estava coberto pela trava sincrona abaixo; o furo era a RESPOSTA
       * PERDIDA: o tempo limite de comando e 25 s, o pedido pode ter sido
       * gravado, o botao reabre e o operador toca de novo. Duas contas, com o
       * cliente na frente.
       *
       * `draftIdRef` roda so quando a venda CONFIRMA, entao "mais um cafe" e
       * uma venda nova, e nao um replay silencioso da anterior.
       */
      const items = cartToDirectItems(draft.lines);
      const identity = {
        draftId: draftIdRef.current,
        customerName: draft.customerName,
        items,
      };
      const idempotencyKey = await sellDraftIdempotencyKey(identity);
      const result = await api.createDirectOrder(
        token as string,
        {
          channel: "COUNTER",
          ...(saleBrandId ? { brandId: saleBrandId } : {}),
          customerName: draft.customerName.trim() || undefined,
          items,
        },
        { idempotencyKey },
      );
      return { result, identity, idempotencyKey };
    },
    onSuccess: async ({ result, identity, idempotencyKey }) => {
      /*
       * So aqui a chave pode sair: enquanto a resposta nao voltou, e ela que
       * faz a retentativa receber o pedido anterior em vez de criar outro.
       */
      await clearSellDraftIdempotencyKey(identity, idempotencyKey);
      draftIdRef.current = newSellDraftId();
      // O comprovante fica na tela ate a proxima venda comecar: quem vende na
      // rua costuma precisar dizer o codigo em voz alta para o cliente.
      const bill = result.order.bill;
      setLastSale({
        code: result.order.code ?? result.order.id.slice(0, 8),
        // Sem `bill` na resposta a tela NAO inventa um painel de recebimento:
        // ela volta a ser o que era, com o comprovante e nada mais.
        bill: bill ?? null,
      });
      setWalletPrompt(false);
      setWalletReason("");
      setJustRegistered(true);
      setLines([]);
      setCustomerName("");
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onSettled: () => {
      submitting.current = false;
    },
  });

  /*
   * RECEBER E DOIS PASSOS, e o segundo nao e opcional.
   *
   * `registerBillPayment` devolve a chave de idempotencia que ele mesmo
   * derivou da intencao; `confirmBillPaymentIntent` a libera. Sem o segundo
   * passo a chave fica presa e o proximo recebimento IGUAL (mesmo metodo,
   * mesmo valor, mesma conta) seria deduplicado contra o anterior. E o mesmo
   * par que a Conta usa em BillingCenter.
   */
  const receive = useMutation({
    mutationFn: async (input: {
      payment: { method: PaymentMethod; amountCents: number; note?: string };
      walletReason?: string;
    }) => {
      const billId = lastSale?.bill?.id;
      if (!billId) throw new Error(t("sell.receive.noBill"));
      /*
       * O MOTIVO DA CARTEIRA FAZ PARTE DA IDENTIDADE DO COMANDO.
       * `paymentIntentIdempotencyKey` o inclui na chave, entao reenviar com
       * motivo depois de um bloqueio nasce com chave NOVA — reusar a da
       * tentativa bloqueada voltaria 409.
       */
      const body = {
        ...input.payment,
        ...(input.walletReason ? { walletReason: input.walletReason } : {}),
      };
      const { bill, idempotencyKey } = await api.registerBillPayment(
        token as string,
        billId,
        body,
      );
      await api.confirmBillPaymentIntent(billId, body, idempotencyKey);
      return bill;
    },
    onSuccess: (bill) => {
      setWalletPrompt(false);
      setWalletReason("");
      setLastSale((current) =>
        current?.bill?.id === bill.id
          ? {
              ...current,
              bill,
            }
          : current,
      );
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (error) => {
      if (isCashRegisterRequired(error)) setWalletPrompt(true);
    },
  });

  const remainingCents = lastSale?.bill
    ? Math.max(0, lastSale.bill.totalCents - lastSale.bill.paidCents)
    : 0;
  const settled = Boolean(lastSale?.bill) && remainingCents === 0;

  const canSell =
    lines.length > 0 &&
    unavailableLines.length === 0 &&
    choosing === null &&
    Boolean(token) &&
    !sale.isPending &&
    !completionBusy &&
    !receive.isPending &&
    lastSale?.bill?.status !== "PAID" &&
    isRemoteAuthorityKnown(productsState);

  const confirmState: ButtonActionState = sale.isPending
    ? "loading"
    : justRegistered
      ? "success"
      : "idle";

  const registerSale = () => {
    if (!canSell || submitting.current) return;
    // Trava tambem os callbacks antes do proximo render. O snapshot enviado
    // continua sendo a unica sacola editavel ate o pedido terminar.
    submitting.current = true;
    sale.mutate({ customerName, lines });
  };

  return (
    <RemoteDataBoundary
      state={productsState}
      updatedAt={productsQuery.dataUpdatedAt}
      surface="sell-products"
      onRetry={() => productsQuery.refetch()}
      blockInteractionWhenStale
    >
      {/*
        BALCAO DE DUAS METADES (07/09/2026). A tela nasceu para o celular na
        rua e estava sendo usada num monitor: uma fileira de ladrilhos pequenos
        e 80 % de vazio, com a sacola invisivel ate o primeiro toque. A partir
        de 1024px o catalogo fica a esquerda e a sacola a direita, fixa, com o
        total e o botao no proprio rodape dela; abaixo disso a coluna e uma so,
        a sacola volta para baixo da grade e a barra fixa do total continua
        (com a regra dos 760px que impede a navegacao de cobrir o botao).
        A barra de cima do aplicativo e dona do H1, entao esta tela nao repete
        titulo nenhum.
      */}
      <div className="sell-page ros-cascade" aria-busy={sale.isPending}>
        <div className="sell-catalog">
          <div className="sell-toolbar">
            <label className="sell-search">
              <Search size={18} aria-hidden="true" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("sell.searchPlaceholder")}
                aria-label={t("sell.searchPlaceholder")}
                type="search"
              />
            </label>
            {lastSale &&
              (remainingCents > 0 ? (
                <p className="sell-receipt is-owed" role="status">
                  {t("sell.receive.owedChip", {
                    code: lastSale.code,
                    amount: formatCurrency(remainingCents),
                  })}
                </p>
              ) : (
                <p className="sell-receipt" role="status">
                  <Check size={16} aria-hidden="true" />
                  {t("sell.registered", { code: lastSale.code })}
                </p>
              ))}
          </div>

          {categoryChips.length > 0 && (
            <div
              className="sell-categories"
              role="group"
              aria-label={t("sell.categoriesAria")}
            >
              {/* Brasa no toque, como no ladrilho: a classe e o que a folha
                  acende (`.sell-chip.is-pressed::after`). */}
              <button
                type="button"
                className="sell-chip"
                aria-pressed={activeCategory === null}
                onPointerDown={emberPointerDown}
                onClick={() => setCategoryId(null)}
              >
                {t("sell.allCategories")}
                <span>{sellable.length}</span>
              </button>
              {categoryChips.map((chip) => (
                <button
                  key={chip.id ?? UNCATEGORIZED}
                  type="button"
                  className="sell-chip"
                  aria-pressed={activeCategory === chip.id}
                  onPointerDown={emberPointerDown}
                  /* O chip carrega o tom da categoria: a fileira de chips e a
                     legenda da grade, e o selecionado se pinta com ele. */
                  data-cat={
                    chip.id === UNCATEGORIZED
                      ? undefined
                      : categoryTone.get(chip.id as string)
                  }
                  onClick={() => setCategoryId(chip.id)}
                >
                  {chip.id === UNCATEGORIZED
                    ? t("sell.uncategorized")
                    : chip.name}
                  <span>{chip.count}</span>
                </button>
              ))}
            </div>
          )}

          {productsQuery.isLoading ? (
            /* O ESQUELETO TEM A FORMA DO QUE VEM (o mesmo criterio de
               billing/BillsList.tsx): um cabecalho de grupo mudo e seis
               ladrilhos da altura do ladrilho real, chegando na mesma
               cascata. Uma frase de 0,88 rem sem caixa fazia a grade "pular"
               de forma quando o catalogo chegava. `role="status"` com o texto
               so para leitor de tela; o desenho e decorativo. */
            <div className="sell-groups sell-skeleton" role="status">
              <span className="ros-sr-only">{t("sell.loading")}</span>
              <section className="sell-group" aria-hidden="true">
                <h3 className="sell-group-head">
                  <Skeleton width="6.5rem" height={10} radius={999} />
                  <i aria-hidden="true" />
                </h3>
                <ul className="sell-grid ros-cascade">
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <li key={index}>
                      <Skeleton height="100%" radius=".95rem" />
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          ) : sellable.length === 0 ? (
            <p className="sell-empty">{t("sell.noProducts")}</p>
          ) : products.length === 0 ? (
            <p className="sell-empty">{t("sell.noProductsInCategory")}</p>
          ) : (
            <div className="sell-groups" ref={groupsRef}>
              {groups.map((group) => (
                <section
                  key={group.key}
                  className="sell-group"
                  data-cat={group.tone}
                >
                  {group.name !== null && (
                    /* O cabecalho tem nome de transicao proprio para deslizar
                       junto com os ladrilhos na troca de chip (ver
                       withQueueTransition). */
                    <h3
                      className="sell-group-head"
                      style={
                        {
                          "--sell-vt": `grupo-${transitionIdent(group.key)}`,
                        } as CSSProperties
                      }
                    >
                      <span className="sell-swatch" aria-hidden="true" />
                      <span>{group.name}</span>
                      <i aria-hidden="true" />
                      <b>{group.products.length}</b>
                    </h3>
                  )}
                  <ul className="sell-grid ros-cascade">
                    {group.products.map((product) => (
                      <li
                        key={product.id}
                        /* A identidade que o navegador usa para saber que ESTE
                           ladrilho e o mesmo antes e depois da troca de chip;
                           `view-transition-name` nao aceita valor comecando por
                           digito, entao o id vai prefixado. */
                        style={
                          {
                            "--sell-vt": `produto-${product.id}`,
                          } as CSSProperties
                        }
                      >
                        <button
                          type="button"
                          className={`sell-product${quantityByProduct.has(product.id) ? " in-cart" : ""}`}
                          data-cat={group.tone}
                          disabled={sale.isPending || completionBusy}
                          onPointerDown={emberPointerDown}
                          onClick={(event) =>
                            pick(product, event.currentTarget)
                          }
                        >
                          {/* Selo de quantidade: salta ao entrar; decorativo, porque a
                              sacola ao lado ja diz a quantidade em texto. */}
                          {quantityByProduct.has(product.id) && (
                            <span
                              className="sell-product-qty"
                              aria-hidden="true"
                            >
                              {quantityByProduct.get(product.id)}
                            </span>
                          )}
                          <span className="sell-product-name">
                            {product.name}
                          </span>
                          <span className="sell-product-foot">
                            <span className="sell-product-price">
                              {formatCurrency(product.priceCents)}
                            </span>
                            {/* Avisa ANTES do toque que este item pede escolha: quem
                                esta com o cliente na frente decide por onde comecar.
                                Sem escolha, a categoria vira a legenda do ladrilho, mas
                                so no grupo SEM cabecalho: com cabecalho ela repetia o
                                nome dele em cada ladrilho. */}
                            {productNeedsChoice(product) ? (
                              <span className="sell-product-choice">
                                {t("sell.needsChoice")}
                              </span>
                            ) : group.name === null &&
                              product.categoryId &&
                              categoryNames.has(product.categoryId) ? (
                              <span className="sell-product-cat">
                                {categoryNames.get(product.categoryId)}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>

        <aside className="sell-cart-panel" aria-label={t("sell.cart")}>
          <header className="sell-cart-head">
            <strong>{t("sell.cart")}</strong>
            <span>{t("sell.itemCount", { count: itemCount })}</span>
            {lines.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={sale.isPending}
                onClick={clearCart}
              >
                {t("sell.clearCart")}
              </Button>
            )}
          </header>

          <div className="sell-cart-body">
            {/* A sacola vazia nao e uma sacola: o bloco `.sell-cart` so existe
              com linhas dentro, e o teste de comportamento se apoia nisso para
              saber que a venda terminou. */}
            {/*
            O RECEBIMENTO OCUPA A COLUNA DA SACOLA, e nao uma gaveta nova.
            Terminada a venda, a sacola esvazia e este e o espaco para onde o
            operador ja esta olhando — com o cliente na frente, mandar procurar
            outra tela e o mesmo que nao ter a funcionalidade.
          */}
            {lines.length === 0 && lastSale?.bill ? (
              <section
                className="sell-receive"
                aria-label={t("sell.receive.aria")}
              >
                <header className="sell-receive-head">
                  <strong>
                    {t("sell.receive.title", { code: lastSale.code })}
                  </strong>
                  <span className={settled ? "is-settled" : undefined}>
                    {settled
                      ? t("sell.receive.settled")
                      : t("sell.receive.remaining", {
                          amount: formatCurrency(remainingCents),
                        })}
                  </span>
                </header>

                {settled ? (
                  <p className="sell-receive-done" role="status">
                    <Check size={18} aria-hidden="true" />
                    {t(
                      lastSale.bill.status === "CLOSED"
                        ? "sell.finish.closedHint"
                        : "sell.receive.doneHint",
                    )}
                  </p>
                ) : !canReceive ? (
                  /* Porta pintada e pior que porta ausente: sem a chave de
                   receber, a tela DIZ onde o dinheiro ficou em vez de abrir um
                   formulario que o servidor recusaria. */
                  <p className="sell-receive-blocked" role="status">
                    {t("sell.receive.noPermission")}
                  </p>
                ) : (
                  <>
                    <RegisterPaymentForm
                      targetId={lastSale.bill.id}
                      targetLabel={t("sell.receive.title", {
                        code: lastSale.code,
                      })}
                      remainingCents={remainingCents}
                      busy={receive.isPending}
                      /* Perdoar conta e decisao de gerencia, nao de balcao. */
                      allowCourtesy={false}
                      allowOverpayment={allowOverpayment}
                      onSubmit={async (payment) => {
                        try {
                          await receive.mutateAsync({ payment });
                          return true;
                        } catch {
                          return false;
                        }
                      }}
                    />

                    {walletPrompt && (
                      <div className="sell-wallet-prompt" role="group">
                        <strong>{t("sell.receive.wallet.title")}</strong>
                        <span>{t("sell.receive.wallet.body")}</span>
                        <label>
                          <span>{t("sell.receive.wallet.reasonLabel")}</span>
                          <input
                            value={walletReason}
                            disabled={receive.isPending}
                            onChange={(event) =>
                              setWalletReason(event.target.value)
                            }
                            placeholder={t(
                              "sell.receive.wallet.reasonPlaceholder",
                            )}
                          />
                        </label>
                        <div className="sell-wallet-actions">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={receive.isPending}
                            onClick={() => {
                              setWalletPrompt(false);
                              setWalletReason("");
                            }}
                          >
                            {t("sell.receive.wallet.cancel")}
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={
                              receive.isPending ||
                              walletReason.trim().length < 3
                            }
                            onClick={() => {
                              const payment = receive.variables?.payment;
                              if (!payment) return;
                              receive.mutate({
                                payment,
                                walletReason: walletReason.trim(),
                              });
                            }}
                          >
                            {t("sell.receive.wallet.confirm")}
                          </Button>
                        </div>
                      </div>
                    )}

                    {receive.isError && !walletPrompt && (
                      <p className="sell-error" role="alert">
                        {operatorErrorMessage(
                          receive.error,
                          t,
                          t("sell.receive.failed"),
                        )}
                      </p>
                    )}
                  </>
                )}
              </section>
            ) : lines.length === 0 ? (
              <p className="sell-cart-empty">
                <ShoppingBag size={22} aria-hidden="true" />
                {t("sell.cartEmpty")}
              </p>
            ) : (
              <section
                className="sell-cart"
                aria-label={t("sell.cartAria")}
                ref={cartRef}
              >
                <ul>
                  {lines.map((line) => (
                    /* A linha leva o tom da categoria do produto: o operador
                     confere o pedido pela cor (quadradinho e rotulo) antes de
                     ler. A borda esquerda NAO: ela e de estado, e aqui nao ha.
                     O nome de transicao so vale enquanto a sacola esta em
                     `data-vt` (uma linha saindo). */
                    <li
                      key={line.id}
                      data-cat={toneOfProduct(line.productId)}
                      style={
                        {
                          "--sell-vt": `sacola-${transitionIdent(line.id)}`,
                        } as CSSProperties
                      }
                    >
                      <span className="sell-cart-name">
                        {line.name}
                        {/* Duas linhas do mesmo produto so se distinguem pela
                            escolha: sem esta frase o operador nao sabe qual e qual. */}
                        {line.modifierSummary && (
                          <small className="sell-cart-choice">
                            {line.modifierSummary}
                          </small>
                        )}
                        {toneOfProduct(line.productId) !== undefined && (
                          <small className="sell-cart-cat">
                            <span className="sell-swatch" aria-hidden="true" />
                            {categoryNames.get(
                              categoryByProduct.get(line.productId) as string,
                            )}
                          </small>
                        )}
                        <small className="sell-cart-each">
                          {t("sell.each", {
                            price: formatCurrency(line.unitPriceCents),
                          })}
                        </small>
                        {!sellableProductIds.has(line.productId) && (
                          <small className="sell-error" role="alert">
                            {t("sell.unavailableCart", { name: line.name })}
                          </small>
                        )}
                      </span>
                      <span className="sell-cart-controls">
                        <button
                          type="button"
                          className="sell-cart-btn"
                          disabled={sale.isPending}
                          onPointerDown={emberPointerDown}
                          onClick={() => {
                            if (submitting.current) return;
                            const unavailable = !sellableProductIds.has(
                              line.productId,
                            );
                            const update = () => {
                              if (unavailable) {
                                setLines((current) =>
                                  removeCartLine(current, line.id),
                                );
                              } else {
                                changeQuantity(line.id, -1);
                              }
                            };
                            // So a REMOCAO transiciona: um passo de quantidade
                            // nao desmonta linha nenhuma, e o numero ja tem o
                            // proprio `aria-live`.
                            if (unavailable || line.quantity === 1) {
                              withQueueTransition(cartRef.current, update);
                            } else {
                              update();
                            }
                          }}
                          aria-label={t(
                            sellableProductIds.has(line.productId)
                              ? "sell.decrease"
                              : "sell.remove",
                            { name: line.name },
                          )}
                        >
                          {line.quantity === 1 ||
                          !sellableProductIds.has(line.productId) ? (
                            <Trash2 size={16} />
                          ) : (
                            <Minus size={16} />
                          )}
                        </button>
                        <b aria-live="polite">{line.quantity}</b>
                        <button
                          type="button"
                          className="sell-cart-btn"
                          disabled={
                            sale.isPending ||
                            !sellableProductIds.has(line.productId)
                          }
                          onPointerDown={emberPointerDown}
                          onClick={() => changeQuantity(line.id, 1)}
                          aria-label={t("sell.increase", { name: line.name })}
                        >
                          <Plus size={16} />
                        </button>
                      </span>
                      <span className="sell-cart-total">
                        {formatCurrency(line.unitPriceCents * line.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>

                <label className="sell-customer">
                  <span>{t("sell.customerOptional")}</span>
                  <input
                    value={customerName}
                    disabled={sale.isPending}
                    onChange={(event) => {
                      if (!submitting.current)
                        setCustomerName(event.target.value);
                    }}
                    placeholder={t("sell.customerPlaceholder")}
                  />
                </label>
              </section>
            )}

            {lastSale?.bill && token ? (
              <Suspense
                fallback={<p role="status">{t("sell.finish.loadingFiscal")}</p>}
              >
                <SellCompletionPanel
                  key={lastSale.bill.id}
                  token={token}
                  bill={lastSale.bill}
                  onBusyChange={setCompletionBusy}
                  onBillChange={(bill) =>
                    setLastSale((current) =>
                      current?.bill?.id === bill.id
                        ? { ...current, bill }
                        : current,
                    )
                  }
                />
              </Suspense>
            ) : null}
            {lines.length > 0 && lastSale?.bill?.status === "PAID" ? (
              <p className="sell-completion-hint" role="status">
                {t("sell.finish.beforeNextSale")}
              </p>
            ) : null}
          </div>
          <footer
            className={`sell-bar${lastSale?.bill?.status === "PAID" ? " is-awaiting-close" : ""}`}
            hidden={Boolean(lastSale?.bill && lines.length === 0)}
          >
            <div className="sell-bar-total" ref={totalRef}>
              <span>{t("sell.total")}</span>
              <b>
                <RollingNumber value={formatCurrency(totalCents)} />
              </b>
            </div>
            <Button
              variant="primary"
              size="lg"
              className="sell-confirm"
              state={confirmState}
              // Enquanto confirma (success) a sacola ja esvaziou e `canSell` e
              // falso; o botao nao pode apagar no meio do risco verde.
              disabled={
                completionBusy ||
                lastSale?.bill?.status === "PAID" ||
                (!canSell && confirmState === "idle")
              }
              onClick={registerSale}
              iconLeft={<ShoppingBag size={18} aria-hidden="true" />}
            >
              {sale.isPending ? t("sell.registering") : t("sell.register")}
            </Button>
          </footer>
        </aside>

        {sale.isError && (
          <p className="sell-error sell-error-global" role="alert">
            {operatorErrorMessage(sale.error, t, t("sell.failed"))}
          </p>
        )}

        <DialogPresence>
          {choosing && token && !sale.isPending && (
            <ProductChoiceDialog
              token={token}
              product={choosing}
              onClose={() => setChoosing(null)}
              onConfirm={addChosen}
            />
          )}
        </DialogPresence>
      </div>
    </RemoteDataBoundary>
  );
}
