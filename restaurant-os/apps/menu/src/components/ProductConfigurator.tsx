import {
  MAX_PUBLIC_ORDER_CENTS,
  checkedMultiplyCents,
} from '@restaurant-os/money-core';
import { useRef, useState } from 'react';
import type { MenuItem, ModifierChoice } from '../api';
import { flyToCart } from '../state/fly-to-cart';
import { money } from '../format';
import { hueOf, initialsOf } from '../state/menu-view';
import { preferredScrollBehavior } from '../state/motion';
import {
  allSatisfied,
  configuredUnitCents,
  firstInvalidGroup,
  fromChoices,
  groupStates,
  requiredProgress,
  toChoices,
  toggleOption,
  type Selection,
} from '../state/modifiers';
import { t } from '../strings';
import { PriceTicker } from './PriceTicker';
import { Sheet } from './Sheet';
import { Stepper } from './OrderPanel';

export type ConfiguratorDraft = {
  quantity: number;
  note: string;
  modifiers: ModifierChoice[];
};

/**
 * CONFIGURAR O ITEM antes de somar à sacola.
 *
 * O que ele decide hoje: quantidade e observação. O cardápio público NÃO expõe
 * grupos de modificadores — `PublicMenuService` filtra fora os produtos que têm
 * complemento obrigatório, porque o aceite do operador (`DirectOrderService`)
 * não consegue materializá-los. Inventar aqui uma lista de complementos que o
 * pedido não carrega seria prometer ao cliente uma escolha que a cozinha nunca
 * receberia.
 *
 * A estrutura, porém, já é a de um configurador de verdade — corpo rolável,
 * rodapé fixo com total ao vivo, validação antes de somar. Quando os grupos
 * forem projetados no cardápio público, eles entram no corpo sem reescrever a
 * camada.
 *
 * Serve para ADICIONAR e para EDITAR: em edição vem preenchido e o botão diz
 * "Atualizar", porque "Adicionar" faria o cliente esperar um segundo item.
 */
export function ProductConfigurator({
  item,
  currency,
  locale,
  initial,
  editing,
  onClose,
  onConfirm,
}: {
  item: MenuItem;
  currency: string;
  locale: string;
  initial?: ConfiguratorDraft;
  editing: boolean;
  onClose: () => void;
  /**
   * Devolve se a linha ENTROU na sacola — a adição pode ser recusada (teto do
   * link) e a edição não soma nada. O voo até a pill só toca no `true` de uma
   * ADIÇÃO: voar num "Atualizar" prometeria um item a mais que não existe.
   */
  onConfirm: (draft: ConfiguratorDraft) => boolean;
}) {
  const [quantity, setQuantity] = useState(initial?.quantity ?? 1);
  const [note, setNote] = useState(initial?.note ?? '');
  const [selection, setSelection] = useState<Selection>(() =>
    fromChoices(initial?.modifiers ?? []),
  );
  /** Só mostra erro depois de tentar adicionar: gritar antes seria injusto. */
  const [attempted, setAttempted] = useState(false);
  /**
   * O que o leitor de tela ouve quando o CTA foi tocado com grupo pendente.
   * A região vive SEMPRE no DOM (`aria-live` só anuncia mudança em região que
   * já existia) e a frase diz QUAL grupo, porque a tela rolou até ele.
   */
  const [blockedAnnounce, setBlockedAnnounce] = useState('');
  const groupRefs = useRef(new Map<string, HTMLElement>());
  /** De onde o voo até a sacola parte: a foto do item, quando ela existe. */
  const heroRef = useRef<HTMLDivElement | null>(null);

  const states = groupStates(item, selection);
  const progress = requiredProgress(states);
  const ready = allSatisfied(states);
  const unitCents = configuredUnitCents(item, selection);
  const maxQuantity = Math.max(
    1,
    Math.min(20, Math.floor(MAX_PUBLIC_ORDER_CENTS / unitCents)),
  );
  const orderQuantity = Math.min(quantity, maxQuantity);
  const totalCents = checkedMultiplyCents(unitCents, orderQuantity, {
    minCents: 0,
    maxCents: MAX_PUBLIC_ORDER_CENTS,
  });

  return (
    <Sheet
      title={item.name}
      subtitle={item.description ?? undefined}
      onClose={onClose}
      wide
      footer={
        <div className="shop-conf__foot">
          <Stepper
            value={orderQuantity}
            name={item.name}
            onStep={(delta) =>
              // Funcional: dois toques rapidos precisam somar dois, nao um.
              setQuantity((current) =>
                Math.max(1, Math.min(maxQuantity, current + delta)),
              )
            }
          />
          <button
            type="button"
            className="shop-btn shop-btn--primary shop-conf__cta"
            onClick={(event) => {
              setAttempted(true);
              const invalid = firstInvalidGroup(states);
              if (invalid) {
                // Leva o FOCO ao primeiro grupo que falta, sem perder o que já
                // foi escolhido. Um toast dizendo "complete as opções" obriga o
                // cliente a caçar qual delas.
                setBlockedAnnounce(
                  t.item.groupBlockedAnnounce(
                    invalid.group.name,
                    invalid.min - invalid.chosen,
                  ),
                );
                const node = groupRefs.current.get(invalid.group.id);
                node?.scrollIntoView({
                  block: 'center',
                  behavior: preferredScrollBehavior(),
                });
                node?.focus();
                return;
              }
              /*
               * A ORIGEM DO VOO é medida ANTES do confirm: ele fecha a camada
               * e o hero desmonta no mesmo commit — depois já não haveria o
               * que medir. O clone parte da foto quando ela existe; sem foto,
               * do próprio CTA, como um ponto.
               */
              const from = (
                item.imageUrl ? (heroRef.current ?? event.currentTarget) : event.currentTarget
              ).getBoundingClientRect();
              const added = onConfirm({
                quantity: orderQuantity,
                note: note.trim(),
                modifiers: toChoices(selection),
              });
              if (added && !editing) {
                flyToCart({ from, imageUrl: item.imageUrl ?? null });
              }
            }}
            disabled={!item.available}
            // Explica POR QUE está bloqueado em vez de só mudar de cor.
            aria-describedby={!ready && attempted ? 'conf-blocked' : undefined}
          >
            <span>{editing ? t.item.update : t.item.addToOrder}</span>
            {/* O preço VIVO do CTA, no papel tipográfico de preço e com
                TICKER: quantidade e complementos rolam só os dígitos que
                mudaram (Onda 2 o deixou estático; a Onda 3 liga). */}
            <strong className="shop-price">
              <PriceTicker value={money(totalCents, { currency, locale })} />
            </strong>
          </button>
          <span id="conf-blocked" className="shop-sr" aria-live="assertive">
            {blockedAnnounce}
          </span>
        </div>
      }
    >
      {/* O wrapper com ref existe para o voo até a sacola medir a foto — o
          hero em si troca de forma (imagem ou campo de cor) e trocaria a ref
          junto. */}
      <div ref={heroRef}>
        <ConfiguratorHero item={item} />
      </div>

      <p className="shop-conf__price">
        {money(item.priceCents, { currency, locale })}
        <em>{t.item.unitPrice}</em>
      </p>

      {!item.available ? (
        <p className="shop-conf__blocked" role="alert">
          {t.menu.soldOutLong}
        </p>
      ) : null}

      {/* Progresso dos obrigatórios: o cliente sabe quanto falta ANTES de
          tentar adicionar, em vez de descobrir no botão. */}
      {progress.total > 0 ? (
        <p className="shop-conf__progress" role="status">
          {t.item.requiredProgress(progress.done, progress.total)}
        </p>
      ) : null}

      {states.map((state) => {
        const single = state.max === 1;
        const invalid = attempted && !state.satisfied;
        /**
         * O CHIP DE REGRA conta o estado do grupo, não só a regra:
         *   neutro   pendente (obrigatório ainda sem escolha);
         *   success  satisfeito, com check — obrigatório completo, ou opcional
         *            com alguma escolha feita;
         *   danger   SÓ depois de uma tentativa de envio. Pintar de vermelho
         *            antes de a pessoa tentar seria gritar por nada.
         */
        const done = state.min > 0 ? state.satisfied : state.chosen > 0;
        const ruleClass = [
          'shop-mod__rule',
          invalid
            ? 'is-missing'
            : done
              ? 'is-done'
              : state.min > 0
                ? 'is-required'
                : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <fieldset
            key={state.group.id}
            className={invalid ? 'shop-mod is-invalid' : 'shop-mod'}
            tabIndex={-1}
            ref={(node) => {
              if (node) groupRefs.current.set(state.group.id, node);
              else groupRefs.current.delete(state.group.id);
            }}
          >
            <legend className="shop-mod__head">
              <span className="shop-mod__name">{state.group.name}</span>
              <span className={ruleClass}>
                {done && !invalid ? <CheckGlyph /> : null}
                {state.group.rule}
              </span>
            </legend>

            {state.group.description ? (
              <p className="shop-mod__desc">{state.group.description}</p>
            ) : null}

            {invalid ? (
              <p className="shop-field__error" role="alert">
                {t.item.groupMissing(state.min - state.chosen)}
              </p>
            ) : null}

            <div className="shop-mod__options">
              {single && state.min === 0 ? (
                <label
                  className={
                    state.chosen === 0
                      ? 'shop-mod__option is-on'
                      : 'shop-mod__option'
                  }
                >
                  <input
                    type="radio"
                    name={state.group.id}
                    checked={state.chosen === 0}
                    onChange={() =>
                      setSelection((current) => {
                        const next = { ...current };
                        for (const option of state.group.options) {
                          delete next[option.id];
                        }
                        return next;
                      })
                    }
                  />
                  <span className="shop-mod__mark" aria-hidden="true" />
                  <span className="shop-mod__label">{t.item.noAdditional}</span>
                </label>
              ) : null}
              {state.group.options.map((option) => {
                const chosen = (selection[option.id] ?? 0) > 0;
                // Bloqueia o que ainda NÃO está marcado quando o grupo encheu:
                // desmarcar continua possível, senão o cliente fica preso.
                const blocked =
                  !option.available || (state.full && !chosen && !single);
                return (
                  <label
                    key={option.id}
                    className={[
                      'shop-mod__option',
                      chosen ? 'is-on' : '',
                      option.available ? '' : 'is-out',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <input
                      type={single ? 'radio' : 'checkbox'}
                      name={state.group.id}
                      checked={chosen}
                      disabled={blocked}
                      onChange={() =>
                        setSelection((current) =>
                          toggleOption(
                            current,
                            state.group,
                            option.id,
                            single ? 'single' : 'multi',
                          ),
                        )
                      }
                    />
                    <span className="shop-mod__mark" aria-hidden="true" />
                    <span className="shop-mod__label">{option.name}</span>
                    <span className="shop-mod__price">
                      {!option.available
                        ? t.item.optionOut
                        : option.priceCents > 0
                          ? `+ ${money(option.priceCents, { currency, locale })}`
                          : ''}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}

      <label className="shop-field">
        <span className="shop-field__label">{t.item.noteLabel}</span>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value.slice(0, 280))}
          placeholder={t.item.notePlaceholder}
          rows={3}
        />
        <span className="shop-field__hint">{t.item.noteHint}</span>
      </label>
    </Sheet>
  );
}

/** O check do grupo satisfeito. Acompanha a cor do chip (`currentColor`). */
function CheckGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5.4 12.6l4.2 4.2 9-9.6" />
    </svg>
  );
}

/** A imagem grande do item — ou o mesmo campo de cor identitário do card. */
function ConfiguratorHero({ item }: { item: MenuItem }) {
  const [failed, setFailed] = useState(false);

  if (!item.imageUrl || failed) {
    return (
      <div
        className="shop-conf__hero is-fallback"
        style={{ ['--h' as string]: String(hueOf(item.name)) }}
        aria-hidden="true"
      >
        <span>{initialsOf(item.name)}</span>
      </div>
    );
  }

  return (
    <div className="shop-conf__hero">
      <img
        src={item.imageUrl}
        alt=""
        loading="eager"
        decoding="async"
        width={900}
        height={600}
        sizes="(max-width: 48rem) 100vw, 45rem"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </div>
  );
}
