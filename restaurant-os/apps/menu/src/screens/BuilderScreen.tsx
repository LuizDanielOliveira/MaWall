import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useMediaQuery } from '../state/viewport';
import { checkedMultiplyCents, MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import type { MenuItem, ModifierOption } from '../api';
import { ShopError } from '../api';
import { halfInviteApi } from '../api-half-invite';
import { OptionArt } from '../components/BuilderHalves';
import { HalfInviteSheet, useHalfHost } from '../components/HalfInvite';
import { Icon } from '../components/Icon';
import { IngredientSentence } from '../components/IngredientSentence';
import { PizzaStage } from '../components/PizzaStage';
import { PriceTicker } from '../components/PriceTicker';
import { Sheet } from '../components/Sheet';
import { money } from '../format';
import { availableDraftSelection, catalogItem } from '../state/catalog-draft';
import { useCatalogFooter } from '../state/catalog-footer';
import { flyToCart } from '../state/fly-to-cart';
import { allSatisfied, groupStates, toChoices, toggleOption, type Selection } from '../state/modifiers';
import { preferredScrollBehavior, prefersReducedMotion } from '../state/motion';
import {
  brotoSiblingOf, crustLabel, halvesParam, inviteParam, crustOf, draftFromSelection, draftSelection, firstEmpty, flavorPizzaCents, freeCrustOption, isFull,
  matchesFlavor, parsePizzaParam, pickFlavor, pizzaAccount, pizzaShape, presetCrust, priceBands, priciestHalf, removeHalf,
  setHalfCount, shortIngredients, singleFlavorShape, sortedCrusts, spans, transferDraft, type BandKey, type PizzaDraft, type PizzaShape,
} from '../state/pizza-builder';
import { shortCategoryName } from '../state/menu-view';
import { useShopShell } from '../state/shop-shell';
import { INVITE_ROUTE_CODE, INVITE_ROUTE_PREFIX, pathFor } from '../state/steps';
import { t } from '../strings';
import { tp } from '../strings-catalog';
import { tz } from '../strings-pizza';
import { ProductModifierGroups, ProductScreen, type ProductScreenProps } from './ProductScreen';

/*
 * O MONTADOR DE PIZZA DA LOJA PUBLICA 2.0 (prototipo v6 aprovado em 17/11/2026).
 *
 * Primeiro a pergunta ("1 sabor | Meio a meio | Prefiro a broto"); depois o
 * palco fixo (disco + tamanho + quantos sabores + metades) e as abas Sabores /
 * Borda. O item que sai daqui e o mesmo do montador anterior: mesmo produto,
 * mesmos ids de opcao (state/pizza-builder.ts prova isso).
 *
 * `/montar/<produto>~<sabor>` ("Dividir com outro sabor", da ficha) abre ja em
 * meio a meio com o sabor na 1a metade.
 */

export type BuilderScreenProps = ProductScreenProps & {
  /** A broto da mesma categoria ("Prefiro a broto"). Ausente: procurada aqui; `null`: nao ha. */
  broto?: MenuItem | null;
};

export function BuilderScreen(props: BuilderScreenProps) {
  const shell = useShopShell();
  const raw = props.itemId ?? shell.route.param;
  // O link curto do convite (/m/CODIGO) so traz o codigo: a pizza vem do servidor.
  if (raw && INVITE_ROUTE_CODE.test(raw)) return <InviteGate {...props} code={raw.slice(INVITE_ROUTE_PREFIX.length)} />;
  return <BuilderRoute {...props} />;
}

/**
 * A PORTA DO CONVIDADO: le o convite (pizza + 1a metade) e abre o montador ja no
 * modo "escolha a sua metade". Convite vencido ou de outra loja: a frase e a
 * saida para o cardapio, nunca uma tela em branco.
 */
function InviteGate({ code, ...props }: BuilderScreenProps & { code: string }) {
  const shell = useShopShell();
  const slug = shell.store?.slug;
  const [state, setState] = useState<{ param: string } | 'loading' | 'gone'>('loading');
  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    setState('loading');
    halfInviteApi.read(slug, code, controller.signal).then(
      (invite) => setState({ param: inviteParam(invite.productId, invite.firstOptionId, invite.code) }),
      () => { if (!controller.signal.aborted) setState('gone'); },
    );
    return () => controller.abort();
  }, [slug, code]);
  const known = typeof state === 'object' ? parsePizzaParam(state.param) : null;
  const item = known ? catalogItem(shell.categories, known.itemId) : null;
  const usable = item && pizzaShape(item)?.flavors.options.some((option) => option.id === known?.optionId && option.available);
  if (typeof state === 'object' && usable) return <BuilderRoute {...props} itemId={state.param} />;
  const gone = state === 'gone' || (typeof state === 'object' && shell.categories !== null);
  return <main id="conteudo-principal" className="shop-builder shop-pz">
    <section className="shop-pz-gate" role="status" aria-busy={!gone}>
      <h1 data-step-title tabIndex={-1}>{gone ? tz.invite.gone : tz.invite.opening}</h1>
      {gone ? <><p>{tz.invite.goneHint}</p><button type="button" className="shop-btn shop-btn--primary" onClick={() => shell.goTo({ step: 'menu' })}>{tz.invite.guestMenu}</button></> : null}
    </section>
  </main>;
}

function BuilderRoute(props: BuilderScreenProps) {
  const shell = useShopShell();
  const { itemId, optionId, secondId, invite } = parsePizzaParam(props.itemId ?? shell.route.param);
  const item = catalogItem(shell.categories, itemId);
  const shape = item ? pizzaShape(item) : null;
  if (!shell.store || !item || !shape) return <ProductScreen {...props} itemId={itemId} />;
  // Convidado do "meio a meio a dois" escolhe a metade da GRANDE: sem broto, sem troca de pizza.
  const broto = props.editingIndex !== undefined || invite ? null : props.broto !== undefined ? props.broto : brotoSiblingOf(shell.categories, item);
  return <PizzaBuilder key={`${item.id}:${optionId ?? ''}:${secondId ?? ''}:${invite ?? ''}:${props.editingIndex ?? 'new'}`} {...props} big={shape} small={broto ? singleFlavorShape(broto) : null} seed={optionId} seedSecond={secondId} invite={invite} />;
}

/** "Clássicas" / "Da casa" / "Especiais" — por funcao, nunca por colchete (o dicionario e encurtado no build). */
function bandTitle(key: BandKey): string {
  return key === 'classic' ? tz.list.classic : key === 'house' ? tz.list.house : tz.list.special;
}

/**
 * A FOTO VOA DA LISTA ATE A METADE. So transform e opacity, duracao e curva
 * lidas dos tokens; com movimento reduzido nem nasce. Adorno: qualquer falha
 * e silenciosa — a metade ja foi escolhida.
 */
function flyToHalf(from: DOMRect | null, imageUrl: string | null | undefined, slot: number): boolean {
  try {
    if (!from || from.width <= 0 || !imageUrl || prefersReducedMotion() || typeof Element.prototype.animate !== 'function') return false;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      try {
        const target = document.querySelector(`[data-pz-stage] [data-pz-slot="${slot}"]`);
        if (!target) return;
        const to = target.getBoundingClientRect();
        const styles = getComputedStyle(document.documentElement);
        const duration = Number.parseFloat(styles.getPropertyValue('--store-dur-hero'));
        const easing = styles.getPropertyValue('--store-ease-enter').trim();
        if (!Number.isFinite(duration) || duration <= 0 || !easing) return;
        const node = document.createElement('div');
        node.setAttribute('aria-hidden', 'true');
        node.className = 'shop-fly shop-pz-fly';
        node.style.backgroundImage = `url("${imageUrl.replace(/["\\]/g, '\\$&')}")`;
        node.style.width = node.style.height = `${from.width}px`;
        node.style.left = `${from.left}px`;
        node.style.top = `${from.top}px`;
        document.body.appendChild(node);
        const dx = to.left + to.width / 2 - (from.left + from.width / 2);
        const dy = to.top + to.height / 2 - (from.top + from.height / 2);
        const scale = Math.max(0.4, Math.min(to.width, to.height) / from.width);
        const flight = node.animate([
          { transform: 'translate(0, 0) scale(1)', opacity: 1 },
          { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) scale(${(1 + scale) / 2}) rotate(-12deg)`, opacity: 1, offset: 0.5 },
          { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(-24deg)`, opacity: 0.2 },
        ], { duration, easing });
        flight.onfinish = flight.oncancel = () => node.remove();
      } catch { /* adorno */ }
    }));
    return true;
  } catch { return false; }
}

type BuilderProps = BuilderScreenProps & {
  big: PizzaShape; small: PizzaShape | null; seed?: string;
  /** A 2a metade ja escolhida (link devolvido pelo convidado). */
  seedSecond?: string;
  /** O codigo do convite: quem abre este link so escolhe a 2a metade e envia. */
  invite?: string;
};

function PizzaBuilder({ big, small, seed, seedSecond, invite, initial, editingIndex, onClose }: BuilderProps) {
  const shell = useShopShell();
  const id = useId();
  const { footerRef, footerInFlow } = useCatalogFooter();
  const seeded = seed && big.halves === 2 && big.flavors.options.some((option) => option.id === seed && option.available) ? seed : null;
  const editing = Boolean(initial?.modifiers?.length);
  const [target, setTarget] = useState<'big' | 'small'>('big');
  const [draft, setDraft] = useState<PizzaDraft>(() => {
    if (editing) return draftFromSelection(big, availableDraftSelection(big.item, initial!.modifiers));
    // Com grupo de tamanho, a pizza ja abre no maior disponivel — como a "Grande" do prototipo.
    const size = big.size ? [...big.size.options].reverse().find((option) => option.available) : undefined;
    const extras = presetCrust(big, size ? { [size.id]: 1 } : {});
    const second = seeded && seedSecond && seedSecond !== seeded && big.flavors.options.some((option) => option.id === seedSecond && option.available) ? seedSecond : null;
    if (seeded && second) return { halves: [seeded, second], slot: null, extras };
    if (seeded) return { halves: [seeded, null], slot: 1, extras };
    return { halves: big.halves === 2 ? [null, null] : [null], slot: 0, extras };
  });
  const [asking, setAsking] = useState(() => !editing && !seeded && big.halves === 2);
  const [chosenTab, setTab] = useState<'flavors' | 'extras'>('flavors');
  const [query, setQuery] = useState('');
  // MONTADOR ENXUTO (proposta de 19/11/2026): tamanho e modo ja foram respondidos na pergunta; aqui viram uma linha com "Trocar".
  const [setup, setSetup] = useState(false);
  const [showOff, setShowOff] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);
  // Tela de 320 px: o disco menor devolve largura a coluna das metades, e o nome do sabor nao parte no meio ("Calabr/esa").
  const narrow = useMediaQuery('(max-width: 21.25rem)');
  const [flying, setFlying] = useState(false);
  /*
   * "MEIO A MEIO A DOIS" (prototipo v7). `guest`: esta tela foi aberta pelo link
   * do convite — a 1a metade vem travada e o botao envia a 2a de volta. Fora
   * disso, o anfitriao pode chamar alguem (`host`) enquanto a 2a metade esta vazia.
   */
  const guest = Boolean(invite && seeded);
  const [guestState, setGuestState] = useState<'open' | 'sending' | 'sent' | 'expired' | 'failed'>('open');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [arrived, setArrived] = useState<string | null>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => () => { for (const timer of timers.current) window.clearTimeout(timer); }, []);
  useEffect(() => {
    // O palco encolhe quando a lista sobe: o disco fica, a lista ganha a tela.
    // Com folga: encolher tira altura do palco, e sem ela a pagina curta piscaria entre os dois.
    const onScroll = () => setCompact((current) => (current ? window.scrollY > 24 : window.scrollY > 96));
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [asking]);

  const shape = target === 'small' && small ? small : big;
  const two = draft.halves.length === 2;
  const full = isFull(draft);
  const any = draft.halves.some(Boolean);
  const selection = draftSelection(shape, draft);
  const states = groupStates(shape.item, selection);
  const ready = allSatisfied(states);
  const extrasStates = states.filter((state) => state.group !== shape.flavors && state.group !== shape.size);
  const restStates = extrasStates.filter((state) => state.group !== shape.crust);
  const extrasReady = extrasStates.every((state) => state.satisfied);
  // A broto pode nao ter borda: sem a 2a aba, a lista e a unica tela.
  const tab = extrasStates.length && !guest ? chosenTab : 'flavors';
  const account = pizzaAccount(shape, draft);
  const quantity = editingIndex === undefined ? 1 : (initial?.quantity ?? 1);
  const totalCents = checkedMultiplyCents(account.totalCents, quantity, { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS });
  const format = (value: number) => money(value, { currency: shell.store!.currency, locale: shell.store!.locale });
  const close = onClose ?? shell.back;
  const locked = shell.paymentOpen || guestState === 'sending' || guestState === 'sent';
  const optionOf = (optionId: string | null) => shape.flavors.options.find((option) => option.id === optionId) ?? null;
  const chosen = draft.halves.map(optionOf);
  const sizeOption = shape.size?.options.find((option) => (draft.extras[option.id] ?? 0) > 0) ?? null;
  const canInvite = !guest && !editing && target === 'big' && two && Boolean(draft.halves[0]) && !draft.halves[1];
  const onAnswer = useCallback((secondOptionId: string) => {
    const option = big.flavors.options.find((candidate) => candidate.id === secondOptionId && candidate.available);
    setInviteOpen(false);
    if (!option) return;
    setDraft((current) => (current.halves.length === 2 && current.halves[0] && !current.halves[1] && current.halves[0] !== option.id ? { ...current, halves: [current.halves[0], option.id], slot: null } : current));
    setArrived(option.name);
  }, [big]);
  const host = useHalfHost({ slug: shell.store!.slug, productId: big.item.id, firstOptionId: canInvite ? draft.halves[0] : null, listening: canInvite, onAnswer });
  const inviteLink = host.invite ? `${window.location.origin}${pathFor(shell.store!.slug, { step: 'builder', param: `${INVITE_ROUTE_PREFIX}${host.invite.code}` })}` : null;
  const openInvite = () => { setInviteOpen(true); if (host.status === 'idle' || host.status === 'failed') host.start(); };
  const sendHalf = () => {
    const [first, second] = draft.halves;
    if (!invite || !first || !second || guestState === 'sending') return;
    setGuestState('sending');
    halfInviteApi.answer(shell.store!.slug, invite, second).then(
      () => setGuestState('sent'),
      (caught) => setGuestState(caught instanceof ShopError && caught.status === 404 ? 'expired' : 'failed'),
    );
  };
  const sizeName = target === 'small' ? tz.account.small : sizeOption ? sizeOption.name.toLowerCase() : small ? tz.account.large : '';
  const later = (callback: () => void, ms: number) => { timers.current.push(window.setTimeout(callback, prefersReducedMotion() ? 0 : ms)); };

  const goTab = (next: 'flavors' | 'extras') => {
    setTab(next);
    window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
  };
  const pick = (option: ModifierOption, from: DOMRect | null) => {
    // A 1a metade do convite e de quem chamou: o convidado nao a tira nem troca.
    if (guest && option.id === draft.halves[0]) return;
    setArrived(null);
    const step = pickFlavor(draft, option.id);
    setDraft(step.draft);
    if (step.slot !== null && flyToHalf(from, option.imageUrl, step.slot)) {
      setFlying(true);
      later(() => setFlying(false), 900);
    }
    // Completou as metades: a borda e o proximo passo, sem precisar procurar.
    if (!guest && !full && isFull(step.draft) && extrasStates.length && tab === 'flavors') later(() => goTab('extras'), 650);
  };
  const setSlot = (index: number) => {
    setDraft((current) => ({ ...current, slot: index }));
    if (tab !== 'flavors') goTab('flavors');
  };
  const unpick = (index: number) => {
    setArrived(null);
    setDraft((current) => removeHalf(current, index));
    if (tab !== 'flavors') goTab('flavors');
  };
  const setMode = (count: 1 | 2) => {
    setDraft((current) => setHalfCount(current, count));
    setAsking(false);
  };
  const switchTo = (next: 'big' | 'small') => {
    const to = next === 'small' ? small : big;
    if (to && next !== target) {
      setDraft(transferDraft(shape, draft, to));
      setTarget(next);
    }
    setAsking(false);
  };
  const setExtras = (next: Selection) => {
    const flavorIds = new Set(shape.flavors.options.map((option) => option.id));
    setDraft((current) => ({ ...current, extras: Object.fromEntries(Object.entries(next).filter(([optionId]) => !flavorIds.has(optionId))) }));
  };
  const add = () => {
    if (!ready) { goTab('extras'); return; }
    const from = document.querySelector('[data-pz-stage]')?.getBoundingClientRect() ?? null;
    if (!shell.addConfigured(shape.item, { quantity, note: initial?.note ?? '', modifiers: toChoices(selection) }, editingIndex)) return;
    if (editingIndex === undefined) flyToCart({ from, imageUrl: chosen.find(Boolean)?.imageUrl ?? shape.item.imageUrl });
    close();
  };

  /*
   * O TOPO DO PROTOTIPO v6: "Sua pizza" e, ao lado, Salgada | Doce quando a loja tem
   * os dois montadores (o toque abre o outro produto). O nome do produto continua
   * no titulo para o leitor de tela.
   */
  const kinds = (shell.categories ?? []).flatMap((category) => category.items.filter((entry) => entry.builderKind === 'HALF_AND_HALF').map((entry) => ({ entry, label: shortCategoryName(category.name).replace(/s$/i, '') })));
  const kindSwitch = kinds.length >= 2 && kinds.length <= 3 && kinds.some(({ entry }) => entry.id === big.item.id)
    ? <div className="shop-pz-kind" role="group" aria-label={tz.stage.kindLabel}>{kinds.map(({ entry, label }) => <button key={entry.id} type="button" aria-pressed={entry.id === big.item.id} disabled={locked} onClick={() => { if (entry.id !== big.item.id) shell.openProduct(entry); }}>{label}</button>)}</div>
    : null;
  const kindName = kinds.find(({ entry }) => entry.id === big.item.id)?.label.toLowerCase();
  const header = (subtitle: string, ask = false) => <header className="shop-catalog__header shop-pz-head"><button type="button" className="shop-catalog__back" aria-label={tp.product.back} onClick={close}><Icon name="chevron-left" /></button><div><h1 data-step-title tabIndex={-1}>{guest ? tz.invite.guestTitle : ask && kindName ? tz.choose.kind(kindName) : tz.stage.title}<span className="shop-sr">: {shape.item.name}</span></h1><p>{guest ? tz.invite.guestSub(optionOf(draft.halves[0])?.name ?? '') : subtitle}</p></div>{guest || ask ? null : kindSwitch}</header>;
  /** "4 fatias" / "8 fatias" da descricao do produto ("Pizza com 1 sabor e 4 fatias"). */
  const slicesOf = (of: PizzaShape | null) => { const found = /(\d+)\s*fatias/i.exec(of?.item.description ?? ''); return found ? <small>{tz.stage.slices(Number(found[1]))}</small> : null; };
  const slicesText = (of: PizzaShape | null) => { const found = /(\d+)\s*fatias/i.exec(of?.item.description ?? ''); return found ? tz.stage.slices(Number(found[1])) : null; };
  const availableOf = (of: PizzaShape) => of.flavors.options.filter((option) => option.available);
  const fromCents = (of: PizzaShape) => {
    const prices = availableOf(of).map((option) => flavorPizzaCents(of, option, of === shape ? draft.extras : {}));
    return prices.length ? Math.min(...prices) : 0;
  };

  if (asking) {
    const pics = availableOf(big);
    const pic = (index: number) => { const option = pics[Math.min(index, pics.length - 1)]; return option ? { name: option.name, imageUrl: option.imageUrl ?? null } : null; };
    return <main id="conteudo-principal" className="shop-builder shop-pz">
      {header(tz.choose.count(pics.length), true)}
      <section className="shop-pz-choose" aria-labelledby={`${id}-ask`}>
        <h2 id={`${id}-ask`}>{tz.choose.title}</h2><p>{tz.choose.hint}</p>
        <button type="button" className="shop-pz-choice" onClick={() => setMode(1)}>
          <PizzaStage halves={[pic(12)]} activeSlot={null} crust="none" size={96} />
          <span className="shop-pz-choice__tx"><b>{tz.choose.one}</b><span>{tz.choose.oneHint}</span><em>{tz.choose.from(format(fromCents(big)))}</em></span><Icon name="chevron-right" />
        </button>
        <button type="button" className="shop-pz-choice" onClick={() => setMode(2)}>
          <PizzaStage halves={[pic(7), pic(12)]} activeSlot={null} crust="none" size={96} />
          <span className="shop-pz-choice__tx"><b>{tz.choose.half}</b><span>{tz.choose.halfHint}</span><em>{tz.choose.halfTag}</em></span><Icon name="chevron-right" />
        </button>
        {small ? <button type="button" className="shop-pz-choice shop-pz-choice--small" onClick={() => switchTo('small')}>
          <span className="shop-pz-choice__tx"><b>{tz.choose.broto}</b><span>{tz.choose.brotoHint(format(fromCents(small)))}</span></span><Icon name="chevron-right" />
        </button> : null}
      </section>
    </main>;
  }

  const priciest = priciestHalf(shape, draft);
  const rule = arrived && full ? tz.invite.arrived(arrived) : two && full && priciest
    ? (priciest.tie ? tz.rule.tie : <>{tz.rule.paysBefore}<b>{priciest.option.name}</b>{tz.rule.paysAfter}</>)
    : two ? tz.rule.half : target === 'small' ? tz.rule.small : tz.rule.one;
  const extrasTitle = shape.crust ? tz.tabs.crust : restStates[0]?.group.name ?? '';
  const pendingExtra = extrasStates.find((state) => !state.satisfied);
  const ctaLabel = !any ? (two ? tz.cta.firstHalf : tz.cta.flavor) : !full ? tz.cta.secondHalf : pendingExtra ? tz.cta.pending(pendingExtra.group === shape.crust ? tz.tabs.crust : pendingExtra.group.name) : editingIndex === undefined ? tz.cta.add : tz.cta.update;
  const ctaOff = !full || locked || (ready && (!shape.item.available || !shell.canOrder));
  const infoOption = optionOf(info);
  const infoSlot = two ? (draft.slot ?? firstEmpty(draft.halves) ?? 1) : 0;

  return <main id="conteudo-principal" className="shop-builder shop-pz" data-footer-flow={footerInFlow ? 'true' : undefined}>
    {header(tz.stage.subtitle)}
    <div className={`shop-pz-top${compact ? ' is-compact' : ''}`}>
      {guest || setup || !(shape.size || small || shape.halves === 2) ? null : <button type="button" className="shop-pz-setup" disabled={locked} onClick={() => setSetup(true)}>
        <span>{[shape.size ? sizeOption?.name : small ? (target === 'small' ? tz.stage.small : tz.stage.large) : null, shape.size ? null : slicesText(target === 'small' ? small : big), two ? tz.stage.half : tz.stage.one].filter(Boolean).join(' · ')}</span><em>{tz.stage.change}</em>
      </button>}
      <div className="shop-pz-stage" style={flying ? { '--pz-drop-delay': 'var(--store-dur-hero)' } as CSSProperties : undefined}>
        <div className="shop-pz-stage__disc">
          <PizzaStage halves={chosen.map((option) => option ? { name: option.name, imageUrl: option.imageUrl ?? null } : null)} activeSlot={full ? null : draft.slot} crust={crustOf(account.crust?.name)} size={compact ? 80 : narrow ? 96 : 132} compact={compact} onSlot={setSlot} />
        </div>
        <div className="shop-pz-stage__ctl">
          {guest || !setup ? null : shape.size ? <div className="shop-pz-seg" role="group" aria-label={tz.stage.sizeLabel}>{shape.size.options.map((option) => <button key={option.id} type="button" aria-pressed={option === sizeOption} disabled={!option.available || locked} onClick={() => { if (option !== sizeOption) setExtras({ ...Object.fromEntries(Object.entries(draft.extras).filter(([key]) => !shape.size!.options.some((candidate) => candidate.id === key))), [option.id]: 1 }); }}>{option.name}</button>)}</div>
            : small ? <div className="shop-pz-seg" role="group" aria-label={tz.stage.sizeLabel}>
              <button type="button" aria-pressed={target === 'small'} disabled={locked} onClick={() => switchTo('small')}>{tz.stage.small}{slicesOf(small)}</button>
              <button type="button" aria-pressed={target === 'big'} disabled={locked} onClick={() => switchTo('big')}>{tz.stage.large}{slicesOf(big)}</button>
            </div> : null}
          {guest || !setup ? null : shape.halves === 2 ? <div className="shop-pz-seg" role="group" aria-label={tz.stage.modeLabel}>
            <button type="button" aria-pressed={!two} disabled={locked} onClick={() => setMode(1)}>{tz.stage.one}</button>
            <button type="button" aria-pressed={two} disabled={locked} onClick={() => setMode(2)}>{tz.stage.half}</button>
          </div> : target === 'small' ? <p className="shop-pz-only1">{tz.stage.onlyOne}</p> : null}
          <div className="shop-pz-slots">{chosen.map((option, index) => {
            const active = !option && draft.slot === index;
            return <div key={index} className={`shop-pz-slot${option ? ' is-filled' : ''}${active ? ' is-active' : ''}`}>
              <button type="button" className="shop-pz-slot__main" disabled={locked || (guest && index === 0)} onClick={() => setSlot(index)}>
                <span className="shop-pz-slot__k" aria-hidden="true">{two ? (index ? tz.stage.second : tz.stage.first) : <Icon name="check" />}</span>
                <span className="shop-pz-slot__v">{option ? option.name : two && !active ? tz.stage.tapToPick : tz.stage.pickBelow}</span>
              </button>
              {option && !(guest && index === 0) ? <button type="button" className="shop-pz-slot__x" aria-label={tz.stage.remove(option.name)} disabled={locked} onClick={() => unpick(index)}><Icon name="close" /></button> : null}
            </div>;
          })}
          {canInvite ? <button type="button" className={`shop-pz-call${host.status === 'ready' ? ' is-waiting' : ''}`} disabled={locked} onClick={openInvite}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" /><path d="M18 8v6M15 11h6" /></svg>
            <span>{host.status === 'ready' ? tz.invite.waiting : setup ? tz.invite.call : tz.invite.callShort}</span>{host.status === 'ready' ? <i aria-hidden="true" /> : null}
          </button> : null}</div>
        </div>
        <p className="shop-pz-stage__rule" aria-live="polite">{rule}</p>
      </div>
      {extrasStates.length && !guest ? <div className="shop-pz-tabs" role="tablist" aria-label={tz.tabs.label} data-tab={tab}>
        <button type="button" role="tab" id={`${id}-tf`} aria-controls={`${id}-panel`} aria-selected={tab === 'flavors'} className={full ? 'is-ok' : undefined} onClick={() => goTab('flavors')}>
          <span className="shop-pz-tabs__k" aria-hidden="true">{full ? <Icon name="check" /> : 1}</span>
          <span className="shop-pz-tabs__t">{tz.tabs.flavors}<small>{full ? chosen.map((option) => option?.name).join(' + ') : two ? tz.tabs.twoHalves : tz.tabs.oneFlavor}</small></span>
        </button>
        <button type="button" role="tab" id={`${id}-te`} aria-controls={`${id}-panel`} aria-selected={tab === 'extras'} className={extrasReady ? 'is-ok' : undefined} onClick={() => goTab('extras')}>
          <span className="shop-pz-tabs__k" aria-hidden="true">{extrasReady ? <Icon name="check" /> : 2}</span>
          <span className="shop-pz-tabs__t">{extrasTitle}<small>{account.crust ? crustLabel(account.crust.name, tz.crust.none) : extrasReady ? tz.tabs.optional : tz.tabs.choose}</small></span>
        </button>
      </div> : null}
    </div>

    <div key={tab} id={`${id}-panel`} className={`shop-pz-panel is-${tab}`} role={extrasStates.length ? 'tabpanel' : undefined} aria-labelledby={extrasStates.length ? `${id}-${tab === 'flavors' ? 'tf' : 'te'}` : undefined}>
      {tab === 'flavors' ? <FlavorList shape={shape} draft={draft} query={query} onQuery={setQuery} showOff={showOff} onShowOff={() => setShowOff((value) => !value)} format={format} locked={locked} onPick={pick} onInfo={setInfo} />
        : <>
          {shape.crust ? <CrustCards shape={shape} draft={draft} format={format} locked={locked} onChange={(next) => setDraft((current) => ({ ...current, extras: next }))} /> : null}
          {restStates.length ? <ProductModifierGroups states={restStates} selection={selection} onChange={setExtras} disabled={locked} format={format} /> : null}
          {any ? <section className="shop-pz-sum" aria-labelledby={`${id}-sum`}>
            <h3 id={`${id}-sum`}>{tz.account.title}</h3>
            {priciest ? <div><span>{tz.account.pizza(sizeName)} · {priciest.other ? tz.account.worth(priciest.option.name) : priciest.option.name}</span><b>{format(account.pizzaCents)}</b></div> : null}
            {priciest?.other ? <div className="is-free"><span>{tz.account.otherHalf(priciest.other.name)}</span><b>{tz.account.noCost}</b></div> : null}
            {account.crust ? <div><span>{crustLabel(account.crust.name, tz.crust.none)}</span><b>{account.crustCents ? tz.crust.plus(format(account.crustCents)) : tz.account.free}</b></div> : null}
            {account.restCents ? <div><span>{tz.account.extras}</span><b>{tz.crust.plus(format(account.restCents))}</b></div> : null}
            <div className="is-total"><span>{tz.account.total}</span><b>{format(account.totalCents)}</b></div>
          </section> : null}
        </>}
      {editingIndex !== undefined ? <p className="shop-product__rule">{tp.builder.preservedNote}</p> : null}
    </div>

    {guest ? <footer ref={footerRef} className="shop-builder__footer shop-pz-foot">
      {guestState === 'sent' || guestState === 'expired' ? <div className={`shop-pz-sent${guestState === 'expired' ? ' is-expired' : ''}`} role="status">
        <strong>{guestState === 'sent' ? tz.invite.guestDone : tz.invite.guestExpired}</strong>
        <p>{guestState === 'sent' ? tz.invite.guestDoneHint : tz.invite.guestExpiredHint}</p>
        {guestState === 'expired' && draft.halves[0] && draft.halves[1]
          ? <a className="shop-btn shop-btn--primary shop-conf__cta shop-pz-cta" href={`https://wa.me/?text=${encodeURIComponent(tz.invite.guestBackMessage(chosen[0]?.name ?? '', chosen[1]?.name ?? '', `${window.location.origin}${pathFor(shell.store!.slug, { step: 'builder', param: halvesParam(big.item.id, draft.halves[0], draft.halves[1]) })}`))}`} target="_blank" rel="noreferrer"><span>{tz.invite.guestBack}</span></a>
          : null}
        <button type="button" className="shop-pz-ghost" onClick={() => shell.goTo({ step: 'menu' })}>{tz.invite.guestMenu}</button>
      </div> : <>
        <button type="button" className={`shop-btn shop-btn--primary shop-conf__cta shop-pz-cta${full ? ' is-ready' : ''}`} disabled={!full || locked} onClick={sendHalf}>
          <span>{!full ? tz.cta.secondHalf : guestState === 'sending' ? tz.invite.guestSending : tz.invite.guestSend}</span>
        </button>
        <p className="shop-pz-hint" role="status">{guestState === 'failed' ? tz.invite.guestFailed : ''}</p>
      </>}
    </footer> : <footer ref={footerRef} className="shop-builder__footer shop-pz-foot">
      <button type="button" className={`shop-btn shop-btn--primary shop-conf__cta shop-pz-cta${ready && full ? ' is-ready' : ''}`} disabled={ctaOff} onClick={add}>
        <span>{ctaLabel}</span>{any ? <strong className="shop-price"><PriceTicker value={format(totalCents)} /></strong> : null}
      </button>
      {any && !full && two
        ? <button type="button" className="shop-pz-ghost" disabled={locked} onClick={() => setMode(1)}>{tz.cta.onlyOne(chosen.find(Boolean)!.name)}</button>
        : <p className="shop-pz-hint" aria-live="polite">{full && ready ? (tab === 'flavors' && extrasStates.length ? tz.cta.checkCrust : tz.cta.ready) : ''}</p>}
    </footer>}

    {inviteOpen && canInvite ? <HalfInviteSheet host={host} link={inviteLink} firstName={chosen[0]?.name ?? ''} storeName={shell.store!.name} onClose={() => setInviteOpen(false)} /> : null}
    {infoOption ? <Sheet title={infoOption.name} subtitle={tz.sheet.price(format(flavorPizzaCents(shape, infoOption, draft.extras)), sizeName || tz.account.large)} onClose={() => setInfo(null)}
      footer={draft.halves.includes(infoOption.id) ? undefined : <button type="button" className="shop-btn shop-btn--primary shop-conf__cta shop-pz-cta" disabled={!infoOption.available || locked} onClick={() => { setInfo(null); pick(infoOption, null); }}>
        <span>{!infoOption.available ? tz.sheet.soldOut : two ? tz.sheet.putIn(infoSlot ? tz.stage.secondHalf : tz.stage.firstHalf) : tz.sheet.pick}</span>
        {infoOption.available ? <strong className="shop-price">{format(flavorPizzaCents(shape, infoOption, draft.extras))}</strong> : null}
      </button>}>
      <div className="shop-pz-fsh"><OptionArt option={infoOption} className="shop-pz-fsh__art" /></div>
      <h3 className="shop-pz-h3">{tz.sheet.made}</h3>
      <IngredientSentence text={infoOption.description ?? ''} />
    </Sheet> : null}
  </main>;
}

function FlavorList({ shape, draft, query, onQuery, showOff, onShowOff, format, locked, onPick, onInfo }: {
  shape: PizzaShape; draft: PizzaDraft; query: string; onQuery: (value: string) => void; showOff: boolean; onShowOff: () => void;
  format: (value: number) => string; locked: boolean; onPick: (option: ModifierOption, from: DOMRect | null) => void; onInfo: (optionId: string) => void;
}) {
  const options = shape.flavors.options;
  const hits = options.filter((option) => matchesFlavor(option, query));
  const off = hits.filter((option) => !option.available);
  const bands = priceBands(hits.filter((option) => option.available).map((option) => ({ value: option, cents: flavorPizzaCents(shape, option, draft.extras) })));
  const two = draft.halves.length === 2;
  const row = (option: ModifierOption, cents: number) => {
    const position = draft.halves.indexOf(option.id);
    return <div key={option.id} className={`shop-pz-row${position >= 0 ? ' is-selected' : ''}${option.available ? '' : ' is-off'}`}>
      <button type="button" className="shop-pz-row__pick" aria-pressed={position >= 0} disabled={!option.available || locked}
        onClick={(event) => onPick(option, event.currentTarget.querySelector('.shop-pz-row__th')?.getBoundingClientRect() ?? null)}>
        <span className="shop-pz-row__th"><OptionArt option={option} className="shop-pz-row__art" />{position >= 0 ? <span className="shop-pz-row__badge" aria-hidden="true">{two ? (position ? tz.stage.second : tz.stage.first) : <Icon name="check" />}</span> : null}</span>
        <span className="shop-pz-row__tx"><b>{option.name}</b>{option.description ? <span>{shortIngredients(option.description)}</span> : null}</span>
        <span className="shop-pz-row__pr">{option.available ? format(cents) : tz.list.soldOut}</span>
      </button>
      <button type="button" className="shop-pz-row__info" aria-label={tz.list.info(option.name)} onClick={() => onInfo(option.id)}>i</button>
    </div>;
  };
  return <>
    <label className="shop-pz-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
      <input type="search" value={query} placeholder={tz.list.search(options.filter((option) => option.available).length)} aria-label={tz.list.searchLabel} autoComplete="off" onChange={(event) => onQuery(event.currentTarget.value)} />
    </label>
    {bands.length ? bands.map((band) => <section key={band.key} className="shop-pz-band" aria-label={bandTitle(band.key)}>
      <h3>{bandTitle(band.key)}<small>{tz.list.count(band.entries.length)} · {band.minCents === band.maxCents ? format(band.minCents) : tz.list.range(format(band.minCents), format(band.maxCents))}</small></h3>
      <div className="shop-pz-rows">{band.entries.map((entry) => row(entry.value, entry.cents))}</div>
    </section>) : !off.length ? <p className="shop-pz-empty" role="status">{tz.list.none(query.trim())}</p> : null}
    {off.length ? <>
      <button type="button" className="shop-pz-off" aria-expanded={showOff} onClick={onShowOff}><span>{tz.list.off(off.length)}</span><span>{showOff ? tz.list.hide : tz.list.show}</span></button>
      {showOff ? <div className="shop-pz-rows">{off.map((option) => row(option, flavorPizzaCents(shape, option, draft.extras)))}</div> : null}
    </> : null}
  </>;
}

/** Cartoes de borda: foto quando a opcao tem imagem, anel pintado quando nao tem; "Sem borda" primeiro. */
function CrustCards({ shape, draft, format, locked, onChange }: {
  shape: PizzaShape; draft: PizzaDraft; format: (value: number) => string; locked: boolean; onChange: (extras: Selection) => void;
}) {
  const group = shape.crust!;
  const list = sortedCrusts(group);
  const sizes = spans(list.length, 3);
  return <>
    {freeCrustOption(group) ? <p className="shop-pz-hint is-lead">{tz.crust.hint}</p> : null}
    <div className="shop-pz-crusts" role="group" aria-label={group.name}>{list.map((option, index) => {
      const selected = (draft.extras[option.id] ?? 0) > 0;
      return <button key={option.id} type="button" className="shop-pz-crust" style={{ gridColumn: `span ${sizes[index]}` }} aria-pressed={selected} disabled={!option.available || locked}
        onClick={() => { if (!(selected && group.required)) onChange(toggleOption(draft.extras, group, option.id, 'single')); }}>
        <span className="shop-pz-crust__sw" data-crust={crustOf(option.name)} aria-hidden="true">{option.imageUrl ? <img src={option.imageUrl} alt="" loading="lazy" /> : null}</span>
        <b>{crustLabel(option.name, tz.crust.none)}</b>
        <span>{!option.available ? t.item.optionOut : option.priceCents ? tz.crust.plus(format(option.priceCents)) : tz.crust.free}</span>
        <i className="shop-pz-crust__ck" aria-hidden="true"><Icon name="check" /></i>
      </button>;
    })}</div>
  </>;
}
