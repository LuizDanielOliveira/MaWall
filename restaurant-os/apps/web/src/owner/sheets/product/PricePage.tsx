/**
 * A FOLHA "NOVO PRECO" (pagina filha da folha do produto), a prova de erro:
 *
 *  - "Hoje custa R$ X" e o valor novo grande, com os digitos rolando;
 *  - a pilula da diferenca ("R$ 3,00 a mais (6,3%)", "a menos", "Sem mudanca");
 *  - quatro atalhos (- R$ 1, + R$ 1, + 5%, + 10%) e o teclado proprio de 12
 *    teclas que digita em CENTAVOS (regras em `lib/owner-price-model.js`);
 *  - mudanca de 30% ou mais pinta a pilula de alerta, troca a linha de regra
 *    pelo aviso e o botao pede DOIS toques ("Confirmar R$ X" na cor de alerta);
 *    qualquer tecla desarma. O segundo toque so vale passado
 *    `OWNER_PRICE_CONFIRM_MS` (toque duplo, toque repetido do Android e Enter
 *    segurado nao passam), e o botao mostra a espera (barra que se completa);
 *  - o salvo e registrado (faixa "Preco salvo" com o Desfazer) NA HORA da
 *    resposta do servidor (`onCommitted`); a animacao do "Salvo" vem depois e
 *    so volta ao produto: fechar a folha no meio nao perde o Desfazer;
 *  - "Salvo" so com a resposta do servidor, no proprio botao. Falha (403, 409,
 *    400, rede): frase curta no lugar da linha de regra, o valor continua na
 *    tela e a nova tentativa do MESMO valor repete a MESMA chave.
 *
 * O teclado fisico tambem digita (numeros, Backspace e Enter), para quem usa
 * o app num computador.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../../lib/api-error";
import {
  OWNER_PRICE_CONFIRM_MS,
  OWNER_PRICE_KEYS,
  OWNER_PRICE_SHORTCUTS,
  applyShortcut,
  canSavePrice,
  formatPercent,
  pressKey,
  pressSave,
  priceDelta,
  priceStart,
  writeFailure,
  type OwnerPriceShortcut,
  type OwnerWriteFailure,
} from "../../../lib/owner-price-model";
import { splitMoney } from "../../../lib/owner-today-model";
import { ownerIntentKey } from "../../owner-api";
import { OwnerIcon } from "../../ui/Icon";
import { Odometer } from "../../ui/Odometer";
import { useOwner } from "../../use-owner";

/** Nome de cada atalho no catalogo de texto (chave so com letras). */
const STEP_KEYS: Record<OwnerPriceShortcut, string> = {
  minus1: "minusOne",
  plus1: "plusOne",
  plus5: "plusFive",
  plus10: "plusTen",
};

/** Quanto o "Salvo" fica no botao antes de voltar ao produto. */
const SAVED_MS = 700;

const statusOf = (error: unknown) => (error instanceof ApiError ? error.status : 0);

/** Tecla de apagar (desenhada aqui, mesmo traco dos icones do app). */
function DeleteGlyph() {
  return (
    <svg className="ow-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7 6-7z" />
      <path d="m12.5 9.5 5 5m0-5-5 5" />
    </svg>
  );
}

export function PricePage({
  currentCents,
  write,
  onCommitted,
  onSaved,
  onFailure,
}: {
  /** O preco de AGORA no servidor (do cache, renovado depois de cada escrita). */
  currentCents: number;
  /** Grava o preco com a chave dada (e poe a resposta no cache). */
  write: (cents: number, idempotencyKey: string) => Promise<void>;
  /** O servidor confirmou (NA HORA): o antigo e o novo, para a faixa "Preco salvo" e o Desfazer. */
  onCommitted: (oldCents: number, newCents: number) => void;
  /** A animacao do "Salvo" acabou: volte ao produto. */
  onSaved: (oldCents: number, newCents: number) => void;
  /** O servidor recusou por conflito ou sumiu: quem chama rele o cardapio. */
  onFailure: (reason: OwnerWriteFailure) => void;
}) {
  const { t } = useTranslation();
  const { money, region } = useOwner();
  const [state, setState] = useState(() => priceStart(currentCents));
  const [phase, setPhase] = useState<"idle" | "saving" | "saved">("idle");
  const [failure, setFailure] = useState<OwnerWriteFailure | null>(null);
  const intent = useRef<{ cents: number; key: string } | null>(null);
  const savedOld = useRef(currentCents);

  // Gravando (ou gravado), o "antes" fica parado: o cache ja traz o preco novo
  // e a pilula nao pode virar "Sem mudanca" no meio do "Salvo".
  const old = phase === "idle" ? currentCents : savedOld.current;
  const delta = priceDelta(old, state.cents);
  const ok = canSavePrice(old, state.cents);
  const big = ok && delta.big;
  const pct = formatPercent(delta.ratio, region.locale);
  const diff = money(delta.diffCents);

  // Quem chama recria `onSaved` a cada pintura (o cache muda ao salvar): o
  // relogio do "Salvo" nao pode recomecar por isso.
  const savedRef = useRef(onSaved);
  useEffect(() => {
    savedRef.current = onSaved;
  });
  const savedCents = useRef(state.cents);
  useEffect(() => {
    if (phase !== "saved") return;
    const timer = window.setTimeout(() => savedRef.current(savedOld.current, savedCents.current), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Armado ha menos do tempo minimo: o botao ainda nao aceita o segundo toque.
  const [holding, setHolding] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  const stopHolding = () => {
    window.clearTimeout(holdTimer.current);
    setHolding(false);
  };
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  const busy = phase !== "idle";
  const press = (key: string) => {
    if (busy) return;
    setFailure(null);
    stopHolding();
    setState((current) => pressKey(current, key));
  };
  const shortcut = (which: OwnerPriceShortcut) => {
    if (busy) return;
    setFailure(null);
    stopHolding();
    setState((current) => applyShortcut(current, which));
  };

  const save = async () => {
    if (busy) return;
    const decision = pressSave(state, old, Date.now());
    if (decision.action === "none" || decision.action === "wait") return;
    if (decision.action === "arm") {
      setState(decision.state);
      window.clearTimeout(holdTimer.current);
      setHolding(true);
      holdTimer.current = window.setTimeout(() => setHolding(false), OWNER_PRICE_CONFIRM_MS);
      return;
    }
    // Uma chave por INTENCAO (este valor): tentar de novo o mesmo valor repete a chave.
    if (!intent.current || intent.current.cents !== state.cents) {
      intent.current = { cents: state.cents, key: ownerIntentKey() };
    }
    savedOld.current = old;
    savedCents.current = state.cents;
    setFailure(null);
    setPhase("saving");
    try {
      await write(state.cents, intent.current.key);
    } catch (error) {
      const reason = writeFailure(statusOf(error));
      setPhase("idle");
      setFailure(reason);
      // A confirmacao valia para a tentativa que falhou: a proxima pede de novo.
      setState((current) => ({ ...current, armed: false }));
      onFailure(reason);
      return;
    }
    intent.current = null;
    // Registra o salvo AGORA (a faixa e o Desfazer nao dependem da animacao).
    onCommitted(savedOld.current, savedCents.current);
    setPhase("saved");
  };

  // Teclado fisico: numeros, Backspace e Enter (Esc e Tab sao da folha).
  const keyRef = useRef({ press, save });
  useEffect(() => {
    keyRef.current = { press, save };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Tecla SEGURADA (repeticao automatica) nunca conta: nem digita de novo,
      // nem confirma. No botao focado, o Enter/Espaco repetido tambem viraria
      // clique: corta aqui.
      if (event.repeat) {
        if (event.key === "Enter" || event.key === " ") event.preventDefault();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLInputElement) return;
      if (/^\d$/.test(event.key)) keyRef.current.press(event.key);
      else if (event.key === "Backspace") keyRef.current.press("del");
      else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) void keyRef.current.save();
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const parts = splitMoney(state.cents, region);
  const tone = delta.direction === "same" ? "same" : big ? "alarm" : delta.direction;
  const pill =
    delta.direction === "same"
      ? t("owner.menu.price.same")
      : pct
        ? t(`owner.menu.price.${delta.direction}`, { diff, pct })
        : t(`owner.menu.price.${delta.direction}NoPct`, { diff });

  let note: string;
  let noteTone: "rule" | "warn" | "fail" = "rule";
  if (failure) {
    note = t(`owner.menu.price.failure.${failure}`);
    noteTone = "fail";
  } else if (big) {
    note = pct
      ? t(delta.direction === "down" ? "owner.menu.price.alertDown" : "owner.menu.price.alertUp", { pct })
      : t("owner.menu.price.alertNoPct");
    noteTone = "warn";
  } else {
    note = t("owner.menu.price.rule");
  }

  let label: string;
  if (phase === "saving") label = t("owner.menu.price.saving");
  else if (phase === "saved") label = t("owner.menu.price.saved");
  else if (!ok) label = t("owner.menu.price.save");
  else if (state.armed) label = t("owner.menu.price.confirm", { price: money(state.cents) });
  else label = t("owner.menu.price.saveValue", { price: money(state.cents) });

  const saveClass = [
    "ow-psave",
    state.armed && phase === "idle" ? "ow-psave--arm" : "",
    state.armed && phase === "idle" && holding ? "ow-psave--holding" : "",
    phase === "saved" ? "ow-psave--saved" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const stepLabel = (which: OwnerPriceShortcut) => {
    if (which === "minus1") return `− ${money(100).replace(/[,.]00$/, "")}`;
    if (which === "plus1") return `+ ${money(100).replace(/[,.]00$/, "")}`;
    return which === "plus5" ? "+ 5%" : "+ 10%";
  };

  return (
    <div className="ow-price">
      <div className="ow-pdisp">
        <span className="ow-pdisp__old">{t("owner.menu.price.today", { price: money(old) })}</span>
        <span className="ow-pdisp__big" aria-live="polite">
          <span className="ow-pdisp__cur" aria-hidden="true">
            {parts.currency}
          </span>
          <Odometer value={`${parts.integer}${parts.fraction}`} silent />
          <span className="ow-sr">{parts.text}</span>
        </span>
        <span key={tone} className={`ow-pdelta ow-pdelta--${tone}`}>
          {pill}
        </span>
      </div>

      <div className="ow-psteps" data-ow-equal="price-steps" data-ow-equal-width="">
        {OWNER_PRICE_SHORTCUTS.map((which) => (
          <button
            key={which}
            type="button"
            className="ow-pstep"
            disabled={busy}
            aria-label={t(`owner.menu.price.step.${STEP_KEYS[which]}`)}
            onClick={() => shortcut(which)}
          >
            {stepLabel(which)}
          </button>
        ))}
      </div>

      <div className="ow-keys" role="group" aria-label={t("owner.menu.price.keys")} data-ow-equal="price-keys" data-ow-equal-width="">
        {OWNER_PRICE_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={key === "del" || key === "00" ? "ow-key ow-key--util" : "ow-key"}
            disabled={busy}
            aria-label={key === "del" ? t("owner.menu.price.del") : undefined}
            onClick={() => press(key)}
          >
            {key === "del" ? <DeleteGlyph /> : key}
          </button>
        ))}
      </div>

      <p
        className={`ow-pnote ow-pnote--${noteTone}`}
        data-ow-message=""
        role={noteTone === "fail" ? "alert" : undefined}
      >
        {noteTone === "rule" ? null : <OwnerIcon name="alert" />}
        <span>{note}</span>
      </p>

      <button
        type="button"
        className={saveClass}
        disabled={phase !== "idle" || !ok}
        aria-busy={phase === "saving" || undefined}
        aria-disabled={(state.armed && holding) || undefined}
        style={{ "--ow-confirm-ms": `${OWNER_PRICE_CONFIRM_MS}ms` } as CSSProperties}
        onClick={() => void save()}
      >
        {phase === "saved" ? <OwnerIcon name="check" /> : null}
        <span key={label}>{label}</span>
      </button>
    </div>
  );
}
