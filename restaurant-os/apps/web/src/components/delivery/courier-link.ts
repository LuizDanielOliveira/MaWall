import { useMutation } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { api, type CourierLinkIssue } from "../../lib/api";
import { createCourierLinkAttempts } from "./courier-link-attempt.js";
import { whatsAppNoticeHref } from "./customer-notice.js";

/**
 * MANDAR O LINK DO ENTREGADOR PELO WHATSAPP — a fase 1 combinada com o dono.
 *
 * O sistema NAO envia nada, pela mesma razao de "Avisar cliente": nao ha
 * credencial de mensageria neste produto, e um botao que finge enviar e pior
 * que a ausencia do botao. Aqui ele monta o `wa.me` e abre o WhatsApp DO
 * OPERADOR com a mensagem que o SERVIDOR preparou — filial, paradas em ordem e
 * o link na ultima linha. A mensagem nao e remontada na tela: ela viaja pronta
 * justamente para que o que o motoboy le seja o que o servidor escreveu.
 *
 * `POST /delivery/couriers/:id/link` e a UNICA resposta em que o token cru
 * sai. Por isso o resultado fica guardado por entregador enquanto o dialogo
 * vive: sem ele nao ha "Copiar link" — o estado do link (`GET`) nunca carrega
 * o token, e inventar uma URL a partir do que a tela sabe seria inventar uma
 * credencial.
 */
export type CourierLinkTarget = {
  id: string;
  name: string;
  phone: string | null;
};

export function useCourierLinkSender({
  token,
  onError,
}: {
  token: string;
  onError: (error: unknown) => void;
}) {
  const [issued, setIssued] = useState<Record<string, CourierLinkIssue>>({});
  /**
   * O ENTREGADOR CUJA JANELA O NAVEGADOR BLOQUEOU.
   *
   * `window.open` depois de uma resposta de rede perde o gesto do operador em
   * alguns navegadores e volta `null`. O link ja foi emitido — engolir isso
   * deixaria o operador achando que mandou. Com o id marcado, quem chama
   * mostra o `wa.me` como ancora para o toque seguinte.
   */
  const [blockedId, setBlockedId] = useState<string | null>(null);
  /**
   * A TENTATIVA ABERTA DE CADA ENTREGADOR, para a chave de idempotencia.
   *
   * Sem chave propria, `apiFetch` sorteia uma nova a cada chamada: o duplo
   * clique e a retentativa depois de um timeout viravam DOIS comandos — dois
   * recibos, dois `sentCount++`, dois `expiresAt`. Aqui a chave e da TENTATIVA
   * (courier-link-attempt.js): ela sobrevive a toda retentativa daquele toque,
   * e so o SUCESSO a troca, porque mandar de novo de proposito e outra
   * intencao e o reenvio tem de contar.
   */
  const attempts = useRef(createCourierLinkAttempts()).current;

  const mutation = useMutation({
    mutationFn: (target: CourierLinkTarget) =>
      api.deliveryCourierLinkIssue(
        token,
        target.id,
        attempts.key("issue", target.id),
      ),
    onSuccess: (data, target) => {
      attempts.settle("issue", target.id);
      setIssued((current) => ({ ...current, [target.id]: data }));
      const href = whatsAppNoticeHref({
        phone: target.phone,
        message: data.message,
      });
      if (!href) return;
      const opened = window.open(href, "_blank", "noopener,noreferrer");
      setBlockedId(opened ? null : target.id);
    },
    onError,
  });

  /** O link daquele entregador deixou de valer (revogado): esqueca o token. */
  const forget = useCallback((courierId: string) => {
    setIssued((current) => {
      if (!(courierId in current)) return current;
      const next = { ...current };
      delete next[courierId];
      return next;
    });
    setBlockedId((current) => (current === courierId ? null : current));
  }, []);

  const { mutate, isPending, variables } = mutation;
  return {
    send: mutate,
    pending: isPending,
    pendingId: isPending ? (variables?.id ?? null) : null,
    issued,
    blockedId,
    forget,
  };
}

/**
 * O `wa.me` de um link JA EMITIDO, ou `null`.
 *
 * `null` tambem quando o telefone nao permite ter certeza de qual e o numero
 * (`normalizeWhatsAppPhone`): mandar o portal de um entregador para um
 * estranho e pior do que nao oferecer o botao.
 */
export function courierLinkWhatsAppHref(
  issue: CourierLinkIssue | undefined,
  phone: string | null,
): string | null {
  if (!issue) return null;
  return whatsAppNoticeHref({ phone, message: issue.message });
}
