/*
 * O RASCUNHO DO NOVO PEDIDO (W0 do plano do modal "Novo pedido").
 *
 * Tudo aqui e puro: sem React, sem rede, sem armazenamento. O modal guarda o
 * rascunho num `useReducer` com este `reduceDraft`, o `draft-store` o persiste
 * e os testes de `lib/novo-pedido-*.test.mjs` exercitam as mesmas funcoes.
 *
 * Regras que nasceram da critica do prototipo e moram aqui:
 * - trocar de canal NUNCA apaga dado: o que nao serve no canal novo continua
 *   guardado no rascunho e volta quando o canal volta;
 * - tirar uma linha deixa um "Desfazer" (o rascunho guarda a linha e o lugar);
 * - linha igual (produto + escolhas ordenadas + observacao) soma, nao duplica;
 * - quantidade de 1 a 100 por linha; o servidor recusa acima.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import type { Adjustments } from "./adjust";
import type { DeliveryAddress } from "./entrega";
import type { MesaDraft, TableProgress } from "./mesa";
import type { DeliveryBody, DirectBody } from "./payload";
import type { Picks, PizzaState } from "./builder-model";

export type Channel = "balcao" | "retirada" | "entrega" | "mesa";

export const CHANNELS: readonly Channel[] = [
  "balcao",
  "retirada",
  "entrega",
  "mesa",
];

/** Uma escolha de complemento: o servidor so quer o id e a quantidade. */
export type Choice = { modifierId: string; quantity: number };

export type LineProblem = {
  kind: "soldout" | "price" | "brand" | "refused";
  /** Preco novo (centavos) quando o preco mudou desde que a linha entrou. */
  toCents?: number;
};

export type Line = {
  /** Pizza meio a meio com dois sabores: cobra o sabor mais caro (o texto vai na linha). */
  rule?: "max";
  key: string;
  productId: string;
  /** Nome do produto quando a linha entrou (a sacola le de volta sem rede). */
  name: string;
  qty: number;
  modifiers: Choice[];
  /** Frase pronta das escolhas ("Ao ponto · 2x Bacon"). */
  summary: string;
  note: string;
  /** Preco unitario visto na tela ao somar (estimativa; o servidor decide). */
  unitCents: number;
  /** Preco-base do produto ao somar: a reconferencia compara com o atual. */
  baseCents: number;
  bad?: LineProblem | null;
};

/**
 * Uma montagem guardada (Quadro do cardapio, 11/11/2026): sair da montagem
 * com algo escolhido (sabor, opcao, observacao ou quantidade) guarda o que
 * foi feito aqui, e a sacola mostra "Montando" com Retomar. Mora no
 * rascunho: fechar o modal (em espera) nao a perde.
 */
export type HeldBuild = {
  key: string;
  productId: string;
  name: string;
  qty: number;
  note: string;
  picks: Picks;
  pizza: PizzaState | null;
  sizeId: string | null;
};

export type PayMethod = "dinheiro" | "cartao" | "pix" | "vale";

export type Payment = {
  /** Balcao: cobrar agora (depois de criar) ou deixar a conta aberta. */
  mode: "depois" | "agora";
  method: PayMethod | null;
  cardKind: "CREDIT" | "DEBIT" | null;
  /** Dinheiro: quanto o cliente entregou; 0 = sem troco; null = falta dizer. */
  cashCents: number | null;
  /** O seletor esta aberto (false = so o resumo com "Trocar"). */
  editing: boolean;
};

export type SubmitState =
  | "idle"
  | "sending"
  | "unknown"
  | "refused"
  | "created"
  | "payfail"
  /**
   * Recebimento sem resposta e a conta relida ainda deve (ou nao deu para
   * reler): nunca "nao passou". "Tentar de novo" repete o mesmo corpo com a
   * mesma chave (A2, `payment-outcome.ts`).
   */
  | "payunknown"
  | "ok"
  /** Criado, aberto ou apagado em outra aba: congela aqui (`where` diz qual). */
  | "elsewhere";

/**
 * O corpo do primeiro envio, gravado com o rascunho (sobrevive a recarregar
 * e a "Em espera"). Enquanto o rascunho esta congelado, tentar de novo
 * reenvia EXATAMENTE este corpo, com a chave que vem dele; nunca um corpo
 * refeito com o contexto da hora (recursos do servidor, configuracoes da
 * filial, permissoes), que mudaria a chave e criaria outro pedido.
 */
export type SentBody =
  | { kind: "direct"; body: DirectBody; charging: boolean }
  | { kind: "delivery"; body: DeliveryBody };

export type Submit = {
  state: SubmitState;
  /** O corpo congelado do envio (ver `SentBody`). */
  sent?: SentBody;
  /**
   * O que esta acontecendo agora: reabrir a conta, criar o pedido, receber ou
   * reler a conta antes de dizer se o pagamento entrou (A2).
   */
  stage?: "resume" | "create" | "receive" | "check";
  /**
   * Falha da mesa com texto proprio: a conta nao reabriu (nada foi lancado),
   * reabriu e os itens nao entraram, a conta ja estava pedida (o servidor
   * provou a trava da filial) ou ha cobranca viva na conta.
   */
  code?: "resumeFailed" | "reopenedNoItems" | "billRequested" | "chargeLive" | "adjustFailed" | "adjustExpired";
  /** Mensagem do servidor (recusa) ou codigo da falha de recebimento. */
  msg?: string;
  /** Faltou o motivo da carteira (sem caixa aberto). */
  wallet?: boolean;
  /** "elsewhere": a outra aba criou (`msg` = codigo), abriu ou apagou. */
  where?: "created" | "taken" | "dropped";
  tries: number;
};

export type Created = {
  orderId: string;
  billId: string | null;
  code: string;
  totalCents: number;
  /**
   * O recebimento como saiu na primeira tentativa (forma e valor), gravado
   * com o rascunho: tentar de novo reenvia o mesmo (a mesma chave), mesmo que
   * a regra da filial (sobrepagamento) chegue diferente depois de recarregar.
   * `pick` e a escolha do operador: se ele troca a forma, o recebimento e
   * outro.
   */
  paying?: { pick: string; body: { method: string; amountCents: number; walletReason?: string } };
};

export type Owner = { tenantId: string; branchId: string; userId: string };

export type Draft = {
  v: 1;
  /** Identidade do rascunho (uuid): base das chaves de idempotencia. */
  key: string;
  born: number;
  savedAt: number;
  owner: Owner;
  channel: Channel;
  /** Marca do pedido no idioma da lente ("none" = loja principal). */
  brandId: string | null;
  brandAuto: boolean;
  customer: { phone: string; name: string; customerId: string | null };
  /** O endereco da entrega (W3). Trocar de canal guarda; o balcao nunca o le. */
  address: DeliveryAddress | null;
  /** A mesa escolhida e o progresso do lancamento (W4); o balcao nunca le. */
  table: MesaDraft | null;
  lines: Line[];
  note: string;
  when: { kind: "asap" };
  payment: Payment;
  /**
   * Desconto, taxa, servico e acrescimo (Ajustes, 10/11/2026). Opcional: o
   * rascunho guardado antes dos Ajustes volta sem eles (nenhum ajuste).
   */
  adjust?: Adjustments;
  /** Montagens guardadas (opcional: o rascunho de antes volta sem nenhuma). */
  held?: HeldBuild[];
  submit: Submit;
  created: Created | null;
};

export const EMPTY_PAYMENT: Payment = Object.freeze({
  mode: "depois",
  method: null,
  cardKind: null,
  cashCents: null,
  editing: true,
}) as Payment;

export const MAX_LINE_QTY = 100;
/** O servidor recusa nome acima de 120 e sacola acima de 50 linhas (58). */
export const MAX_NAME = 120;
export const MAX_LINES = 50;

/** Os campos do endereco vazio (o mesmo de `entrega.ts`, sem importar valor). */
const EMPTY_ADDRESS_SHAPE = {
  query: "",
  place: null,
  number: "",
  noNumber: false,
  complement: "",
  reference: "",
  pin: null,
  approxOk: false,
  confirmed: false,
  tried: false,
  quote: null,
  force: false,
  reason: "",
};

export function randomKey(): string {
  const cryptoImpl = globalThis.crypto;
  if (cryptoImpl && typeof cryptoImpl.randomUUID === "function") {
    return cryptoImpl.randomUUID();
  }
  const bytes = new Uint8Array(16);
  cryptoImpl?.getRandomValues?.(bytes);
  if (!bytes.some(Boolean)) {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newDraft(input: {
  owner: Owner;
  channel: Channel;
  brandId: string | null;
  now?: number;
  key?: string;
}): Draft {
  const now = input.now ?? Date.now();
  return {
    v: 1,
    key: input.key ?? randomKey(),
    born: now,
    savedAt: now,
    owner: { ...input.owner },
    channel: input.channel,
    brandId: input.channel === "mesa" ? null : input.brandId,
    brandAuto: false,
    customer: { phone: "", name: "", customerId: null },
    address: null,
    table: null,
    lines: [],
    note: "",
    when: { kind: "asap" },
    payment: { ...EMPTY_PAYMENT },
    submit: { state: "idle", tries: 0 },
    created: null,
  };
}

/** Assinatura da linha: produto + escolhas ordenadas + observacao. */
export function lineSignature(line: Pick<Line, "productId" | "modifiers" | "note">) {
  const parts = line.modifiers
    .filter((choice) => choice.quantity > 0)
    .map((choice) => `${choice.modifierId}x${choice.quantity}`)
    .sort();
  return JSON.stringify([line.productId, parts, line.note.trim()]);
}

export const clampQty = (qty: number) =>
  Math.max(1, Math.min(MAX_LINE_QTY, Math.trunc(qty) || 1));

/**
 * Linhas que ja estao no servidor (no rascunho da mesa ou ja na cozinha): nao
 * mudam mais por aqui, nem ganham marca de "ruim" (o servidor ja as aceitou).
 */
export function sentKeys(draft: Pick<Draft, "table">): ReadonlySet<string> {
  return new Set([...(draft.table?.progress.sent ?? []), ...(draft.table?.progress.launched ?? [])]);
}

/** As linhas ja no servidor perdem a marca de "ruim" (rascunho gravado com ela). */
function withoutBadOnSent(draft: Draft): Draft {
  const sent = sentKeys(draft);
  if (!sent.size || !draft.lines.some((line) => line.bad && sent.has(line.key))) return draft;
  return { ...draft, lines: draft.lines.map((line) => (line.bad && sent.has(line.key) ? { ...line, bad: null } : line)) };
}

/**
 * O rascunho esta congelado: o envio saiu e a resposta nao voltou (ou ja
 * criou). Nada que mude o corpo do pedido pode acontecer: tentar de novo
 * precisa reenviar EXATAMENTE o mesmo corpo com a mesma chave.
 */
export function isFrozen(draft: Draft) {
  return (
    draft.submit.state === "sending" ||
    draft.submit.state === "unknown" ||
    draft.submit.state === "ok" ||
    draft.submit.state === "elsewhere" ||
    draft.created !== null
  );
}

/** O corpo congelado deste envio, se o rascunho esta congelado e o tem. */
export function frozenSent<K extends SentBody["kind"]>(draft: Draft, kind: K): Extract<SentBody, { kind: K }> | null {
  const sent = draft.submit.sent;
  if (!isFrozen(draft) || !sent || sent.kind !== kind) return null;
  const body = sent.body as { items?: unknown } | null | undefined;
  return body && Array.isArray(body.items) ? (sent as Extract<SentBody, { kind: K }>) : null;
}

export type DraftAction =
  | { type: "load"; draft: Draft }
  | { type: "channel"; channel: Channel }
  | { type: "brand"; brandId: string | null; auto?: boolean }
  | { type: "customer"; patch: Partial<Draft["customer"]> }
  | { type: "address"; patch: Partial<DeliveryAddress> }
  | { type: "table"; table: MesaDraft | null }
  | { type: "tablePatch"; patch: Partial<Omit<MesaDraft, "progress" | "tableId" | "code">> }
  | { type: "progress"; patch: Partial<TableProgress> }
  /** O lancamento da mesa ajusta a mesa no meio do envio (fatos do servidor). */
  | { type: "tableSync"; patch: Partial<Pick<MesaDraft, "together" | "reopen">> }
  | { type: "note"; note: string }
  | { type: "add"; line: Line }
  | { type: "replace"; key: string; line: Line }
  | { type: "qty"; key: string; delta: number }
  | { type: "remove"; key: string }
  | { type: "insert"; line: Line; index: number }
  | { type: "lines"; lines: Line[] }
  | { type: "acceptPrice"; key: string }
  | { type: "payment"; patch: Partial<Payment> }
  | { type: "adjust"; patch: Partial<Adjustments> }
  | { type: "submit"; submit: Submit }
  | { type: "created"; created: Created | null }
  | { type: "mark"; problems: Record<string, LineProblem | null> }
  /** Guarda (ou devolve no lugar, com o Desfazer) uma montagem. */
  | { type: "hold"; build: HeldBuild; index?: number }
  | { type: "unhold"; key: string };

/** Linhas mudaram: a recusa anterior deixa de valer quando nada mais e ruim. */
function afterLinesChanged(draft: Draft): Draft {
  if (draft.submit.state !== "refused") return draft;
  if (draft.lines.some((line) => line.bad)) return draft;
  return { ...draft, submit: { state: "idle", tries: draft.submit.tries } };
}

/**
 * Soma a linha ao rascunho. Linha com a mesma assinatura soma quantidade (e
 * a chave dela continua a mesma); senao entra no fim.
 */
export function addLine(draft: Draft, line: Line): { draft: Draft; key: string; full?: boolean } {
  const signature = lineSignature(line);
  const existing = draft.lines.find(
    (candidate) => candidate.key !== line.key && lineSignature(candidate) === signature,
  );
  if (existing) {
    return {
      key: existing.key,
      draft: {
        ...draft,
        lines: draft.lines.map((candidate) =>
          candidate.key === existing.key
            ? { ...candidate, qty: clampQty(candidate.qty + line.qty) }
            : candidate,
        ),
      },
    };
  }
  if (draft.lines.length >= MAX_LINES) return { key: line.key, draft, full: true };
  return {
    key: line.key,
    draft: { ...draft, lines: [...draft.lines, { ...line, qty: clampQty(line.qty) }] },
  };
}

export function reduceDraft(draft: Draft, action: DraftAction): Draft {
  const frozen = isFrozen(draft);
  switch (action.type) {
    case "load":
      return withoutBadOnSent(action.draft);
    case "channel": {
      if (frozen || draft.channel === action.channel) return draft;
      // Nada se perde: a marca so fica de fora enquanto o canal for Mesa.
      const resetSubmit =
        draft.submit.state === "refused"
          ? { state: "idle" as const, tries: draft.submit.tries }
          : draft.submit;
      return { ...draft, channel: action.channel, submit: resetSubmit };
    }
    case "brand":
      if (frozen) return draft;
      return { ...draft, brandId: action.brandId, brandAuto: Boolean(action.auto) };
    case "customer":
      if (frozen) return draft;
      return {
        ...draft,
        customer: {
          ...draft.customer,
          ...action.patch,
          ...(action.patch.name !== undefined ? { name: action.patch.name.slice(0, MAX_NAME) } : {}),
        },
      };
    case "address": {
      if (frozen) return draft;
      const base = draft.address ?? null;
      return { ...draft, address: { ...(base ?? EMPTY_ADDRESS_SHAPE), ...action.patch } as DeliveryAddress };
    }
    case "table":
      if (frozen) return draft;
      return { ...draft, table: action.table };
    case "tablePatch":
      if (frozen || !draft.table) return draft;
      return { ...draft, table: { ...draft.table, ...action.patch } };
    case "progress":
      // O servidor ja fez o passo: grava mesmo durante o envio (e o que
      // permite retomar sem repetir).
      if (!draft.table) return draft;
      return {
        ...draft,
        table: { ...draft.table, progress: { ...draft.table.progress, ...action.patch } },
      };
    case "tableSync":
      // Fatos do lancamento (o rascunho alheio foi embora, a conta foi pedida
      // de novo): valem mesmo com o rascunho congelado, como o progresso.
      if (!draft.table) return draft;
      return { ...draft, table: { ...draft.table, ...action.patch } };
    case "hold": {
      if (frozen) return draft;
      // A mesma chave (a retomada que mudou) fica no MESMO lugar da lista.
      const was = (draft.held ?? []).findIndex((item) => item.key === action.build.key);
      const held = (draft.held ?? []).filter((item) => item.key !== action.build.key);
      held.splice(Math.max(0, Math.min(action.index ?? (was >= 0 ? was : held.length), held.length)), 0, action.build);
      return { ...draft, held };
    }
    case "unhold": {
      const held = (draft.held ?? []).filter((item) => item.key !== action.key);
      if (held.length === (draft.held ?? []).length) return draft;
      return { ...draft, held };
    }
    case "note":
      if (frozen) return draft;
      return { ...draft, note: action.note.slice(0, 300) };
    case "add":
      if (frozen) return draft;
      return afterLinesChanged(addLine(draft, action.line).draft);
    case "replace": {
      if (frozen || sentKeys(draft).has(action.key)) return draft;
      const index = draft.lines.findIndex((line) => line.key === action.key);
      const lines =
        index < 0
          ? [...draft.lines, action.line]
          : draft.lines.map((line) => (line.key === action.key ? action.line : line));
      return afterLinesChanged({ ...draft, lines });
    }
    case "qty": {
      if (frozen || sentKeys(draft).has(action.key)) return draft;
      return {
        ...draft,
        lines: draft.lines.map((line) =>
          line.key === action.key ? { ...line, qty: clampQty(line.qty + action.delta) } : line,
        ),
      };
    }
    case "remove":
      if (frozen || sentKeys(draft).has(action.key)) return draft;
      return afterLinesChanged({
        ...draft,
        lines: draft.lines.filter((line) => line.key !== action.key),
      });
    case "insert": {
      if (frozen) return draft;
      if (draft.lines.some((line) => line.key === action.line.key)) return draft;
      const lines = [...draft.lines];
      lines.splice(Math.max(0, Math.min(action.index, lines.length)), 0, action.line);
      return { ...draft, lines };
    }
    case "lines": {
      if (frozen) return draft;
      // O que ja entrou na mesa fica (esvaziar a sacola nao tira da conta).
      const sent = sentKeys(draft);
      const kept = draft.lines.filter((line) => sent.has(line.key) && !action.lines.some((next) => next.key === line.key));
      return afterLinesChanged({ ...draft, lines: [...kept, ...action.lines] });
    }
    case "acceptPrice":
      // A linha ja no servidor tem o preco que o servidor gravou: nada a aceitar.
      if (frozen || sentKeys(draft).has(action.key)) return draft;
      return afterLinesChanged({
        ...draft,
        lines: draft.lines.map((line) =>
          line.key === action.key && line.bad?.kind === "price"
            ? {
                ...line,
                unitCents: line.bad.toCents ?? line.unitCents,
                baseCents: line.baseCents + ((line.bad.toCents ?? line.unitCents) - line.unitCents),
                bad: null,
              }
            : line,
        ),
      });
    case "payment": {
      // Depois de criado, so a forma de RECEBER muda; o corpo do pedido nao.
      if (draft.submit.state === "sending" || draft.submit.state === "unknown") return draft;
      if (draft.submit.state === "ok" || draft.submit.state === "elsewhere") return draft;
      return { ...draft, payment: { ...draft.payment, ...action.patch } };
    }
    case "adjust": {
      // Os ajustes mudam o corpo do pedido: depois de criado ou no meio do
      // envio, nada muda (a mesma chave reenvia o mesmo corpo).
      if (draft.created || draft.submit.state === "sending" || draft.submit.state === "unknown") return draft;
      if (draft.submit.state === "ok" || draft.submit.state === "elsewhere") return draft;
      const adjust = { discount: null, fee: null, service: null, surcharge: null, ...draft.adjust, ...action.patch };
      return { ...draft, adjust };
    }
    case "submit":
      return { ...draft, submit: action.submit };
    case "created":
      return { ...draft, created: action.created };
    case "mark": {
      // A linha que ja esta no servidor nunca vira "ruim": Tirar e Trocar nao
      // a tiram de la, e o envio ficaria preso num conserto impossivel.
      const sent = sentKeys(draft);
      return {
        ...draft,
        lines: draft.lines.map((line) =>
          Object.hasOwn(action.problems, line.key) && !sent.has(line.key)
            ? { ...line, bad: action.problems[line.key] }
            : line,
        ),
      };
    }
    default:
      return draft;
  }
}
