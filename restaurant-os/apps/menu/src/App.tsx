import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { AddressStep, type AddressForm } from './screens/AddressStep';
import { CheckoutScreen } from './screens/CheckoutScreen';
import { DoneScreen } from './screens/DoneScreen';
import { ItemSheet } from './screens/ItemSheet';
import { MenuScreen } from './screens/MenuScreen';
import { StoreHeader } from './screens/StoreHeader';
import { useCart } from './state/cart';
import { t } from './strings';

type Step = 'menu' | 'checkout' | 'address' | 'done';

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
  const [sheetItem, setSheetItem] = useState<MenuItem | null>(null);
  const [placed, setPlaced] = useState<{
    token: string;
    status: OrderStatus;
  } | null>(null);

  // Retirada e o padrao porque e o que toda loja consegue fazer; entrega
  // depende de area e de cotacao.
  const [fulfillment, setFulfillment] = useState<Fulfillment>('PICKUP');
  // O rascunho do endereco sobrevive ao envio (quem pede de novo nao redigita);
  // a cotacao NAO — o token e de uso unico e a taxa envelhece.
  const [addressForm, setAddressForm] = useState<AddressForm | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);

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
    cart.reconcile(available);
    // `cart.reconcile` é estável (useCallback sem dependências); incluí-lo
    // criaria um laço a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories]);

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
        })),
      });
      setPlaced({ token: result.trackingToken, status: result.status });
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
        onNewOrder={() => {
          setPlaced(null);
          setStep('menu');
        }}
      />
    );
  }

  return (
    <div className="shop">
      <StoreHeader store={store} open={open} />

      {step === 'menu' ? (
        <MenuScreen
          store={store}
          categories={categories}
          cart={cart}
          open={open}
          onPick={setSheetItem}
          onCheckout={() => setStep('checkout')}
        />
      ) : step === 'address' ? (
        <AddressStep
          slug={slug}
          currency={store?.currency ?? 'BRL'}
          initial={addressForm}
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

      {sheetItem && store ? (
        <ItemSheet
          item={sheetItem}
          currency={store.currency}
          onClose={() => setSheetItem(null)}
          onAdd={(quantity, note) => {
            cart.add(
              {
                productId: sheetItem.id,
                name: sheetItem.name,
                priceCents: sheetItem.priceCents,
                note,
              },
              quantity,
            );
            setSheetItem(null);
          }}
        />
      ) : null}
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
