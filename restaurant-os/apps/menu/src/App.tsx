import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  newClientRequestId,
  ShopError,
  type Fulfillment,
  type MenuCategory,
  type MenuItem,
  type OrderStatus,
  type PaymentIntent,
  type Quote,
  type Store,
} from './api';
import { OrderPanel } from './components/OrderPanel';
import {
  ProductConfigurator,
  type ConfiguratorDraft,
} from './components/ProductConfigurator';
import { Sheet } from './components/Sheet';
import { StoreIdentity } from './components/StoreIdentity';
import { money } from './format';
import { AddressStep, type AddressForm } from './screens/AddressStep';
import { CheckoutScreen } from './screens/CheckoutScreen';
import { DoneScreen } from './screens/DoneScreen';
import { MenuScreen } from './screens/MenuScreen';
import { useCart, type CartChange, type CartLine } from './state/cart';
import { minimumOrderState } from './state/menu-view';
import { extraCents, fromChoices, summarize } from './state/modifiers';
import { createQuoteMemory, type QuoteMemory } from './state/quote-session';
import { t } from './strings';

type Step = 'menu' | 'checkout' | 'address' | 'done';

/**
 * Nome da forma de pagamento na confirmação. Mesmas três do backend, com o
 * texto seguindo a MODALIDADE — pelo mesmo motivo do seletor de pagamento.
 */
function paymentLabelOf(intent: PaymentIntent, pickup: boolean): string {
  if (intent === 'CASH_ON_DELIVERY') return t.payment.cash;
  if (intent === 'CARD_ON_DELIVERY') {
    return pickup ? t.payment.cardPickup : t.payment.card;
  }
  return pickup ? t.payment.pixPickup : t.payment.pix;
}

/**
 * O slug vem do caminho: `/pedir/:slug`. Sem router — uma expressão regular
 * resolve, e um router traria peso e uma superfície de rota que esta página não
 * tem.
 */
function slugFromLocation() {
  const match = /^\/pedir\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])/.exec(
    window.location.pathname.toLowerCase(),
  );
  return match?.[1] ?? null;
}

export function App() {
  const slug = useMemo(slugFromLocation, []);
  const [store, setStore] = useState<Store | null>(null);
  const [categories, setCategories] = useState<MenuCategory[] | null>(null);
  const [open, setOpen] = useState(true);
  const [loadError, setLoadError] = useState<ShopError | null>(null);
  const [step, setStep] = useState<Step>('menu');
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
  const [announcement, setAnnouncement] = useState('');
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
  } | null>(null);

  // Retirada e o padrao porque e o que toda loja consegue fazer; entrega
  // depende de area e de cotacao.
  const [fulfillment, setFulfillment] = useState<Fulfillment>('PICKUP');
  // O rascunho do endereco sobrevive ao envio (quem pede de novo nao redigita);
  // a cotacao NAO — o token e de uso unico e a taxa envelhece.
  const [addressForm, setAddressForm] = useState<AddressForm | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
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
  const quoteMemory = (quoteMemoryRef.current ??= createQuoteMemory());

  const cart = useCart(slug ?? 'none');

  // Uma identidade por sacola, criada quando a sacola nasce e mantida entre
  // tentativas: é o que faz o reenvio colidir na chave única do servidor em vez
  // de virar um segundo pedido na cozinha.
  const [clientRequestId, setClientRequestId] = useState(newClientRequestId);
  const [openedAt] = useState(() => Date.now());

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    // As duas requisições em PARALELO. Encadeá-las somaria uma ida-e-volta de
    // rede móvel ao tempo até o cliente ver comida na tela.
    Promise.all([api.store(slug), api.menu(slug)])
      .then(([loadedStore, loadedMenu]) => {
        if (cancelled) return;
        setStore(loadedStore);
        setCategories(loadedMenu.categories);
        // O padrao e retirada, mas existe loja que SO entrega. O cabecalho e a
        // primeira e unica chance de corrigir isso antes de o cliente montar a
        // sacola inteira e levar uma recusa no envio.
        if (
          loadedStore.fulfillment?.pickup === false &&
          loadedStore.fulfillment?.delivery === true
        ) {
          setFulfillment('DELIVERY');
        }
      })
      .catch((error: unknown) => {
        if (!cancelled && error instanceof ShopError) setLoadError(error);
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  // A cor da filial vira o acento da página: o link é da marca do restaurante.
  useEffect(() => {
    if (!store?.accentColor) return;
    const root = document.documentElement;
    root.style.setProperty('--ros-brand-action', store.accentColor);
    root.style.setProperty('--ros-brand', store.accentColor);
  }, [store?.accentColor]);

  useEffect(() => {
    if (store) document.title = `${store.name} · Peça online`;
  }, [store]);

  // A loja pode fechar enquanto o cliente escolhe. Descobrir isso só no envio
  // seria a pior hora possível.
  useEffect(() => {
    if (!slug || step === 'done') return;
    const check = () =>
      api
        .status(slug)
        .then((result) => setOpen(result.open))
        .catch(() => undefined);
    check();
    const timer = setInterval(check, 60_000);
    return () => clearInterval(timer);
  }, [slug, step]);

  // O cardápio muda durante o serviço. Reconciliar aqui remove da sacola o que
  // esgotou e corrige preço alterado, antes de o cliente se comprometer.
  useEffect(() => {
    if (!categories) return;
    const available = new Map(
      categories
        .flatMap((category) => category.items)
        .filter((item) => item.available)
        .map((item) => [item.id, item.priceCents] as const),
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
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [undo]);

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
          fulfillment === 'DELIVERY' ? (quote?.quoteToken ?? undefined) : undefined,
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
      setPlaced({
        token: result.trackingToken,
        status: result.status,
        // O total vem do SERVIDOR, não da soma local: ele é a autoridade sobre
        // preço e taxa, e mostrar a conta do cliente ao lado de outra do
        // servidor é como uma divergência de centavos vira uma ligação.
        totalCents: result.totalCents,
        paymentIntent: form.payment.intent,
      });
      cart.clear();
      // Sacola nova, identidade nova: o próximo pedido não pode colidir com
      // este e receber a resposta dele.
      setClientRequestId(newClientRequestId());
      // A cotação foi consumida por este pedido. Reaproveitar o token no
      // próximo cobraria a taxa de uma distância que ninguém mediu de novo.
      setQuote(null);
      setStep('done');
    },
    [slug, clientRequestId, openedAt, cart, fulfillment, quote],
  );

  if (!slug || loadError?.status === 404) {
    return (
      <Fallback title={t.errors.notFound} body={t.errors.notFoundHint} />
    );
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

  if (step === 'done' && placed && store) {
    return (
      <DoneScreen
        slug={slug}
        store={store}
        token={placed.token}
        initialStatus={placed.status}
        totalCents={placed.totalCents}
        fulfillment={fulfillment}
        paymentLabel={paymentLabelOf(
          placed.paymentIntent,
          fulfillment === 'PICKUP',
        )}
        onNewOrder={() => {
          setPlaced(null);
          setStep('menu');
        }}
      />
    );
  }

  const minimum = minimumOrderState(
    cart.subtotalCents,
    store?.minOrderCents ?? 0,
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
        note: line.note ?? '',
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
        onSearch={() => {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          window.setTimeout(() => searchRef.current?.focus(), 220);
        }}
        onOpenOrder={() => setOrderOpen(true)}
      />

      {/* O pedido mudou por causa do cardápio: explica ANTES do checkout. */}
      {changes.length > 0 && step === 'menu' ? (
        <div className="shop-layout" style={{ paddingBottom: 0 }}>
          <div className="shop-changed" role="alert">
            <strong>{t.cart.changedTitle}</strong>
            <ul>
              {changes.map((change, index) => (
                <li key={index}>
                  {change.kind === 'removed'
                    ? t.cart.changedRemoved(change.name)
                    : t.cart.changedRepriced(
                        change.name,
                        money(change.fromCents, store?.currency ?? 'BRL'),
                        money(change.toCents, store?.currency ?? 'BRL'),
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

      {step === 'menu' ? (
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
                  store?.currency ?? 'BRL',
                ),
              ),
            );
          }}
          onOpenOrder={() => setOrderOpen(true)}
          onEditLine={editLine}
          onRemoveLine={removeLine}
          onCheckout={() => setStep('checkout')}
        />
      ) : step === 'address' ? (
        <AddressStep
          slug={slug}
          currency={store?.currency ?? 'BRL'}
          initial={addressForm}
          memory={quoteMemory}
          onConfirm={(confirmed, confirmedQuote) => {
            setAddressForm(confirmed);
            setQuote(confirmedQuote);
            setStep('checkout');
          }}
          onPickup={() => {
            // Fora da área não é beco sem saída: a retirada continua de pé e o
            // cliente volta com a sacola intacta.
            setFulfillment('PICKUP');
            setQuote(null);
            setStep('checkout');
          }}
          onBack={() => setStep('checkout')}
        />
      ) : (
        <CheckoutScreen
          store={store}
          cart={cart}
          open={open}
          fulfillment={fulfillment}
          onFulfillmentChange={(next) => {
            setFulfillment(next);
            // Trocar para retirada apaga a cotação: manter a taxa na tela
            // depois de escolher buscar no balcão seria cobrar por nada.
            if (next === 'PICKUP') setQuote(null);
            else if (!quote) setStep('address');
          }}
          deliveryForm={addressForm}
          deliveryQuote={quote}
          onEditAddress={() => setStep('address')}
          onBack={() => setStep('menu')}
          onSubmit={submit}
        />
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
        <Sheet title={t.cart.title} onClose={() => setOrderOpen(false)}>
          <OrderPanel
            lines={cart.lines}
            currency={store.currency}
            subtotalCents={cart.subtotalCents}
            minimum={minimum}
            disabled={!open}
            onEdit={editLine}
            onRemove={removeLine}
            onStepQuantity={cart.stepQuantity}
            onCheckout={() => {
              setOrderOpen(false);
              setStep('checkout');
            }}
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
            style={{ maxWidth: '16rem', margin: '0 auto' }}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
