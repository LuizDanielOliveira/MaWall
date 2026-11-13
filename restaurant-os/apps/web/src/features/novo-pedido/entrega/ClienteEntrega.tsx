import "./novo-pedido-entrega.css";
import { useEffect, useLayoutEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Loader2,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  ShoppingBag,
  User,
} from "lucide-react";
import { api, type AddressCandidate, type DeliveryLocation } from "../../../lib/api";
import { orderAmendApi } from "../../../lib/order-amend-client";
import { suggestionTermIsUseful } from "../../../components/orders/order-edit";
import { AddressMiniMap } from "../../../components/delivery/AddressMiniMap";
import { formatNumber, formatTime } from "../../../ui/formatters";
import { useNp } from "../np-context";
import {
  addressOf,
  arrivalAt,
  candidateParts,
  contextLine,
  needsApproxCheck,
  needsNumber,
  NUMBER_MAX,
  COMPLEMENT_MAX,
  REFERENCE_MAX,
  placeFromCandidate,
  pointOf,
  quoteReady,
  unconfirmed,
  type DeliveryAddress,
} from "../model/entrega";
import { readRecent } from "../model/recent-places";
import { formatPhone, looksLikePhone, normalizePhone, splitNamePaste, splitPhoneInput } from "../model/phone";
import { onlyDigits } from "../model/rules";
import { FitStreet } from "../ui/bits";
import { phoneBackspace } from "../ui/phone-keys";

/*
 * O PASSO 1 DA ENTREGA: cliente e endereco (chunk sob demanda, so ao abrir o
 * canal Entrega).
 *
 * Telefone primeiro: o cliente salvo aparece enquanto o caixa digita, e
 * aceitar traz o ultimo endereco ja cotado pelo ponto (sem nova busca). Cliente
 * novo: nome, busca do endereco, numero (A1: o campo existe sempre que o
 * endereco escolhido nao tem numero), conferencia do aproximado, complemento e
 * referencia. O mapa cresce com as faixas de entrega embaixo (M1); a taxa e a
 * chegada (preparo + rua) aparecem na linha da taxa. Fora da area: "Virar
 * retirada" ou "Entregar mesmo assim" com motivo, so para quem libera.
 *
 * Cada ramo condicional e um elemento so, com chave estavel (A1/A2): trocar o
 * endereco tres vezes deixa um cartao, uma busca e nenhum id repetido.
 *
 * Comentario sem acento (catraca de i18n).
 */

const SEARCH_DEBOUNCE_MS = 320;
const SEARCH_MIN = 3;
const SUGGEST_DEBOUNCE_MS = 250;

function useDebounced(value: string, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** "hoje", "ha 3 dias", "ha 2 meses": quando o cliente usou o endereco. */
function ago(t: ReturnType<typeof useNp>["t"], iso: string | null): string {
  if (!iso) return "";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (!(days >= 0)) return "";
  if (days < 1) return t("novoPedido.entrega.agoToday");
  if (days < 60) return t("novoPedido.entrega.agoDays", { count: days });
  return t("novoPedido.entrega.agoMonths", { count: Math.floor(days / 30) });
}

/** O numero no fim da busca ("estrada ipatinga 450"): vira o numero da casa. */
function numberInQuery(query: string): string {
  const found = /(?:,\s*|\s)(\d{1,6}[A-Za-z]?)\s*$/.exec(query.trim());
  return found ? found[1] : "";
}

export default function ClienteEntrega() {
  const np = useNp();
  const { mode, draft } = np;
  // Primeira abertura: o pedaco chegou depois do foco pedido (o Telefone).
  const { flushFocus } = np.act;
  useLayoutEffect(() => {
    flushFocus();
  }, [flushFocus]);
  const address = addressOf(draft);
  const wide = mode === "wide";
  const locationQuery = useQuery({
    queryKey: ["delivery-location"],
    queryFn: () => api.deliveryLocation(np.token),
    enabled: np.abilities.deliveryMap,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const location = locationQuery.data ?? null;
  const quote = quoteReady(address);
  const showOut = Boolean(quote?.out);
  // M1: sem endereco e sem "usados ha pouco", a coluna do formulario ficaria
  // vazia embaixo da busca; as faixas sobem para la e o mapa cresce sozinho.
  const hasRecent = useMemo(() => readRecent(draft.owner).length > 0, [draft.owner]);
  const zonesLeft = wide && !address.place && !hasRecent && !address.query.trim();
  if (np.desenhoNovo) {
    // Comanda viva (>= 1280 px): a folha "Cliente e endereco". O formulario a
    // esquerda (o motivo do fora da area no topo, quando liberado) e o mapa a
    // direita ocupando a altura, com UMA faixa por cima dizendo o estado:
    // confirmar, calculando, erro, a taxa ou o fora da area.
    return (
      <div className="np-s1 np-client npe" data-step="client">
        <div className="np-s1-form">
          {showOut && address.force ? <OutReason key="reason" hint={false} /> : null}
          <ClientForm />
        </div>
        <div className="np-s1-side">
          <MapBox location={location} />
          <Band location={location} />
        </div>
      </div>
    );
  }
  return (
    <div className={`np-s1 np-client${wide ? "" : " np-s1-one"}`} data-step="client">
      <div className="np-s1-form">
        <ClientForm />
        {zonesLeft ? <Zones location={location} /> : null}
        {wide ? null : <FeeLine />}
        {wide || !showOut ? null : <OutBox />}
        {wide ? null : <MapBox location={location} />}
      </div>
      {wide ? (
        <div className="np-s1-side">
          <MapBox location={location} />
          <FeeLine />
          {showOut ? <OutBox /> : zonesLeft ? null : <Zones location={location} />}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------ cliente --------------------------------- */

function ClientForm() {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const frozen = draft.submit.state === "sending" || draft.submit.state === "unknown" || draft.submit.state === "ok" || draft.submit.state === "elsewhere";
  const phone = draft.customer.phone;
  const name = draft.customer.name;
  const [term, setTerm] = useState("");
  // -1: nada marcado. A lista vinda do Nome nunca vem marcada: o Enter nela
  // segue o campo (4); so as setas escolhem. A do Telefone vem no primeiro.
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState("");
  // O servidor aceita ate 80 no termo da busca (58).
  const debounced = useDebounced(term.trim().slice(0, 80), SUGGEST_DEBOUNCE_MS);
  const enabled = np.abilities.customerSuggest && suggestionTermIsUseful(debounced);
  const suggestQuery = useQuery({
    queryKey: ["orders", "customer-suggestions", debounced],
    queryFn: () => orderAmendApi.customers(np.token, debounced),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
  const settled = enabled && term.trim().slice(0, 80) === debounced && suggestQuery.isSuccess;
  const suggestions = settled ? (suggestQuery.data ?? []).slice(0, 3) : [];
  // A lista so existe enquanto o caixa esta no telefone ou no nome: seguir
  // para o endereco sem aceitar a fecha (nada fica ocupando a coluna). Com o
  // endereco que o CAIXA escolheu ela nao volta: aceitar trocaria o endereco
  // que ele decidiu. O endereco salvo de um cliente que deixou de ser o do
  // pedido (o telefone ou o nome mudou) nao trava: a lista reabre (41).
  const [typing, setTyping] = useState(false);
  const place = address.place;
  const lockedPlace = Boolean(place && !(place.id.startsWith("saved:") && place.id !== `saved:${draft.customer.customerId}`));
  const listOpen =
    typing && suggestions.length > 0 && Boolean(term) && dismissed !== term && !frozen && !lockedPlace;
  const focusProps = {
    onFocus: () => setTyping(true),
    onBlur: () => setTyping(false),
  };
  const isNew = settled && !suggestions.length && onlyDigits(phone).length >= 10 && !draft.customer.customerId;
  const tag = draft.customer.customerId ? t("novoPedido.entrega.house") : isNew ? t("novoPedido.entrega.newCustomer") : "";

  const accept = (index: number) => {
    const pick = suggestions[Math.min(index, suggestions.length - 1)];
    if (!pick) return;
    setTerm("");
    np.act.acceptCustomer(pick);
  };
  const listKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!listOpen) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const down = event.key === "ArrowDown";
      setIndex((current) =>
        current < 0 ? (down ? 0 : suggestions.length - 1) : (current + (down ? 1 : suggestions.length - 1)) % suggestions.length,
      );
      return true;
    }
    // Nada marcado (lista do Nome): o Enter e do campo, nunca aceita sozinho.
    if (event.key === "Enter" && index >= 0) {
      event.preventDefault();
      accept(index);
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(term);
      return true;
    }
    return false;
  };
  const nextAfterName = () => {
    if (!address.place) np.act.focus("#np-addr");
    else if (needsNumber(address)) np.act.focus("#np-num");
    else if (!address.confirmed) np.act.confirmAddress();
    else np.act.advanceClient();
  };
  // Os digitos do Telefone (digitados, ou o Backspace sobre o separador).
  const typedPhone = (digits: string) => {
    const next = normalizePhone(digits);
    // Telefone trocado depois do cliente aceito: o endereco salvo dele fica
    // (nada se perde), mas volta a pedir a conferencia (41).
    const linked = draft.customer.customerId;
    if (linked && next !== onlyDigits(phone) && address.place?.id === `saved:${linked}` && address.confirmed) {
      np.act.address(unconfirmed({}));
    }
    if (np.ui.phoneSwap) np.setUi({ phoneSwap: null });
    np.dispatch({ type: "customer", patch: { phone: next, customerId: null } });
    setTerm(next);
    setIndex(0);
  };

  return (
    <>
      <div className="np-pair" key="pair">
        <div className="np-field">
          <label htmlFor="np-phone">
            {t("novoPedido.who.phone")}
            {tag ? <span className="np-fieldtag" data-tone={draft.customer.customerId ? "ok" : undefined}>{tag}</span> : null}
          </label>
          <input
            id="np-phone"
            className="np-input"
            inputMode="tel"
            autoComplete="off"
            data-autofocus=""
            disabled={frozen}
            placeholder={t("novoPedido.entrega.phonePlaceholder")}
            value={formatPhone(phone)}
            aria-autocomplete="list"
            aria-expanded={listOpen}
            aria-controls={listOpen ? "np-sug" : undefined}
            {...focusProps}
            onChange={(event) => {
              const { phone: digits, letters } = splitPhoneInput(event.target.value);
              if (letters) {
                // M5: letra no Telefone vai para o Nome, sem se perder.
                np.dispatch({ type: "customer", patch: { name: `${name}${name && !name.endsWith(" ") ? " " : ""}${letters}`.trimStart() } });
                np.act.focus("#np-name");
                return;
              }
              typedPhone(digits);
            }}
            onPaste={(event) => {
              const text = event.clipboardData.getData("text");
              const pasted = splitPhoneInput(text);
              // "Marcos +55 15 99812-4410": letras no Nome, digitos no Telefone.
              if (pasted.letters && pasted.phone.length >= 8) {
                event.preventDefault();
                const next = normalizePhone(pasted.phone);
                np.dispatch({
                  type: "customer",
                  patch: { name: `${name}${name && !name.endsWith(" ") ? " " : ""}${pasted.letters}`.trimStart(), phone: next, customerId: null },
                });
                setTerm(next);
                return;
              }
              if (!looksLikePhone(text)) return;
              event.preventDefault();
              const next = normalizePhone(text);
              np.dispatch({ type: "customer", patch: { phone: next, customerId: null } });
              setTerm(next);
            }}
            onKeyDown={(event) => {
              // B4: Backspace logo depois de "-" ou ") " apaga o digito de antes.
              if (phoneBackspace(event, typedPhone)) return;
              if (listKeys(event)) return;
              if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                // Como o protocolo do Nome, mas so movendo o foco (63).
                np.act.focus(
                  name.trim().length < 2
                    ? "#np-name"
                    : !address.place
                      ? "#np-addr"
                      : needsNumber(address)
                        ? "#np-num"
                        : !address.confirmed
                          ? "#np-confirm"
                          : ["#np-num", "#np-compl"],
                );
              }
            }}
          />
        </div>
        {listOpen ? (
          <div className="np-sugcard" id="np-sug" role="listbox" aria-label={t("novoPedido.who.savedList")} key="sug">
            <p className="np-pop-hint">{t("novoPedido.who.saved", { count: suggestions.length })}</p>
            {suggestions.map((pick, position) => {
              // B6: a rua e o que o caixa confere antes do Enter: linha
              // propria, inteira (o tipo abrevia e quebra em duas antes de
              // cortar); o telefone vem depois.
              const where = lastStreet(pick.lastDelivery?.label);
              return (
                <button
                  type="button"
                  key={pick.id}
                  className="np-pop-item"
                  role="option"
                  aria-selected={position === index}
                  data-active={position === index ? "" : undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => accept(position)}
                >
                  <User size={18} aria-hidden="true" />
                  <span className="np-tx">
                    <b>{pick.name}</b>
                    {where ? (
                      <small className="np-addrline">
                        <FitStreet street={where.street} tail={where.tail} />
                      </small>
                    ) : null}
                    {pick.phone ? <small>{formatPhone(pick.phone)}</small> : null}
                  </span>
                  {pick.lastDelivery ? <span className="np-end">{ago(t, pick.lastDelivery.at)}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="np-field">
          <label htmlFor="np-name">{t("novoPedido.who.name")}</label>
          <input
            id="np-name"
            className="np-input"
            autoComplete="off"
            disabled={frozen}
            maxLength={120}
            placeholder={t("novoPedido.entrega.namePlaceholder")}
            aria-invalid={draft.customer.name.trim().length === 1 ? "true" : undefined}
            {...focusProps}
            value={name}
            onChange={(event) => {
              np.dispatch({ type: "customer", patch: { name: event.target.value, customerId: null } });
              // Com o telefone completo, ele e a chave: o Nome nao busca (4).
              setTerm(onlyDigits(phone).length >= 10 ? "" : event.target.value);
              setIndex(-1);
            }}
            onPaste={(event) => {
              // B3: "nome + telefone" colado no Nome separa os dois.
              const split = splitNamePaste(name, event.clipboardData.getData("text"));
              if (!split) return;
              event.preventDefault();
              if (np.ui.phoneSwap) np.setUi({ phoneSwap: null });
              np.dispatch({ type: "customer", patch: { name: split.name.slice(0, 120), phone: split.phone, customerId: null } });
              setTerm(split.phone);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (listKeys(event)) return;
              if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                nextAfterName();
              }
            }}
          />
        </div>
      </div>
      {np.ui.phoneSwap ? (
        <p className="np-help" data-tone="warn" id="np-phone-swap" role="status">
          {t("novoPedido.entrega.phoneSwapped", { was: np.ui.phoneSwap })}
        </p>
      ) : null}
      {np.desenhoNovo && draft.customer.customerId ? (
        // O cliente salvo reconhecido: so o que o servidor tem (o nome e
        // quando foi o ultimo endereco); nada de "ja pediu N vezes".
        <p className="npe-rec" id="np-rec" role="status">
          <Check size={16} aria-hidden="true" />
          <span>
            <b>{name.trim()}</b>
            {" · "}
            {t("novoPedido.entrega.house")}
            {address.place?.usedAt && address.place.id === `saved:${draft.customer.customerId}`
              ? ` · ${t("novoPedido.entrega.recLast", { when: ago(t, address.place.usedAt) })}`
              : ""}
          </span>
        </p>
      ) : null}
      <AddressBlock frozen={frozen} />
    </>
  );
}

/**
 * A rua e o numero do ultimo endereco salvo ("Rua X, 120 \u2014 Apto 1, Centro,
 * ..."): o que a sugestao mostra para o caixa conferir (B6). `null` = sem
 * endereco.
 */
function lastStreet(label: string | undefined): { street: string; tail: string } | null {
  const head = (label ?? "").split(" \u2014 ")[0].trim();
  if (!head) return null;
  const parts = head.split(", ");
  if (parts.length < 2) return { street: head, tail: "" };
  return { street: parts[0], tail: `, ${parts[1]}` };
}

/* ------------------------------ endereco -------------------------------- */

function AddressBlock({ frozen }: { frozen: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const place = address.place;
  return (
    <div className="np-addrblk" key="addr">
      <h3 className="np-sec-h">{t("novoPedido.entrega.address")}</h3>
      {place ? <AddressCard key={`card:${place.id}`} address={address} frozen={frozen} /> : <AddressSearch key="search" frozen={frozen} />}
      {place && !place.whole ? <NumberRow key="num" address={address} frozen={frozen} /> : null}
      {place && !place.whole && (place.approx || needsApproxCheck(address) || address.approxOk) && !address.pin ? (
        <ApproxBox key="apx" address={address} frozen={frozen} />
      ) : null}
      {place ? <ComplementRow key="compl" address={address} frozen={frozen} /> : null}
    </div>
  );
}

function AddressSearch({ frozen }: { frozen: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const query = address.query;
  const debounced = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);
  const [active, setActive] = useState(0);
  // Esc fecha a lista (o texto e o foco ficam); digitar a reabre.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const enabled = debounced.length >= SEARCH_MIN;
  const search = useQuery({
    queryKey: ["delivery-address-search", debounced],
    queryFn: () => api.deliveryAddressSearch(np.token, debounced),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const current = query.trim() === debounced;
  // Nada rola por dentro: na tela baixa cabem 3 resultados, na alta 4.
  const max = np.mode !== "phone" && window.innerHeight >= 860 ? 4 : 3;
  const candidates = current && enabled && dismissed !== query ? (search.data?.candidates ?? []).slice(0, max) : [];
  const searching = query.trim().length >= SEARCH_MIN && (!current || search.isFetching);
  const recent = useMemo(() => readRecent(draft.owner).slice(0, np.mode === "phone" ? 2 : 3), [draft.owner, np.mode]);
  const pick = (candidate: AddressCandidate) => {
    const place = placeFromCandidate(candidate);
    np.act.pickPlace(place, place.houseNumber ?? (numberInQuery(query) || undefined));
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey || event.metaKey) return;
    const n = candidates.length;
    if (event.key === "Escape" && n) {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(query);
      return;
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && n) {
      event.preventDefault();
      setActive((value) => (value + (event.key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (n && !searching) pick(candidates[Math.min(active, n - 1)]);
    }
  };
  return (
    <div className="np-addr-q">
      <label className="np-search">
        {searching ? <Loader2 size={18} className="ndl-spin" aria-hidden="true" /> : <Search size={18} aria-hidden="true" />}
        <input
          id="np-addr"
          autoComplete="off"
          disabled={frozen}
          maxLength={200}
          placeholder={t("novoPedido.entrega.searchPlaceholder")}
          aria-label={t("novoPedido.entrega.searchLabel")}
          aria-autocomplete="list"
          aria-expanded={candidates.length > 0}
          aria-controls={candidates.length ? "np-addrlist" : undefined}
          value={query}
          onChange={(event) => {
            np.act.address({ query: event.target.value });
            setActive(0);
          }}
          onKeyDown={onKey}
        />
      </label>
      {query.trim() ? (
        candidates.length ? (
          <div className="np-addrlist" id="np-addrlist" role="listbox" aria-label={t("novoPedido.entrega.results")}>
            {candidates.map((candidate, position) => (
              <button
                type="button"
                key={candidate.id}
                className="np-pop-item"
                role="option"
                aria-selected={position === active}
                data-active={position === active ? "" : undefined}
                data-out={candidate.outOfRange ? "" : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(candidate)}
              >
                <MapPin size={18} aria-hidden="true" />
                <span className="np-tx">
                  <b>
                    <FitStreet street={candidateParts(candidate).street} tail={candidate.houseNumber ? `, ${candidate.houseNumber}` : ""} />
                  </b>
                  <small>{candidateParts(candidate).context.join(" · ")}</small>
                </span>
                <span className="np-end">
                  {candidate.outOfRange
                    ? t("novoPedido.entrega.outShort")
                    : candidate.distanceKm != null
                      ? t("novoPedido.entrega.kmApprox", { km: formatNumber(candidate.distanceKm, { maximumFractionDigits: 1 }) })
                      : ""}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="np-help" role="status">
            {query.trim().length < SEARCH_MIN
              ? t("novoPedido.entrega.keepTyping")
              : searching
                ? t("novoPedido.entrega.searching")
                : search.isError
                  ? t("novoPedido.entrega.searchError")
                  : t("novoPedido.entrega.noResults")}
          </p>
        )
      ) : recent.length ? (
        <div className="np-recent">
          <span className="np-lbl">{t("novoPedido.entrega.recent")}</span>
          {recent.map((item) => (
            <button
              type="button"
              key={item.place.id}
              className="np-recent-i"
              disabled={frozen}
              onClick={() => np.act.pickPlace(item.place, item.number, item.noNumber)}
            >
              <Clock size={16} aria-hidden="true" />
              <span className="np-tx">
                <b>
                  <FitStreet street={item.place.street} tail={`, ${item.noNumber ? "S/N" : item.number}`} />
                </b>
                <small>{contextLine(item.place)}</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="np-help">{t("novoPedido.entrega.searchHint")}</p>
      )}
    </div>
  );
}

function AddressCard({ address, frozen }: { address: DeliveryAddress; frozen: boolean }) {
  const np = useNp();
  const { t } = np;
  const place = address.place!;
  const quote = quoteReady(address);
  const ok = address.confirmed && quote && !quote.out;
  const head = place.whole ? place.label.split(" · ")[0].split(", ").slice(0, 2) : [place.street];
  const tail = place.whole ? "" : address.noNumber ? ", S/N" : address.number.trim() ? `, ${address.number.trim()}` : "";
  const context = contextLine(place);
  return (
    <div className="np-addr-card" data-ok={ok ? "" : undefined}>
      {ok ? <Check size={18} aria-hidden="true" className="np-ok" /> : <MapPin size={18} aria-hidden="true" />}
      <div className="np-tx">
        <b className="np-street">
          <FitStreet street={head[0] ?? ""} tail={place.whole ? (head[1] ? `, ${head[1]}` : "") : tail} />
        </b>
        <small>
          {[context, place.usedAt && place.whole ? t("novoPedido.entrega.usedAt", { when: ago(t, place.usedAt) }) : ""]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </div>
      <button type="button" className="np-link" id="np-addr-change" disabled={frozen} onClick={np.act.changeAddress}>
        {t("novoPedido.entrega.change")}
      </button>
    </div>
  );
}

function NumberRow({ address, frozen }: { address: DeliveryAddress; frozen: boolean }) {
  const np = useNp();
  const { t } = np;
  const missing = address.tried && needsNumber(address);
  return (
    <div className="np-numrow">
      <div className="np-field np-numfield">
        <label htmlFor="np-num">{t("novoPedido.entrega.number")}</label>
        <input
          id="np-num"
          className="np-input"
          inputMode="numeric"
          autoComplete="off"
          maxLength={NUMBER_MAX}
          disabled={frozen || address.noNumber}
          aria-invalid={missing ? "true" : undefined}
          value={address.number}
          onChange={(event) => {
            const value = event.target.value.replace(/[^\dA-Za-z\- ]/g, "").slice(0, NUMBER_MAX);
            np.act.address(address.confirmed ? unconfirmed({ number: value }) : { number: value, tried: false });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
              event.preventDefault();
              if (address.confirmed) np.act.advanceClient();
              else np.act.confirmAddress();
            }
          }}
        />
      </div>
      <label className="np-check">
        <input
          type="checkbox"
          checked={address.noNumber}
          disabled={frozen}
          onChange={(event) => {
            const noNumber = event.target.checked;
            np.act.address(unconfirmed({ noNumber, number: noNumber ? "" : address.number }));
          }}
        />
        {t("novoPedido.entrega.noNumber")}
      </label>
    </div>
  );
}

function ApproxBox({ address, frozen }: { address: DeliveryAddress; frozen: boolean }) {
  const np = useNp();
  const { t } = np;
  return (
    <div className="np-box np-approx" data-tone="warn" data-tried={address.tried && needsApproxCheck(address) ? "" : undefined}>
      <p className="np-msg">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.entrega.approx")}</span>
      </p>
      <label className="np-check">
        <input
          id="np-approx"
          type="checkbox"
          checked={address.approxOk}
          disabled={frozen}
          onChange={(event) => {
            const approxOk = event.target.checked;
            np.act.address(address.confirmed && !approxOk ? unconfirmed({ approxOk }) : { approxOk, tried: false });
            if (approxOk) np.act.focus("#np-confirm");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              // Um Enter so: marca e confirma (o patch entra antes da regra).
              np.act.confirmAddress(false, { approxOk: true, tried: false });
            }
          }}
        />
        {t("novoPedido.entrega.approxOk")}
      </label>
    </div>
  );
}

function ComplementRow({ address, frozen }: { address: DeliveryAddress; frozen: boolean }) {
  const np = useNp();
  const { t } = np;
  const enter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (!address.confirmed) np.act.confirmAddress();
    else np.act.advanceClient();
  };
  return (
    <div className="np-field np-complfield">
      <span className="np-lbl">{t("novoPedido.entrega.complementTitle")}</span>
      <div className="np-row">
        <input
          id="np-compl"
          className="np-input"
          autoComplete="off"
          maxLength={COMPLEMENT_MAX}
          disabled={frozen}
          placeholder={t("novoPedido.entrega.complementPlaceholder")}
          aria-label={t("novoPedido.entrega.complement")}
          value={address.complement}
          onChange={(event) => np.act.address({ complement: event.target.value })}
          onKeyDown={enter}
        />
        <input
          id="np-ref"
          className="np-input"
          autoComplete="off"
          maxLength={REFERENCE_MAX}
          disabled={frozen}
          placeholder={t("novoPedido.entrega.referencePlaceholder")}
          aria-label={t("novoPedido.entrega.reference")}
          value={address.reference}
          onChange={(event) => np.act.address({ reference: event.target.value })}
          onKeyDown={enter}
        />
      </div>
    </div>
  );
}

/* ------------------------------ mapa e taxa ------------------------------ */

function MapBox({ location }: { location: DeliveryLocation | null }) {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const point = pointOf(address);
  const quote = quoteReady(address);
  const out = Boolean(quote?.out);
  const approx = Boolean(address.place && !address.pin && (address.place.approx || needsApproxCheck(address)));
  const origin = location?.lat != null && location?.lng != null ? { lat: location.lat, lng: location.lng } : null;
  const maxKm = quote?.maxKm ?? location?.deliveryConfig?.maxKm ?? 10;
  // O pino so arrasta no mapa de verdade (com token); no croqui a conferencia
  // e com o cliente.
  const draggable = Boolean(location?.mapboxToken);
  const hint = !point
    ? t("novoPedido.entrega.mapReach", { km: formatNumber(maxKm, { maximumFractionDigits: 1 }) })
    : approx
      ? draggable
        ? t("novoPedido.entrega.mapApprox")
        : t("novoPedido.entrega.mapApproxSketch")
      : draggable
        ? t("novoPedido.entrega.mapWrongPin")
        : "";
  return (
    <div className="np-map" data-grow={approx || out ? "" : undefined} data-empty={point ? undefined : ""}>
      <AddressMiniMap
        token={location?.mapboxToken ?? null}
        origin={origin}
        point={point}
        zones={location?.deliveryConfig?.zones ?? []}
        maxKm={maxKm}
        outOfRange={out}
        onPinMove={(next) => np.act.movePin(next)}
      />
      {out || !hint ? null : <span className="np-maplbl">{hint}</span>}
    </div>
  );
}

function FeeLine({ location = null, band = false }: { location?: DeliveryLocation | null; band?: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  if (!address.place) return null;
  const frozen = draft.submit.state === "sending" || draft.submit.state === "unknown" || draft.submit.state === "ok" || draft.submit.state === "elsewhere";
  if (!address.confirmed) {
    return (
      <button type="button" id="np-confirm" className="np-btn np-confirm" data-v="tonal" disabled={frozen} onClick={() => np.act.confirmAddress()}>
        <Check size={18} aria-hidden="true" />
        {t("novoPedido.entrega.confirm")}
        <span className="np-kbd" aria-hidden="true">
          {t("novoPedido.entrega.enter")}
        </span>
      </button>
    );
  }
  const quote = address.quote;
  if (!quote || quote.state === "loading") {
    return (
      <p className="np-fee" data-wait="" role="status" key="wait">
        <Loader2 size={16} className="ndl-spin" aria-hidden="true" />
        <span>{t("novoPedido.entrega.quoting")}</span>
      </p>
    );
  }
  if (quote.state === "error") {
    return (
      <div className="np-fee" data-tone="danger" role="alert" key="err">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.entrega.quoteFailed")}</span>
        <button type="button" className="np-link" id="np-quote-retry" onClick={np.act.requote}>
          <RotateCcw size={16} aria-hidden="true" />
          {t("novoPedido.entrega.retry")}
        </button>
      </div>
    );
  }
  const km = quote.km != null ? formatNumber(quote.km, { maximumFractionDigits: 1 }) : "";
  const fee = quote.feeCents != null ? np.money(quote.feeCents) : "";
  if (quote.out) {
    if (!address.force) return null;
    return (
      <p className="np-fee" data-tone="warn" role="status" key="out">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.entrega.feeOut", { km, fee })}</span>
      </p>
    );
  }
  const at = arrivalAt(Date.now(), np.prepMinutes, quote.etaMinutes);
  if (band) {
    // A faixa sobre o mapa (Comanda viva): a taxa grande, a distancia com a
    // faixa de entrega e a previsao (so com o preparo e a rua do servidor).
    const zone = quote.km != null ? (location?.deliveryConfig?.zones ?? []).find((item) => quote.km! <= item.maxKm) : undefined;
    return (
      <div className="np-feerow npe-fee" key={`fee${quote.km}`}>
        <p className="np-fee" role="status">
          <span className="npe-cell">
            <b>{fee}</b>
            <small>
              {t("novoPedido.entrega.bandFee")}
              {quote.estimated ? ` ${t("novoPedido.entrega.estimated")}` : ""}
            </small>
          </span>
          {km ? (
            <span className="npe-cell">
              <b>{t("novoPedido.entrega.km", { km })}</b>
              <small>
                {zone
                  ? t("novoPedido.entrega.bandZone", { km: formatNumber(zone.maxKm, { maximumFractionDigits: 1 }) })
                  : t("novoPedido.entrega.bandDistance")}
              </small>
            </span>
          ) : null}
          {at ? (
            <span className="npe-cell">
              <b>{t("novoPedido.entrega.bandAt", { time: formatTime(at) })}</b>
              <small>{t("novoPedido.entrega.bandEta")}</small>
            </span>
          ) : null}
        </p>
      </div>
    );
  }
  const line = at
    ? t("novoPedido.entrega.feeEta", { km, fee, time: formatTime(at) })
    : t("novoPedido.entrega.fee", { km, fee });
  const goMenu =
    np.mode !== "wide" && np.missing?.client !== true ? (
      <button type="button" id="np-go-menu" className="np-btn" data-v="primary" onClick={np.act.toItems}>
        {t("novoPedido.steps.menu")}
        <ArrowRight size={18} aria-hidden="true" />
      </button>
    ) : null;
  return (
    <div className="np-feerow" key={`fee${quote.km}`}>
      <p className="np-fee" role="status">
        <Check size={16} aria-hidden="true" className="np-ok" />
        <span>
          {line}
          {quote.estimated ? ` ${t("novoPedido.entrega.estimated")}` : ""}
        </span>
      </p>
      {goMenu}
    </div>
  );
}

/** O motivo de entregar fora da area (so com a liberacao), com a taxa da faixa mais distante. */
function OutReason({ hint }: { hint: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const quote = quoteReady(address);
  return (
    <div className="np-field">
      <label htmlFor="np-reason">{t("novoPedido.entrega.reasonLabel")}</label>
      <input
        id="np-reason"
        className="np-input"
        autoComplete="off"
        maxLength={200}
        placeholder={t("novoPedido.entrega.reasonPlaceholder")}
        aria-invalid={address.tried && address.reason.trim().length < 3 ? "true" : undefined}
        value={address.reason}
        onChange={(event) => np.act.address({ reason: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter" && address.reason.trim().length >= 3) {
            event.preventDefault();
            np.act.advanceClient();
          }
        }}
      />
      {hint ? (
        <p className="np-help">
          {t("novoPedido.entrega.farthest", { fee: quote?.feeCents != null ? np.money(quote.feeCents) : "" })}
        </p>
      ) : null}
    </div>
  );
}

function OutBox({ apart = false }: { apart?: boolean }) {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const quote = quoteReady(address);
  if (!quote?.out) return null;
  const km = quote.km != null ? formatNumber(quote.km, { maximumFractionDigits: 1 }) : "";
  const max = formatNumber(quote.maxKm, { maximumFractionDigits: 1 });
  return (
    <div className="np-out" role="group" aria-label={t("novoPedido.entrega.outGroup")}>
      <p className="np-msg" data-tone="warn">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{t("novoPedido.entrega.out", { km, max })}</span>
      </p>
      {address.force ? (
        // Comanda viva: o campo do motivo mora no topo do formulario; aqui fica a taxa.
        apart ? (
          <p className="np-help" key="far">
            {t("novoPedido.entrega.farthest", { fee: quote.feeCents != null ? np.money(quote.feeCents) : "" })}
          </p>
        ) : (
          <OutReason key="reason" hint />
        )
      ) : (
        <div className="np-acts" key="acts">
          <button type="button" id="np-out-first" className="np-btn" data-v="primary" onClick={np.act.toPickup}>
            <ShoppingBag size={18} aria-hidden="true" />
            {t("novoPedido.entrega.toPickup")}
          </button>
          {np.outOfRangeAllowed ? (
            <button type="button" className="np-btn" data-v="ghost" onClick={np.act.forceOut}>
              {t("novoPedido.entrega.force")}
            </button>
          ) : (
            // Recusado pelo servidor (S3), a frase e um alerta no proprio elemento.
            <p
              className="np-help np-lockline"
              id={np.ui.outForbidden ? "np-out-forbidden" : undefined}
              data-tone={np.ui.outForbidden ? "warn" : undefined}
              role={np.ui.outForbidden ? "alert" : undefined}
            >
              <Lock size={14} aria-hidden="true" />
              {t(np.ui.outForbidden ? "novoPedido.entrega.outForbidden" : "novoPedido.entrega.managerOnly")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A faixa unica sobre o mapa (Comanda viva): sem endereco, as faixas de
 * entrega; escolhido, "confira com o cliente" e o Confirmar endereco (Enter);
 * confirmado, o calculando, o erro com Tentar de novo, a taxa ou o fora da
 * area (Virar retirada; Entregar mesmo assim so com a permissao).
 */
function Band({ location }: { location: DeliveryLocation | null }) {
  const np = useNp();
  const { t, draft } = np;
  const address = addressOf(draft);
  const quote = quoteReady(address);
  let content;
  if (!address.place) {
    if (!(location?.deliveryConfig?.zones ?? []).length) return null;
    content = <Zones location={location} />;
  } else if (!address.confirmed) {
    content = (
      <>
        <p className="npe-say">{t("novoPedido.entrega.confirmBand")}</p>
        <FeeLine location={location} band />
      </>
    );
  } else if (quote?.out) {
    content = (
      <>
        {address.force ? <FeeLine location={location} band /> : null}
        <OutBox apart />
      </>
    );
  } else {
    content = <FeeLine location={location} band />;
  }
  return (
    <div className="npe-band" data-tone={quote?.out ? "out" : address.quote?.state === "error" ? "danger" : undefined}>
      {content}
    </div>
  );
}

function Zones({ location }: { location: DeliveryLocation | null }) {
  const np = useNp();
  const { t, draft } = np;
  const zones = location?.deliveryConfig?.zones ?? [];
  if (!zones.length) return null;
  const quote = quoteReady(addressOf(draft));
  const maxKm = location?.deliveryConfig?.maxKm ?? zones[zones.length - 1].maxKm;
  const current = quote && quote.km != null ? (quote.out ? -1 : zones.findIndex((zone) => quote.km! <= zone.maxKm)) : -2;
  const km = (value: number) => formatNumber(value, { maximumFractionDigits: 1 });
  return (
    <section className="np-zonesblk" aria-label={t("novoPedido.entrega.zones")}>
      <h3 className="np-sec-h">{t("novoPedido.entrega.zones")}</h3>
      <ul className="np-zones">
        {zones.map((zone, position) => (
          <li key={`${zone.maxKm}:${zone.feeCents}`} aria-current={position === current ? "true" : undefined}>
            <span>
              {position
                ? t("novoPedido.entrega.zoneRange", { from: km(zones[position - 1].maxKm), to: km(zone.maxKm) })
                : t("novoPedido.entrega.zoneFirst", { to: km(zone.maxKm) })}
            </span>
            <b>{np.money(zone.feeCents)}</b>
          </li>
        ))}
        <li aria-current={current === -1 ? "true" : undefined}>
          <span>{t("novoPedido.entrega.zoneBeyond", { km: km(maxKm) })}</span>
          <b>{t("novoPedido.entrega.zoneManager")}</b>
        </li>
      </ul>
    </section>
  );
}
