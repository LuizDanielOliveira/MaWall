import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShoppingBag, VolumeX } from "lucide-react";
import { api, type PublicOrderTicket } from "../../lib/api";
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
  onOpenInbox: () => void;
};

function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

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
export function StorefrontAlert({ token, canReview, onOpenInbox }: Props) {
  const queryClient = useQueryClient();
  const [sound, setSound] = useState({ audible: false, blocked: false });
  const [answered, setAnswered] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const releaseWakeLock = useRef<(() => void) | null>(null);

  const { data } = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    // Rede de segurança apenas: o roteador de realtime invalida esta chave em
    // `public_order.*`, então na prática o pedido chega antes deste intervalo.
    refetchInterval: 30_000,
  });

  const pending: PublicOrderTicket[] = data ?? [];
  const pendingIds = pending.map((ticket) => ticket.id).join(",");
  const waiting = pending.filter((ticket) => !answered.includes(ticket.id));
  const current = waiting[0] ?? null;
  const queued = waiting.length - 1;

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

  const accept = useMutation({
    mutationFn: (ticketId: string) =>
      api.storefront.accept(token as string, ticketId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });

  /** Silencia TUDO o que está na fila agora — não só o bilhete visível. */
  const answerAll = useCallback(() => {
    setAnswered((previous) => [
      ...previous,
      ...waiting.map((ticket) => ticket.id),
    ]);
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

  const lines = current.itemsSnapshot ?? [];
  const shown = lines.slice(0, 3);
  const hidden = lines.length - shown.length;

  return createPortal(
    <dialog
      ref={mountDialog}
      className={`sfr ${sound.blocked ? "sfr--muted" : ""}`}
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
            {sound.blocked ? <VolumeX size={30} /> : <ShoppingBag size={30} />}
          </span>
        </div>

        <p className="sfr__kicker" id="sfr-title">
          Pedido novo pelo link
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
          {shown.map((line, index) => (
            <li key={`${line.productId}:${index}`}>
              <span className="sfr__qty">{line.quantity}×</span>
              {line.name}
            </li>
          ))}
          {hidden > 0 ? (
            <li className="sfr__more">e mais {hidden}</li>
          ) : null}
        </ul>

        {current.customerNote ? (
          <p className="sfr__note">“{current.customerNote}”</p>
        ) : null}

        <p className="sfr__timer">
          esperando há <strong>{elapsedLabel(current.createdAt, now)}</strong>
          {queued > 0 ? (
            <span className="sfr__queued">
              +{queued} na fila
            </span>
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
