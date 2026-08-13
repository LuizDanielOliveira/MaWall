import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShoppingBag, VolumeX } from "lucide-react";
import {
  api,
  type AwaitingChannelOrder,
  type PublicOrderTicket,
} from "../../lib/api";
import {
  branchDateKey,
  currentBranchDateKey,
  formatCurrency,
  formatDate,
  formatTime,
} from "../../ui/formatters";
import {
  holdScreenAwake,
  onAlarmState,
  startAlarm,
  stopAlarm,
  unlockAudio,
} from "./order-alarm";
import "./storefront-alert.css";

type Props = {
  token: string | null;
  /** `order.view` + `order.create`: quem não pode decidir não deve ser acordado. */
  canReview: boolean;
  /**
   * `order.send_to_kitchen` — aceitar pedido de canal externo promove o pedido
   * e abre comanda, então exige a mesma permissão de mandar para a cozinha.
   *
   * Separado de `canReview` porque as duas origens não custam a mesma coisa:
   * quem tem permissão para o link mas não para o canal veria a chamada do
   * iFood tocar e o botão falhar. Acordar alguém para uma decisão que ele não
   * pode tomar é pior do que não acordar.
   */
  canAcceptChannel: boolean;
  onOpenInbox: () => void;
};

const money = formatCurrency;

/**
 * Só o primeiro nome.
 *
 * A chamada ocupa a tela inteira do tablet do balcão — ela é MAIS visível para
 * o salão do que a faixa que existia antes, não menos. O primeiro nome basta
 * para chamar o cliente e casar com o pedido na retirada; o nome completo, o
 * telefone e o endereço continuam na caixa de entrada, atrás de permissão.
 */
function callerName(fullName: string) {
  return fullName.trim().split(/\s+/)[0] ?? fullName;
}

/**
 * Marca do iFood na chamada.
 *
 * Existe por um motivo operacional, não decorativo: pedido do link e pedido do
 * marketplace têm consequências diferentes — o do iFood já foi pago no
 * aplicativo, tem prazo do parceiro correndo e cancela sozinho se ninguém
 * aceitar. Quem atende precisa saber qual é ANTES de ler qualquer texto, e cor
 * e forma chegam antes de palavra.
 *
 * Wordmark em texto, não imagem: a página é servida offline no tablet do balcão
 * e um arquivo externo seria mais uma coisa para faltar.
 */
function IfoodMark() {
  return (
    <span className="sfr__mark-ifood" aria-hidden="true">
      iFood
    </span>
  );
}

/**
 * A chamada, normalizada.
 *
 * As duas origens chegam por endpoints diferentes, com formatos diferentes e
 * ações de aceite diferentes. Normalizar aqui é o que permite UMA campainha:
 * duas telas concorrendo pela camada de topo dariam duas chamadas simultâneas
 * para o mesmo operador, e a segunda cobriria a primeira.
 */
type IncomingCall = {
  id: string;
  source: "PUBLIC_LINK" | "IFOOD";
  customerName: string;
  totalCents: number;
  createdAt: string;
  note: string | null;
  lines: Array<{ key: string; quantity: number; name: string }>;
  /**
   * Hora combinada com o cliente, quando o pedido é AGENDADO. Null = imediato.
   *
   * A chamada ocupa a tela inteira e some assim que alguém aceita: era a
   * ÚNICA superfície que o operador via, e ela mostrava um agendado de amanhã
   * às 20h com o mesmo cronômetro mm:ss de um pedido imediato. Quem atende
   * tratava como imediato — aceitava e mandava produzir.
   */
  scheduledTo: string | null;
};

/** `"canal:abc"` -> `["canal", "abc"]`. O id local pode conter `:`; a origem não. */
function splitCallId(callId: string): [string, string] {
  const at = callId.indexOf(":");
  return [callId.slice(0, at), callId.slice(at + 1)];
}

function fromTicket(ticket: PublicOrderTicket): IncomingCall {
  const lines = ticket.itemsSnapshot ?? [];
  return {
    id: `link:${ticket.id}`,
    source: "PUBLIC_LINK",
    customerName: ticket.customerName,
    totalCents: ticket.totalCents,
    createdAt: ticket.createdAt,
    note: ticket.customerNote ?? null,
    // Link público não agenda: o pedido é sempre para agora.
    scheduledTo: null,
    // Índice na chave: o mesmo produto aparece em DUAS linhas quando o cliente
    // pede observações diferentes, e `productId` repetiria.
    lines: lines.map((line, index) => ({
      key: `${line.productId}:${index}`,
      quantity: line.quantity,
      name: line.name,
    })),
  };
}

function fromChannelOrder(order: AwaitingChannelOrder): IncomingCall {
  return {
    id: `canal:${order.id}`,
    source: order.origin === "IFOOD" ? "IFOOD" : "PUBLIC_LINK",
    // O marketplace nem sempre manda nome; o código do pedido identifica tão
    // bem quanto para chamar na cozinha.
    customerName: order.customerName?.trim() || `Pedido ${order.code ?? ""}`,
    totalCents: order.totalCents,
    createdAt: order.createdAt,
    note: null,
    // AGENDADO viaja para a chamada. Sem isto o campo era descartado aqui e a
    // hora marcada só existia na lista da central e no painel de detalhe —
    // que ninguém abre com a chamada tomando a tela.
    scheduledTo:
      (order.orderTiming ?? "").toUpperCase() === "SCHEDULED"
        ? (order.preparationStartAt ?? order.scheduledTo ?? null)
        : null,
    lines: order.items.map((item) => ({
      key: item.id,
      quantity: item.quantity,
      name: item.product.name,
    })),
  };
}

/**
 * "hoje às 19:30" / "amanhã às 20:00" / "12/08 às 20:00".
 *
 * Dia relativo + hora local comunica mais rápido que uma data completa, e a
 * data explícita volta a partir de depois de amanhã porque "sexta" ambíguo
 * custa um preparo no dia errado.
 */
function scheduleLabel(iso: string, nowMs: number) {
  try {
    const atKey = branchDateKey(iso);
    const todayKey = currentBranchDateKey(new Date(nowMs));
    const tomorrow = new Date(`${todayKey}T12:00:00.000Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowKey = tomorrow.toISOString().slice(0, 10);
    const time = formatTime(iso);
    if (atKey === todayKey) return `hoje às ${time}`;
    if (atKey === tomorrowKey) return `amanhã às ${time}`;
    return `${formatDate(iso)} às ${time}`;
  } catch {
    return null;
  }
}

/** mm:ss — o cliente do outro lado conta em segundos, não em "há pouco". */
function elapsedLabel(fromIso: string, nowMs: number) {
  const seconds = Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Chamada de pedido novo — o link público tocando na operação.
 *
 * A metáfora é um telefone, e ela decide tudo o que está aqui:
 *
 * 1. TOCA POR CIMA DE TUDO. É um `<dialog>` com `showModal()`, o que coloca o
 *    elemento na *top layer* do navegador — acima de qualquer `z-index`,
 *    inclusive dos 9999 que já existem no sistema. Empilhar `z-index` seria uma
 *    corrida que a próxima tela em tela cheia venceria. `Esc` NÃO fecha: uma
 *    chamada se atende ou se recusa, não se dispensa sem querer.
 *
 * 2. QUEM ESTÁ CHAMANDO VEM PRIMEIRO. O nome do cliente é o maior elemento da
 *    tela, como o identificador de chamadas — é o que o operador vai gritar
 *    para a cozinha. O telefone NÃO aparece: este modal fica de frente para o
 *    salão, e a caixa de entrada já mostra o contato para quem tem permissão.
 *
 * 3. ATENDER PARA A CAMPAINHA, MAS NÃO O PEDIDO. Depois de "Aceitar" ou "Ver
 *    pedidos", este bilhete para de tocar para sempre; um bilhete NOVO toca de
 *    novo. Sem isso, ir para a caixa de entrada com três pedidos abertos
 *    deixaria a campainha presa em cima de quem está justamente resolvendo.
 *
 * 4. SOM BLOQUEADO CONTINUA SENDO DITO EM VOZ ALTA. O navegador recusa áudio em
 *    aba sem gesto prévio — exatamente o tablet do balcão, ligado o dia todo.
 *    Um alarme mudo que ninguém sabe que está mudo é pior que nenhum alarme.
 */
export function StorefrontAlert({
  token,
  canReview,
  canAcceptChannel,
  onOpenInbox,
}: Props) {
  const queryClient = useQueryClient();
  const [sound, setSound] = useState({ audible: false, blocked: false });
  const [answered, setAnswered] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const releaseWakeLock = useRef<(() => void) | null>(null);
  const reviewAuthorityRef = useRef(canReview);
  const channelAcceptAuthorityRef = useRef(canAcceptChannel);
  reviewAuthorityRef.current = canReview;
  channelAcceptAuthorityRef.current = canAcceptChannel;

  const { data } = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    // Rede de segurança apenas: o roteador de realtime invalida esta chave em
    // `public_order.*`, então na prática o pedido chega antes deste intervalo.
    refetchInterval: 30_000,
  });

  const { data: channelData } = useQuery({
    queryKey: ["channel-orders", "awaiting", "cursor-v1", "oldest", 100],
    queryFn: () =>
      api.channelOrdersAwaitingCursor(token as string, {
        limit: 100,
        sort: "oldest",
      }),
    enabled: Boolean(token) && canReview && canAcceptChannel,
    // Mesma rede de segurança do link: a materialização emite `order.created`
    // e o roteador de realtime invalida `orders`, mas o marketplace cancela
    // sozinho por decurso de prazo — perder o aviso aqui custa a venda.
    refetchInterval: 30_000,
  });

  // Desligar o observer preserva o cache. A campainha precisa esquecer no
  // mesmo render a origem cuja autoridade foi revogada.
  const storefrontTickets = canReview ? (data ?? []) : [];
  const awaitingChannelOrders =
    canReview && canAcceptChannel ? (channelData?.items ?? []) : [];
  const pending: IncomingCall[] = [
    ...storefrontTickets.map(fromTicket),
    ...awaitingChannelOrders.map(fromChannelOrder),
  ]
    // Mais antigo primeiro: quem espera há mais tempo é quem está mais perto de
    // ser cancelado pelo parceiro.
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const pendingIds = pending.map((call) => call.id).join(",");
  const waiting = pending.filter((call) => !answered.includes(call.id));
  const current = waiting[0] ?? null;
  const pendingTotal =
    storefrontTickets.length +
    (canReview && canAcceptChannel
      ? (channelData?.summary.total ?? awaitingChannelOrders.length)
      : 0);
  const answeredPending = pending.filter((call) =>
    answered.includes(call.id),
  ).length;
  const queued = Math.max(
    0,
    pendingTotal - answeredPending - (current ? 1 : 0),
  );

  // Poda: lembrar de bilhete que já saiu da fila só faria a lista crescer sem
  // fim numa tela que fica aberta o dia inteiro.
  useEffect(() => {
    const alive = new Set(pendingIds ? pendingIds.split(",") : []);
    setAnswered((previous) => {
      const next = previous.filter((id) => alive.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [pendingIds]);

  useEffect(() => onAlarmState(setSound), []);

  // Desmontar com a campainha tocando (logout, troca de rota) deixaria o
  // `setInterval` do alarme vivo sem nenhuma tela capaz de pará-lo: som sem
  // origem visível até fechar a aba. Efeito próprio, sem dependências, porque
  // isto precisa rodar SÓ no desmonte — no efeito abaixo ele cortaria o toque
  // a cada troca de bilhete.
  useEffect(() => () => stopAlarm(), []);

  // Qualquer gesto do usuário serve para destravar o áudio, e tentamos a cada
  // um: a permissão não é vitalícia e o navegador não avisa quando cai.
  useEffect(() => {
    const unlock = () => void unlockAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const ringingId = current?.id ?? null;

  useEffect(() => {
    if (!ringingId) {
      stopAlarm();
      releaseWakeLock.current?.();
      releaseWakeLock.current = null;
      return;
    }
    startAlarm();
    void holdScreenAwake().then((release) => {
      releaseWakeLock.current = release;
    });
    return () => {
      releaseWakeLock.current?.();
      releaseWakeLock.current = null;
    };
  }, [ringingId]);

  useEffect(() => {
    if (!ringingId) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [ringingId]);

  // O título da aba é o único canal que alcança quem está em OUTRA aba — e
  // funciona mesmo com o som bloqueado.
  useEffect(() => {
    if (waiting.length === 0) return;
    const original = document.title;
    let on = false;
    const timer = setInterval(() => {
      on = !on;
      document.title = on ? `(${waiting.length}) PEDIDO NOVO` : original;
    }, 1_000);
    return () => {
      clearInterval(timer);
      document.title = original;
    };
  }, [waiting.length]);

  // Uma mutação para as duas origens: o id normalizado carrega de onde veio,
  // então quem chama não precisa saber qual endpoint usar — e não há como
  // aceitar um pedido de canal pela rota do link, que falharia em silêncio.
  const accept = useMutation({
    // Retorno descartado: as duas rotas devolvem formatos diferentes e a
    // chamada não usa nenhum deles — o que importa é ter dado certo.
    mutationFn: async (callId: string): Promise<void> => {
      if (!token || !reviewAuthorityRef.current) {
        throw new Error("FORBIDDEN");
      }
      const [origem, realId] = splitCallId(callId);
      if (origem === "canal") {
        if (!channelAcceptAuthorityRef.current) throw new Error("FORBIDDEN");
        await api.acceptChannelOrder(token, realId);
        return;
      }
      await api.storefront.accept(token, realId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["channel-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  /** Silencia TUDO o que está na fila agora — não só o bilhete visível. */
  const answerAll = useCallback(() => {
    setAnswered((previous) => [...previous, ...waiting.map((call) => call.id)]);
  }, [waiting]);

  const openInbox = useCallback(() => {
    void unlockAudio();
    answerAll();
    onOpenInbox();
  }, [answerAll, onOpenInbox]);

  // A campainha nasce aberta: `showModal` no ref de montagem entra na top layer
  // no mesmo quadro em que o elemento existe, sem um piscar em que ele está no
  // fluxo normal e ainda coberto pelo resto da tela.
  const mountDialog = useCallback((node: HTMLDialogElement | null) => {
    if (node && !node.open) node.showModal();
  }, []);

  if (!canReview || !current) return null;

  const lines = current.lines;
  const shown = lines.slice(0, 3);
  const hidden = lines.length - shown.length;
  const isIfood = current.source === "IFOOD";
  const schedule = current.scheduledTo
    ? scheduleLabel(current.scheduledTo, now)
    : null;

  return createPortal(
    <dialog
      ref={mountDialog}
      className={`sfr ${sound.blocked ? "sfr--muted" : ""} ${
        isIfood ? "sfr--ifood" : ""
      }`}
      // TODOS os tokens `--ros-*` vivem sob `[data-ui-version="2"]`, nunca em
      // `:root`. Portal vai para o `body`, fora da árvore que carrega esse
      // atributo — sem repeti-lo aqui, cada `var(--ros-*)` deste arquivo
      // resolveria para nada e a chamada apareceria sem estilo nenhum. É a
      // mesma dupla de atributos que os outros modais em portal declaram.
      data-ui-version="2"
      data-ui-scope="portal"
      aria-labelledby="sfr-title"
      // Um pedido esperando não se dispensa com a tecla que fecha qualquer
      // outra coisa. Sai por decisão, e a decisão está nos botões.
      onCancel={(event) => event.preventDefault()}
    >
      <div className="sfr__card">
        <div className="sfr__halo" aria-hidden="true">
          <span className="sfr__ring" />
          <span className="sfr__ring sfr__ring--late" />
          <span className="sfr__avatar">
            {/* Som bloqueado ganha do resto: um alarme mudo que ninguém sabe
                que está mudo é o pior estado possível, e o ícone é o único
                aviso que sobra. */}
            {sound.blocked ? (
              <VolumeX size={30} />
            ) : isIfood ? (
              <IfoodMark />
            ) : (
              <ShoppingBag size={30} />
            )}
          </span>
        </div>

        <p className="sfr__kicker" id="sfr-title">
          {isIfood ? "Pedido novo do iFood" : "Pedido novo pelo link"}
        </p>
        <h2 className="sfr__who">{callerName(current.customerName)}</h2>

        <p className="sfr__amount">
          {money(current.totalCents)}
          <span className="sfr__amount-sub">
            {lines.length === 1 ? " · 1 item" : ` · ${lines.length} itens`}
          </span>
        </p>

        <ul className="sfr__lines">
          {/* Índice como chave: o mesmo produto aparece em DUAS linhas quando o
              cliente pede observações diferentes, e `productId` repetiria. */}
          {shown.map((line) => (
            <li key={line.key}>
              <span className="sfr__qty">{line.quantity}×</span>
              {line.name}
            </li>
          ))}
          {hidden > 0 ? <li className="sfr__more">e mais {hidden}</li> : null}
        </ul>

        {current.note ? <p className="sfr__note">“{current.note}”</p> : null}

        {/* AGENDADO vem ANTES do cronômetro e com destaque próprio: sem a
            faixa, o mm:ss subindo é lido como "está atrasando" e alguém manda
            produzir um pedido prometido para amanhã. */}
        {schedule ? (
          <p className="sfr__scheduled" role="status">
            AGENDADO · entrega {schedule}
          </p>
        ) : null}

        <p className="sfr__timer">
          {schedule ? "na fila há " : "esperando há "}
          <strong>{elapsedLabel(current.createdAt, now)}</strong>
          {queued > 0 ? (
            <span className="sfr__queued">+{queued} na fila</span>
          ) : null}
        </p>

        {sound.blocked ? (
          <p className="sfr__blocked">
            O navegador bloqueou o som. Toque na tela para liberar.
          </p>
        ) : null}

        {/* Comparar com `variables` amarra o erro ao bilhete que falhou. Sem
            isso a falha de um pedido ficaria pendurada na tela do PRÓXIMO, que
            ainda nem foi tentado — e o operador recusaria um pedido bom. */}
        {accept.isError && accept.variables === current.id ? (
          <p className="sfr__error" role="status">
            Não consegui aceitar. Abra os pedidos e tente por lá.
          </p>
        ) : null}

        <div className="sfr__actions">
          <button
            type="button"
            className="sfr__btn sfr__btn--ghost"
            onClick={openInbox}
          >
            Ver pedidos
          </button>
          <button
            type="button"
            className="sfr__btn sfr__btn--accept"
            disabled={accept.isPending}
            onClick={() => accept.mutate(current.id)}
          >
            {accept.isPending ? "Aceitando…" : "Aceitar"}
          </button>
        </div>

        <p className="sfr__hint">
          Para recusar, abra os pedidos — o motivo é obrigatório.
        </p>
      </div>
    </dialog>,
    document.body,
  );
}
