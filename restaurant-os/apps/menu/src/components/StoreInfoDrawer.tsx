import type { Store } from '../api';
import { Sheet } from './Sheet';
import { StoreContact } from './StoreContact';
import { t } from '../strings';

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
