import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
import {
  sectionAllowsAction,
  sectionAllowsQuery,
} from "../../lib/section-access.js";
import { formatTime } from "../../ui/formatters";
import { OrdersDisclosure } from "../../components/orders/OrdersDisclosure";
import { adminOpenState } from "../../lib/storefront-availability";

/**
 * As tres pausas que a operacao usa de verdade.
 *
 * Numeros redondos e curtos porque a pausa de emergencia e um gesto de
 * segundos: quem esta afogando nao digita minutos num campo. O teto do DTO e
 * 480 min: acima disso nao e pausa, e excecao por data, e essa mora em
 * Configuracoes junto com a grade da semana.
 */
const PAUSE_MINUTES = [15, 30, 60] as const;

type Props = {
  /** `null` enquanto a sessao nao resolveu; a consulta fica desligada. */
  token: string | null;
  canReview: boolean;
};

/**
 * A PILULA DA LOJA: "Recebendo pedidos" ou "Loja pausada ate 20:30".
 *
 * A pausa de emergencia morava na faixa da caixa de entrada do link. Ela sobe
 * para a linha de acoes de Pedidos, ao lado do "Novo pedido": e o estado da
 * LOJA, nao de uma fila. A consulta, a mutacao, a permissao e os textos sao
 * os mesmos de antes.
 *
 * HONESTA: sem a permissao (ou sem loja online) ela nao existe; carregando,
 * nao afirma nada; com erro de leitura, oferece "Pausar loja" sem dizer que a
 * loja esta recebendo. O estado vem do servidor (`pause.until`), nunca de um
 * booleano local.
 */
export function StoreStatusPill({ token, canReview }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [failure, setFailure] = useState<string | null>(null);
  const canPauseRef = useRef(false);
  /**
   * PAUSA DE EMERGENCIA: mesma permissao que o servidor cobra, derivada do
   * manifesto e nao redigitada aqui (`SECTION_ACCESS.orders`,
   * acao `storefront-pause`). `branch.manage` e o que
   * `PUT /v1/storefront/config/pause` exige, entao um gate mais frouxo so
   * produziria um botao que responde 403.
   */
  const canPause = sectionAllowsAction("orders", "storefront-pause", {
    permissions: user?.permissions ?? [],
  });
  canPauseRef.current = canPause;

  /*
   * A consulta so monta com `branch.manage`: sem a permissao ela responderia
   * 403 e encheria a tela de erro por causa de um controle que nem aparece.
   */
  const storeHours = useQuery({
    queryKey: ["storefront-opening-hours"],
    queryFn: () => api.storefront.openingHours(token as string),
    enabled: Boolean(token) && canReview && canPause,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const pausedUntil = storeHours.data?.pause?.until ?? null;
  const pausedReason = storeHours.data?.pause?.reason ?? null;

  /*
   * SEM GRADE, QUEM ABRE A LOJA E O TURNO (Onda 2, 4d). O servidor so aceita
   * pedido de filial sem horario cadastrado com um turno ABERTO
   * (`decideStoreOpen`); a pilula dizia "Recebendo pedidos" com o turno
   * fechado. Le o turno pela MESMA chave do chip do cabecalho
   * (`["shift-current"]`, invalidada pelo realtime): com o chip montado, nenhuma
   * requisicao a mais. Sem `shift.view`, nao consulta e nao afirma.
   */
  const hours = storeHours.data;
  const scheduleCashier =
    Boolean(hours) &&
    !pausedUntil &&
    (!Array.isArray(hours?.windows) ||
      adminOpenState(hours!, new Date()).kind === "cashier");
  const canViewShift = sectionAllowsQuery("orders", "shift-current", {
    permissions: user?.permissions ?? [],
  });
  const shift = useQuery({
    queryKey: ["shift-current"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token) && canReview && canPause && canViewShift && scheduleCashier,
    // Sem refetchInterval, como o chip: o realtime ja invalida a chave.
    retry: false,
  });
  const shiftOpen =
    canViewShift && shift.data?.shift?.status === "OPEN";

  const pause = useMutation({
    mutationFn: (minutes: number) => {
      // A autoridade e reconferida no instante da chamada, e nao so quando a
      // tela foi desenhada.
      if (!token || !canPauseRef.current) throw new Error("FORBIDDEN");
      return api.storefront.pause(
        token,
        minutes,
        minutes > 0 ? t("orders.storefrontInbox.pauseReason") : undefined,
      );
    },
    onSuccess: (fresh) => {
      setFailure(null);
      // O servidor devolveu o retrato inteiro: grava-lo direto evita a janela
      // em que a tela mostra o estado antigo esperando o refetch.
      queryClient.setQueryData(["storefront-opening-hours"], fresh);
      void queryClient.invalidateQueries({
        queryKey: ["storefront-opening-hours"],
      });
    },
    onError: () => setFailure(t("orders.storefrontInbox.pauseFailed")),
  });

  if (!token || !canReview || !canPause) return null;
  if (!storeHours.data && !storeHours.isError) return null;

  /*
   * FECHADA POR HORARIO NAO E "RECEBENDO" (retoque R6). A pausa nao e a unica
   * razao para a loja nao receber: fora das faixas da grade ela esta fechada.
   * O catalogo nucleo nao tem frase de "fechada", entao a pilula nao afirma
   * estado: oferece a pausa, como no erro de leitura, com o ponto neutro.
   */
  const closedBySchedule =
    Boolean(hours) &&
    !pausedUntil &&
    Array.isArray(hours?.windows) &&
    adminOpenState(hours!, new Date()).kind === "closed";
  // Sem grade e sem turno aberto (ou sem poder ver o turno, ou lendo ainda):
  // o mesmo estado neutro do fechado por horario.
  const closedByShift = scheduleCashier && !shiftOpen;
  const known =
    Boolean(storeHours.data) && !closedBySchedule && !closedByShift;
  const label = !known
    ? t("orders.storefrontInbox.pauseAction")
    : pausedUntil
      ? t("orders.storefrontInbox.paused", { time: formatTime(pausedUntil) })
      : t("orders.storefrontInbox.receiving");
  const state = !known ? "unknown" : pausedUntil ? "paused" : "receiving";

  return (
    <OrdersDisclosure
      className="orders-store"
      label={
        <>
          <i className="orders-store-dot" data-state={state} aria-hidden="true" />
          <span className="orders-store-label">{label}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </>
      }
    >
      {canPause ? (
        <div className="orders-store-body">
          {pausedUntil ? (
            <>
              <strong className="orders-store-title" role="status">
                {t("orders.storefrontInbox.paused", {
                  time: formatTime(pausedUntil),
                })}
              </strong>
              {pausedReason ? (
                <p className="orders-store-text">
                  {t("orders.storefrontInbox.pausedReason", {
                    reason: pausedReason,
                  })}
                </p>
              ) : null}
              <button
                type="button"
                className="orders-store-option is-resume"
                disabled={pause.isPending}
                onClick={() => {
                  setFailure(null);
                  pause.mutate(0);
                }}
              >
                {pause.isPending
                  ? t("orders.storefrontInbox.pauseBusy")
                  : t("orders.storefrontInbox.resume")}
              </button>
            </>
          ) : (
            <>
              <strong className="orders-store-title">
                {t("orders.storefrontInbox.pauseAction")}
              </strong>
              <p className="orders-store-text">
                {t("orders.storefrontInbox.pauseTitle")}
              </p>
              <div className="orders-store-options">
                {PAUSE_MINUTES.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className="orders-store-option"
                    disabled={pause.isPending}
                    onClick={() => pause.mutate(minutes)}
                  >
                    {t("orders.storefrontInbox.pauseFor", { minutes })}
                  </button>
                ))}
              </div>
            </>
          )}
          {failure ? (
            <p className="orders-store-failure" role="alert">
              {failure}
            </p>
          ) : null}
        </div>
      ) : null}
    </OrdersDisclosure>
  );
}
