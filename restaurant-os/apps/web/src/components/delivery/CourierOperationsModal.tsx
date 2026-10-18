import "./substrate.css";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { operatorErrorMessage } from "../../lib/operator-error";
import { invalidateDeliveryQueries } from "../../realtime/delivery-query-invalidation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bike,
  ImageOff,
  Pencil,
  Plus,
  Power,
  Sparkles,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  api,
  type CourierInput,
  type CourierPayFields,
  type CourierPayModel,
  type CourierPayReason,
  type CourierPayTotal,
  type DeliveryCourier,
} from "../../lib/api";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { CourierLinkCard } from "./CourierLinkActions";
import {
  courierPayFixable,
  courierPayReady,
  courierPayReasonKey,
  courierPayView,
} from "./courier-pay-view.js";
import { useCourierLinkSender } from "./courier-link";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { applyPressOrigin } from "../../ui/press-origin";
import {
  formatCurrency,
  formatDateTime,
  formatTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";

/**
 * Direito do titular ENTREGADOR, atras de uma fronteira lazy.
 *
 * O COMENTARIO ANTERIOR AQUI ESTAVA ERRADO, e comentario que mente e defeito.
 * Ele dizia que `RoutesDeliveries` era "o maior chunk do painel" e operava a
 * menos de 3 KiB do teto de 70 KiB. Medido em 18/09/2026 pelo proprio
 * `pnpm check:web:bundle`: o chunk desta rota tem 32,65 KiB gzip, e quem ocupa
 * a linha "largest lazy route" e o catalogo nucleo pt-BR, com 69,32 KiB de
 * 70 — a folga do teto pertence ao TEXTO, nao a este arquivo.
 *
 * A fronteira lazy continua valendo, pelo motivo certo: o orcamento apertado
 * desta rota e o de TRANSFERENCIA (delivery em 354,03 KiB de 400), e ninguem
 * que abre a central de entregas precisa baixar a tela de direitos do titular
 * antes de abrir a ficha de um entregador.
 */
const CourierPrivacyActions = retryableLazyComponent(() =>
  import("../privacy/PersonalDataActions").then((module) => ({
    default: module.CourierPrivacyActions,
  })),
);

type Tab = "team" | "summary";
type FormState = {
  name: string;
  phone: string;
  vehicle: "MOTO" | "BIKE" | "CAR";
  plate: string;
  document: string;
  notes: string;
  /*
   * O LINK DA FOTO. Texto, e nao arquivo: o dono pediu link, e link nao
   * guarda foto de pessoa nenhuma dentro do sistema.
   */
  photoUrl: string;
  /*
   * PAGAMENTO POR PESSOA.
   *
   * Guardado como TEXTO no formulario, e nao como numero, de proposito: o campo
   * vazio precisa ser distinguivel de zero. "R$ 0,00 por entrega" e uma escolha
   * legitima (o entregador so ganha percentual, por exemplo); "ainda nao
   * preenchi" e outra coisa. Com `number`, as duas viram `0` e o sistema
   * gravaria zero como se fosse decisao.
   */
  payModel: CourierPayModel;
  payFixed: string;
  payPerKm: string;
  payPercent: string;
  payZones: string[];
};

const emptyForm: FormState = {
  name: "",
  phone: "",
  vehicle: "MOTO",
  plate: "",
  document: "",
  notes: "",
  photoUrl: "",
  payModel: "UNSET",
  payFixed: "",
  payPerKm: "",
  payPercent: "",
  payZones: [],
};

const COURIER_PAY_MAX_CENTS = 100_000;

type PercentErrorCode = "EMPTY" | "FORMAT" | "RANGE";
type PercentParse =
  { ok: true; bps: number } | { ok: false; code: PercentErrorCode };

/**
 * Texto "12,5" → 1250 pontos-base. Inteiro, porque dinheiro nao usa float.
 *
 * Devolve o MOTIVO da recusa em vez de um `undefined` mudo. Com `undefined` o
 * ramo PERCENT_OF_FEE simplesmente omitia `payPercentBps` do corpo; o servidor
 * revalidava o percentual VELHO (`input.payPercentBps ?? before.payPercentBps`)
 * e o update passava. A tela dizia "atualizado" e o entregador continuava
 * ganhando os 10% de antes: erro de validacao disfarcado de sucesso.
 */
function parsePercentInput(texto: string): PercentParse {
  const limpo = texto.trim().replace(",", ".");
  if (limpo === "") return { ok: false, code: "EMPTY" };
  const valor = Number(limpo);
  if (!Number.isFinite(valor)) return { ok: false, code: "FORMAT" };
  if (valor < 0 || valor > 100) return { ok: false, code: "RANGE" };
  return { ok: true, bps: Math.round(valor * 100) };
}

function percentErrorKey(code: PercentErrorCode): string {
  if (code === "EMPTY") return "delivery.couriers.pay.percentEmpty";
  if (code === "RANGE") return "delivery.couriers.pay.percentRange";
  return "delivery.couriers.pay.percentFormat";
}

/** Motivo real da falha de carga (por codigo/frase do servidor); nunca "Erro HTTP ... em /path". */
function loadFailureText(
  t: (key: string, values?: Record<string, unknown>) => string,
  error: unknown,
  fallback: string,
): string {
  return operatorErrorMessage(error, t, fallback);
}

const centavosParaTexto = (cents: number | null | undefined) =>
  cents == null ? "" : formatCurrency(cents);

const money = formatCurrency;
// Chaves de traducao por metodo de pagamento (nao avaliadas no import).
const paymentLabelKey: Record<string, string> = {
  CASH: "delivery.payment.cash",
  CREDIT_MACHINE: "delivery.payment.credit",
  DEBIT_MACHINE: "delivery.payment.debit",
  PIX_EXTERNAL: "delivery.payment.pix",
  VOUCHER: "delivery.payment.voucher",
  PREPAID: "delivery.payment.prepaid",
};

function CourierVehicleGlyph({ vehicle }: { vehicle: FormState["vehicle"] }) {
  if (vehicle === "CAR") {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="m7 18 2.4-7.2A2.7 2.7 0 0 1 12 9h8a2.7 2.7 0 0 1 2.6 1.8L25 18" />
        <path d="M5.5 18.5h21v6h-21z" />
        <circle cx="9" cy="25" r="2" />
        <circle cx="23" cy="25" r="2" />
      </svg>
    );
  }
  if (vehicle === "BIKE") {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="8" cy="23" r="5" />
        <circle cx="24" cy="23" r="5" />
        <path d="m8 23 5-10 5 10H8Zm5-10h6l5 10m-8-14h4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="7" cy="23" r="4" />
      <circle cx="25" cy="23" r="4" />
      <path d="m7 23 6-9h6l6 9M13 14l3 9m1-12h5m-3 3 3 4" />
    </svg>
  );
}

type Traduzir = (key: string, values?: Record<string, unknown>) => string;

/**
 * A FRASE DO MOTIVO, no idioma do painel.
 *
 * O servidor manda `codigo` E `motivo`. A frase pt-BR pronta existe para quem
 * NAO tem catalogo — o portal do entregador. Aqui ha catalogo, entao a frase
 * sai dele pelo codigo e traduz junto com o resto da tela. `motivo.motivo` e o
 * ultimo recurso, para um codigo que o servidor ganhou e o catalogo ainda nao:
 * melhor a frase em portugues do que a chave crua no lugar do valor a pagar.
 */
function motivoTexto(t: Traduzir, motivo: CourierPayReason): string {
  const chave = courierPayReasonKey(motivo.codigo);
  return chave ? t(chave, { faixa: motivo.faixa }) : motivo.motivo;
}

/**
 * "A PAGAR" — E O QUE A CELULA IMPRIME QUANDO NAO HA VALOR A IMPRIMIR.
 *
 * O defeito que este componente existe para nao repetir: a celula chamava o
 * MESMO formatador de moeda das vendas, sem nenhuma condicional, sobre um
 * objeto que no estado `nada` nem sequer TEM campo de centavos. Saia "R$ 0,00"
 * — na mesma linha em que "R$ 0,00 diferenca" quer dizer "tudo bateu" e
 * "R$ 0,00 a pagar" queria dizer "ninguem sabe". Dois zeros identicos com
 * sentidos opostos.
 *
 * `courierPayView` e a unica porta: ela devolve `cents: null` quando nao ha
 * numero, e daqui para baixo nao existe caminho que chegue ao formatador sem
 * passar por essa guarda. Com parte calculada e parte pendente o valor sai
 * marcado como PARCIAL, nunca como total fechado.
 *
 * O MOTIVO E TEXTO, e nao `title`. Balaozinho de mouse nao abre no toque, e
 * este painel roda em tablet — o motoboy, que nao pode consertar nada, ja lia
 * a explicacao inteira na tela dele; o dono, o unico que resolve, nao lia.
 */
function CourierPayAmount({
  pay,
  onFix,
}: {
  pay: CourierPayTotal;
  onFix?: () => void;
}) {
  const { t } = useTranslation();
  const view = courierPayView(pay);
  if (!view) return null;
  const frase = view.motivos
    .map((motivo) => motivoTexto(t, motivo))
    .join(" · ");
  return (
    <>
      {view.cents == null ? (
        <span className="rd-pay-unknown">{frase}</span>
      ) : (
        <span className="rd-pay-amount">
          {money(view.cents)}
          {view.estado === "parcial" && (
            <b className="rd-pay-partial">
              {t("delivery.couriers.pay.partial")}
            </b>
          )}
        </span>
      )}
      {view.pendentes > 0 ? (
        <small className="rd-pay-pending">
          {t("delivery.couriers.summary.payPending", {
            count: view.pendentes,
          })}
        </small>
      ) : (
        <small>
          {t("delivery.couriers.summary.payCounted", {
            count: view.calculadas,
          })}
        </small>
      )}
      {view.cents != null && frase !== "" && (
        <small className="rd-pay-reasons">{frase}</small>
      )}
      {/*
        A ACAO SO APARECE PARA O MOTIVO QUE ELA RESOLVE. Rota nao medida e
        filial sem faixas tambem param o calculo, mas nao se consertam na ficha
        da pessoa — um botao que abre um formulario que nao muda nada e pior
        que nenhum botao.
      */}
      {onFix && courierPayFixable(view.motivos) && (
        <button type="button" className="rd-pay-fix" onClick={onFix}>
          {t("delivery.couriers.pay.fixAction")}
        </button>
      )}
    </>
  );
}

export function CourierOperationsModal({
  token,
  initialTab = "team",
  initialCourierId = null,
  canManage,
  canIssueCourierLink = false,
  canViewCashRegisters,
  onClose,
}: {
  token: string;
  initialTab?: Tab;
  /**
   * A ficha que ja nasce aberta. Quem chega aqui pelo "sem telefone" do link
   * do entregador apontou uma pessoa; cair no formulario vazio faria ele
   * procurar de novo o nome que acabou de apontar.
   */
  initialCourierId?: string | null;
  canManage: boolean;
  /** `delivery.dispatch` E a capacidade `COURIER_LINK` ligada pelo dono. */
  canIssueCourierLink?: boolean;
  canViewCashRegisters: boolean;
  onClose: () => void;
}) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>(canManage ? initialTab : "summary");
  const [editing, setEditing] = useState<DeliveryCourier | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const [cashRegisterId, setCashRegisterId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  /* A previa da foto falhou a carregar. Zerado a cada tecla no campo: um link
     corrigido merece nova tentativa sem fechar o cadastro. */
  const [fotoQuebrou, setFotoQuebrou] = useState(false);
  /*
   * A FICHA QUE A MENSAGEM APONTA, quando ela aponta alguma.
   *
   * Toda mensagem nova apaga a acao da anterior: um "definir pagamento"
   * sobrevivendo a um erro de status levaria o operador a uma pendencia que
   * nao e a que ele acabou de ler.
   */
  const [payFixId, setPayFixId] = useState<string | null>(null);
  const aviso = (texto: string | null, fixId: string | null = null) => {
    setMessage(texto);
    setPayFixId(fixId);
  };
  /*
   * O PEDIDO DE "ME LEVE AO PAGAMENTO". O aviso nao serve de nada se o dono
   * precisar procurar de novo, no meio do formulario, o bloco que ele acabou
   * de ser avisado que esta vazio.
   */
  const payModelRef = useRef<HTMLSelectElement>(null);
  const [payFocus, setPayFocus] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  useDialogLifecycle(dialogRef, onClose);
  // ORIGEM (Movimento Brasa): antes do primeiro quadro, o dialogo descobre
  // onde foi o toque que o abriu e escala a partir dali (a folha le
  // `--ros-origin-x/y`; sem toque recente, nasce do centro).
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);

  const couriersQuery = useQuery({
    queryKey: ["delivery", "couriers", "manage"],
    queryFn: () => api.deliveryCouriers(token),
  });
  const cashQuery = useQuery({
    queryKey: ["cash-registers", "courier-summary-options"],
    queryFn: () => api.cashRegisters(token, { page: 1, limit: 50 }),
    enabled: tab === "summary" && canViewCashRegisters,
  });
  const summaryQuery = useQuery({
    queryKey: ["delivery", "couriers", "summary", cashRegisterId || "today"],
    queryFn: () =>
      api.deliveryCourierSummary(
        token,
        cashRegisterId ? { cashRegisterId } : undefined,
      ),
    enabled: tab === "summary",
  });

  const invalidate = () => invalidateDeliveryQueries(queryClient);
  /*
   * O erro de MANDAR O LINK vai para a mesma faixa que o resto do dialogo usa:
   * e onde o operador ja esta olhando, e uma recusa muda (capacidade
   * desligada, entregador desativado) e indistinguivel de "o comando nao
   * chegou".
   */
  const courierLink = useCourierLinkSender({
    token,
    onError: (error) =>
      aviso(
        operatorErrorMessage(error, t, t("delivery.courierLink.issueError")),
      ),
  });
  /* A ficha apontada de fora abre assim que a lista chega. */
  useEffect(() => {
    if (!initialCourierId || editing) return;
    const wanted = couriersQuery.data?.find(
      (courier) => courier.id === initialCourierId,
    );
    if (wanted) setEditing(wanted);
  }, [initialCourierId, couriersQuery.data, editing]);

  const saveMut = useMutation({
    mutationFn: (payload: CourierInput & { name: string }) =>
      editing
        ? api.deliveryUpdateCourier(token, editing.id, payload)
        : api.deliveryCreateCourier(token, payload),
    /*
     * O CADASTRO SEM REGUA DE PAGAMENTO CONTINUA PERMITIDO — e decisao
     * legitima do dono, que as vezes so tem o nome e o telefone da pessoa na
     * hora. O que nao pode e sair daqui com a MESMA frase de um cadastro
     * completo: era o primeiro dos oito avisos que o sistema tinha para dar e
     * nao deu, e a pendencia so aparecia semanas depois, no acerto.
     *
     * Quem responde "tem regua?" e o SERVIDOR, pelo cadastro que ele acabou de
     * gravar — nao o formulario que ainda esta na tela.
     */
    onSuccess: async (saved) => {
      const semRegua = courierPayReady(saved) === false;
      aviso(
        semRegua
          ? t("delivery.couriers.messages.savedNoPay")
          : editing
            ? t("delivery.couriers.messages.updated")
            : t("delivery.couriers.messages.created"),
        semRegua ? saved.id : null,
      );
      setEditing(null);
      setForm(emptyForm);
      await invalidate();
    },
    onError: (error) =>
      aviso(
        operatorErrorMessage(
          error,
          t,
          t("delivery.couriers.messages.saveError"),
        ),
      ),
  });
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: CourierInput }) =>
      api.deliveryUpdateCourier(token, id, body),
    onSuccess: invalidate,
    onError: (error) =>
      aviso(
        operatorErrorMessage(
          error,
          t,
          t("delivery.couriers.messages.updateError"),
        ),
      ),
  });
  const statusMut = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: DeliveryCourier["status"];
    }) => api.deliveryUpdateCourierStatus(token, id, status),
    onSuccess: invalidate,
    onError: (error) =>
      aviso(
        operatorErrorMessage(
          error,
          t,
          t("delivery.couriers.messages.statusError"),
        ),
      ),
  });

  useEffect(() => {
    if (!editing) return;
    setForm({
      name: editing.name,
      phone: editing.phone ?? "",
      vehicle: editing.vehicle as FormState["vehicle"],
      plate: editing.plate ?? "",
      document: editing.document ?? "",
      notes: editing.notes ?? "",
      photoUrl: editing.photoUrl ?? "",
      payModel: editing.payModel ?? "UNSET",
      payFixed: centavosParaTexto(editing.payFixedCents),
      payPerKm: centavosParaTexto(editing.payPerKmCents),
      payPercent:
        editing.payPercentBps == null
          ? ""
          : String(editing.payPercentBps / 100).replace(".", ","),
      payZones: (editing.payZoneCents ?? []).map(centavosParaTexto),
    });
  }, [editing]);

  /*
   * ABRE A FICHA DAQUELA PESSOA, NA ABA DE CADASTRO, NO BLOCO DE PAGAMENTO.
   *
   * O aviso "2 entregas sem valor" nao resolve nada sozinho: quem le esta na
   * aba de resumo, e o campo que falta esta noutra aba, dentro de um
   * formulario com onze campos. `setTab`, `setEditing` e `setPayFocus` caem no
   * mesmo lote de render, e o efeito abaixo encontra o campo ja montado.
   */
  const openPaySetup = (courierId: string | null) => {
    const alvo = courierId
      ? (couriersQuery.data?.find((courier) => courier.id === courierId) ??
        null)
      : null;
    setTab("team");
    if (alvo) setEditing(alvo);
    setPayFocus(true);
  };
  useEffect(() => {
    if (!payFocus) return;
    const campo = payModelRef.current;
    if (!campo) return;
    // Rolar E focar: rolar sozinho deixa a pessoa olhando o campo certo sem o
    // cursor nele, e focar sozinho move a tela sem dizer para onde.
    campo.scrollIntoView({ block: "center", behavior: "smooth" });
    campo.focus();
    setPayFocus(false);
  }, [payFocus]);

  const sessions = useMemo(() => cashQuery.data?.data ?? [], [cashQuery.data]);
  const summary = summaryQuery.data;
  const fixedResult = parseMoneyInput(form.payFixed, {
    minCents: 0,
    maxCents: COURIER_PAY_MAX_CENTS,
  });
  const perKmResult = parseMoneyInput(form.payPerKm, {
    minCents: 0,
    maxCents: COURIER_PAY_MAX_CENTS,
  });
  const percentResult = parsePercentInput(form.payPercent);
  const activePayZones =
    form.payZones.length > 0 ? form.payZones : ["", "", ""];
  const zoneResults = activePayZones.map((value) =>
    parseMoneyInput(value, {
      minCents: 0,
      maxCents: COURIER_PAY_MAX_CENTS,
    }),
  );

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (form.name.trim().length < 2) return;
    /*
     * So viaja o campo do modelo ESCOLHIDO. Mandar os quatro faria o servidor
     * guardar numero de uma forma de pagamento que nao vale — e quem lesse o
     * cadastro depois nao saberia qual deles era o real.
     */
    const pagamento: CourierPayFields = { payModel: form.payModel };
    if (form.payModel === "FIXED_PER_DELIVERY") {
      if (!fixedResult.ok) {
        aviso(t(moneyInputErrorKey(fixedResult.code)));
        return;
      }
      pagamento.payFixedCents = fixedResult.cents;
    } else if (form.payModel === "PER_KM") {
      if (!perKmResult.ok) {
        aviso(t(moneyInputErrorKey(perKmResult.code)));
        return;
      }
      pagamento.payPerKmCents = perKmResult.cents;
    } else if (form.payModel === "PERCENT_OF_FEE") {
      if (!percentResult.ok) {
        aviso(t(percentErrorKey(percentResult.code)));
        return;
      }
      pagamento.payPercentBps = percentResult.bps;
    } else if (form.payModel === "PER_ZONE") {
      const invalidZone = zoneResults.find((result) => !result.ok);
      if (invalidZone && !invalidZone.ok) {
        aviso(t(moneyInputErrorKey(invalidZone.code)));
        return;
      }
      pagamento.payZoneCents = zoneResults.map((result) => {
        if (!result.ok) throw new Error("UNREACHABLE_INVALID_MONEY");
        return result.cents;
      });
    }

    saveMut.mutate({
      name: form.name.trim(),
      phone: form.phone.trim(),
      vehicle: form.vehicle,
      plate: form.plate.trim(),
      document: form.document.trim(),
      notes: form.notes.trim(),
      /* Vazio APAGA a foto no servidor — e a unica forma de tirar um link que
         quebrou. Por isso vai sempre, mesmo em branco. */
      photoUrl: form.photoUrl.trim(),
      ...pagamento,
    });
  }

  if (!portalTarget) return null;
  return createPortal(
    <div
      className="rd-modal-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      role="presentation"
      onMouseDown={onClose}
    >
      <section
        ref={dialogRef}
        className="rd-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="courier-modal-title"
        aria-describedby="courier-modal-description"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="rd-modal-head">
          <div>
            <span id="courier-modal-description">
              {t("delivery.couriers.description")}
            </span>
            <h2 id="courier-modal-title">
              <Bike size={19} /> {t("delivery.couriers.title")}
            </h2>
          </div>
          <button
            aria-label={t("delivery.couriers.closeAria")}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <nav
          className="rd-modal-tabs"
          aria-label={t("delivery.couriers.tabsAria")}
        >
          {canManage && (
            <button
              data-autofocus
              className={tab === "team" ? "is-on" : ""}
              onClick={() => setTab("team")}
            >
              <Bike size={15} /> {t("delivery.couriers.tabTeam")}
            </button>
          )}
          <button
            className={tab === "summary" ? "is-on" : ""}
            onClick={() => setTab("summary")}
          >
            <BarChart3 size={15} /> {t("delivery.couriers.tabSummary")}
          </button>
        </nav>

        <div className="rd-modal-scroll">
          {message && (
            <div className="rd-modal-message" role="status">
              {message}
              {payFixId && canManage && (
                <button
                  type="button"
                  className="rd-modal-message-fix"
                  onClick={() => openPaySetup(payFixId)}
                >
                  {t("delivery.couriers.pay.fixAction")}
                </button>
              )}
            </div>
          )}

          {tab === "team" && canManage ? (
            <div className="rd-team-grid">
              <form className="rd-courier-form" onSubmit={submit}>
                <header>
                  <strong>
                    {editing
                      ? t("delivery.couriers.form.editTitle")
                      : t("delivery.couriers.form.newTitle")}
                  </strong>
                  <span>{t("delivery.couriers.form.subtitle")}</span>
                </header>
                <label>
                  {t("delivery.couriers.form.name")}
                  <input
                    required
                    minLength={2}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
                <div className="rd-form-row">
                  <label>
                    {t("delivery.couriers.form.phone")}
                    <input
                      ref={phoneInputRef}
                      inputMode="tel"
                      value={form.phone}
                      onChange={(e) =>
                        setForm({ ...form, phone: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    {t("delivery.couriers.form.vehicle")}
                    <select
                      value={form.vehicle}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          vehicle: e.target.value as FormState["vehicle"],
                        })
                      }
                    >
                      <option value="MOTO">
                        {t("delivery.couriers.form.vehicleMoto")}
                      </option>
                      <option value="BIKE">
                        {t("delivery.couriers.form.vehicleBike")}
                      </option>
                      <option value="CAR">
                        {t("delivery.couriers.form.vehicleCar")}
                      </option>
                    </select>
                  </label>
                </div>
                <div className="rd-form-row">
                  <label>
                    {t("delivery.couriers.form.plate")}
                    <input
                      maxLength={12}
                      value={form.plate}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          plate: e.target.value.toUpperCase(),
                        })
                      }
                    />
                  </label>
                  <label>
                    {t("delivery.couriers.form.document")}
                    <input
                      maxLength={30}
                      value={form.document}
                      onChange={(e) =>
                        setForm({ ...form, document: e.target.value })
                      }
                    />
                  </label>
                </div>
                <label>
                  {t("delivery.couriers.form.notes")}
                  <textarea
                    maxLength={300}
                    rows={3}
                    value={form.notes}
                    onChange={(e) =>
                      setForm({ ...form, notes: e.target.value })
                    }
                  />
                </label>

                {/*
                  A FOTO, POR LINK.

                  A previa fica ao lado do campo e e o ponto inteiro: um link
                  que nao carrega precisa dizer isso AGORA, enquanto o dono
                  ainda tem o endereco na mao — e nao amanha, quando ele
                  reparar que a ficha daquele entregador continua com duas
                  letras e nao souber se errou o link ou se o recurso nao
                  funciona.
                */}
                <label className="rd-photo-field">
                  {t("delivery.couriers.form.photo")}
                  <span className="rd-photo-row">
                    <input
                      type="url"
                      inputMode="url"
                      maxLength={2048}
                      placeholder={t("delivery.couriers.form.photoHint")}
                      value={form.photoUrl}
                      onChange={(e) => {
                        setFotoQuebrou(false);
                        setForm({ ...form, photoUrl: e.target.value });
                      }}
                    />
                    <span className="rd-photo-preview" aria-hidden="true">
                      {form.photoUrl.trim().startsWith("https://") &&
                      !fotoQuebrou ? (
                        <img
                          src={form.photoUrl.trim()}
                          alt=""
                          /* `referrerPolicy` fecha o vazamento de onde a foto
                             foi pedida: sem isto, o host do link recebe a URL
                             do painel do dono a cada carregamento. */
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          decoding="async"
                          onError={() => setFotoQuebrou(true)}
                        />
                      ) : (
                        <ImageOff size={16} aria-hidden="true" />
                      )}
                    </span>
                  </span>
                  {fotoQuebrou && (
                    <small className="rd-photo-erro">
                      {t("delivery.couriers.form.photoBroken")}
                    </small>
                  )}
                </label>

                {/*
                  COMO ESTA PESSOA GANHA — escolha por entregador.

                  So o campo do modelo escolhido aparece. Mostrar os quatro ao
                  mesmo tempo convidaria a preencher todos, e o cadastro
                  guardaria tres numeros que nao valem — quem lesse depois nao
                  saberia qual era o real.
                */}
                <fieldset className="rd-pay-fieldset">
                  <legend>{t("delivery.couriers.pay.legend")}</legend>

                  <label>
                    {t("delivery.couriers.pay.model")}
                    <select
                      ref={payModelRef}
                      value={form.payModel}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          payModel: e.target.value as CourierPayModel,
                        })
                      }
                    >
                      <option value="UNSET">
                        {t("delivery.couriers.pay.models.unset")}
                      </option>
                      <option value="FIXED_PER_DELIVERY">
                        {t("delivery.couriers.pay.models.fixed")}
                      </option>
                      <option value="PER_KM">
                        {t("delivery.couriers.pay.models.perKm")}
                      </option>
                      <option value="PER_ZONE">
                        {t("delivery.couriers.pay.models.perZone")}
                      </option>
                      <option value="PERCENT_OF_FEE">
                        {t("delivery.couriers.pay.models.percent")}
                      </option>
                    </select>
                  </label>

                  {form.payModel === "FIXED_PER_DELIVERY" && (
                    <label>
                      {t("delivery.couriers.pay.fixed")}
                      <input
                        inputMode="decimal"
                        placeholder={formatCurrency(0)}
                        value={form.payFixed}
                        aria-invalid={!fixedResult.ok}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            payFixed: e.target.value.slice(0, 128),
                          })
                        }
                      />
                      {!fixedResult.ok && (
                        <small role="alert">
                          {t(moneyInputErrorKey(fixedResult.code))}
                        </small>
                      )}
                    </label>
                  )}

                  {form.payModel === "PER_KM" && (
                    <label>
                      {t("delivery.couriers.pay.perKm")}
                      {/* O rotulo diz "rodado" porque e ida + volta: a taxa do
                          cliente e preco, o pagamento e trabalho, e a volta faz
                          parte do trabalho. */}
                      <input
                        inputMode="decimal"
                        placeholder={formatCurrency(0)}
                        value={form.payPerKm}
                        aria-invalid={!perKmResult.ok}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            payPerKm: e.target.value.slice(0, 128),
                          })
                        }
                      />
                      {!perKmResult.ok && (
                        <small role="alert">
                          {t(moneyInputErrorKey(perKmResult.code))}
                        </small>
                      )}
                    </label>
                  )}

                  {form.payModel === "PERCENT_OF_FEE" && (
                    <label>
                      {t("delivery.couriers.pay.percent")}
                      <input
                        inputMode="decimal"
                        placeholder="0"
                        value={form.payPercent}
                        aria-invalid={!percentResult.ok}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            payPercent: e.target.value.slice(0, 128),
                          })
                        }
                      />
                      {!percentResult.ok && (
                        <small role="alert">
                          {t(percentErrorKey(percentResult.code))}
                        </small>
                      )}
                    </label>
                  )}

                  {form.payModel === "PER_ZONE" && (
                    <div className="rd-pay-zones">
                      <span>{t("delivery.couriers.pay.zonesHint")}</span>
                      {activePayZones.map((valor, indice) => {
                        const zoneResult = zoneResults[indice];
                        return (
                          <label key={indice}>
                            {t("delivery.couriers.pay.zone", {
                              numero: indice + 1,
                            })}
                            <input
                              inputMode="decimal"
                              placeholder={formatCurrency(0)}
                              value={valor}
                              aria-invalid={Boolean(
                                zoneResult && !zoneResult.ok,
                              )}
                              onChange={(e) => {
                                const zonas = [...activePayZones];
                                zonas[indice] = e.target.value.slice(0, 128);
                                setForm({ ...form, payZones: zonas });
                              }}
                            />
                            {zoneResult && !zoneResult.ok && (
                              <small role="alert">
                                {t(moneyInputErrorKey(zoneResult.code))}
                              </small>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </fieldset>

                {/*
                  O PORTAL DELE, na ficha dele. Aqui estao o telefone e a
                  pessoa; e aqui que "mandar", "copiar" e "revogar" fazem
                  sentido. So com uma ficha aberta: o formulario vazio e um
                  cadastro novo, e um cadastro novo ainda nao tem link.
                */}
                {editing && canIssueCourierLink && (
                  <CourierLinkCard
                    token={token}
                    courier={editing}
                    sender={courierLink}
                    canRevoke={canManage}
                    onRegister={() => phoneInputRef.current?.focus()}
                    onRegisterPay={() => setPayFocus(true)}
                  />
                )}

                {/*
                  DIREITO DO TITULAR ENTREGADOR (LGPD art. 18) — na ficha, que e
                  onde o dado pessoal dele esta na tela.

                  So aparece com uma ficha ABERTA: exportar e anonimizar exigem
                  um titular, e o formulario vazio e um cadastro novo. O
                  componente e carregado sob demanda porque o chunk desta rota e
                  o maior do painel e ja opera perto do teto de bytes.
                */}
                {editing && (
                  <div className="pv-block">
                    <h3>{t("delivery.couriers.privacy.title")}</h3>
                    <p className="pv-note">
                      {t("delivery.couriers.privacy.body")}
                    </p>
                    <Suspense
                      fallback={
                        <p className="pv-note">{t("common.loading")}</p>
                      }
                    >
                      <div className="pv-actions">
                        <CourierPrivacyActions
                          token={token}
                          courierId={editing.id}
                          courierName={editing.name}
                          onAnonymized={() => {
                            setEditing(null);
                            setForm(emptyForm);
                            void couriersQuery.refetch();
                          }}
                        />
                      </div>
                    </Suspense>
                  </div>
                )}

                <div className="rd-form-actions">
                  {editing && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(null);
                        setForm(emptyForm);
                      }}
                    >
                      {t("delivery.couriers.form.cancel")}
                    </button>
                  )}
                  <button
                    className="is-primary"
                    disabled={saveMut.isPending}
                    type="submit"
                  >
                    <Plus size={15} />{" "}
                    {saveMut.isPending
                      ? t("common.saving")
                      : editing
                        ? t("delivery.couriers.form.saveChanges")
                        : t("delivery.couriers.form.register")}
                  </button>
                </div>
              </form>

              <div className="rd-team-list">
                <header>
                  <strong>{t("delivery.couriers.team.title")}</strong>
                  <span>
                    {/* Sem dado nao existe contagem: "0 pessoas" numa falha de
                        carga inventa uma equipe vazia que ninguem apagou. */}
                    {couriersQuery.data
                      ? t("delivery.couriers.team.people", {
                          count: couriersQuery.data.length,
                        })
                      : t("delivery.couriers.team.countUnknown")}
                  </span>
                </header>
                {couriersQuery.isLoading && (
                  <p>{t("delivery.couriers.team.loading")}</p>
                )}
                {couriersQuery.isError && (
                  <div className="rd-load-alert" role="alert">
                    <TriangleAlert size={15} aria-hidden="true" />
                    <span>
                      {loadFailureText(
                        t,
                        couriersQuery.error,
                        t("delivery.couriers.team.loadError"),
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => void couriersQuery.refetch()}
                    >
                      {t("common.retry")}
                    </button>
                  </div>
                )}
                {couriersQuery.data?.map((courier) => (
                  <article
                    key={courier.id}
                    className={!courier.isActive ? "is-inactive" : ""}
                  >
                    <span
                      className={`rd-team-avatar st-${courier.status}`}
                      aria-hidden="true"
                    >
                      <CourierVehicleGlyph
                        vehicle={courier.vehicle as FormState["vehicle"]}
                      />
                    </span>
                    <div>
                      <strong>{courier.name}</strong>
                      <small>
                        {courier.plate ||
                          courier.phone ||
                          t("delivery.couriers.team.noContact")}{" "}
                        ·{" "}
                        {t("delivery.couriers.team.activeCount", {
                          count: courier.activeCount,
                        })}
                      </small>
                      <span>
                        {!courier.isActive
                          ? t("delivery.couriers.team.inactive")
                          : courier.status === "AVAILABLE"
                            ? t("delivery.couriers.team.available")
                            : courier.status === "ON_ROUTE"
                              ? t("delivery.couriers.team.onRoute")
                              : t("delivery.couriers.team.offline")}
                      </span>
                      {/*
                        QUEM AINDA NAO TEM COMO SER PAGO. Borda de CIMA porque
                        isto e CATEGORIA — a borda esquerda desta tela ja e
                        estado (disponivel, em rota, offline), e o vermelho da
                        marca nao e estado nenhum.

                        `courierPayReady` devolve `null` quando o servidor nao
                        mandou a configuracao: ai nao aparece chip nenhum, em
                        vez de acusar de pendente quem so nao foi consultado.
                      */}
                      {courierPayReady(courier) === false && (
                        <em className="rd-pay-chip">
                          {t("delivery.couriers.pay.missing")}
                        </em>
                      )}
                    </div>
                    <div className="rd-team-actions">
                      <button
                        title={t("delivery.couriers.team.edit")}
                        onClick={() => setEditing(courier)}
                      >
                        <Pencil size={14} />
                      </button>
                      {courier.isActive && courier.status !== "ON_ROUTE" && (
                        <button
                          title={
                            courier.status === "AVAILABLE"
                              ? t("delivery.couriers.team.goOffline")
                              : t("delivery.couriers.team.goAvailable")
                          }
                          onClick={() =>
                            statusMut.mutate({
                              id: courier.id,
                              status:
                                courier.status === "AVAILABLE"
                                  ? "OFFLINE"
                                  : "AVAILABLE",
                            })
                          }
                        >
                          <Power size={14} />
                        </button>
                      )}
                      <button
                        onClick={() =>
                          updateMut.mutate({
                            id: courier.id,
                            body: { isActive: !courier.isActive },
                          })
                        }
                      >
                        {courier.isActive
                          ? t("delivery.couriers.team.deactivate")
                          : t("delivery.couriers.team.activate")}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ) : (
            <div className="rd-summary">
              <div className="rd-summary-filter">
                <label>
                  {t("delivery.couriers.summary.period")}
                  <select
                    value={cashRegisterId}
                    onChange={(e) => setCashRegisterId(e.target.value)}
                  >
                    <option value="">
                      {t("delivery.couriers.summary.today")}
                    </option>
                    {sessions.map((entry) => (
                      <option
                        key={entry.cashRegister.id}
                        value={entry.cashRegister.id}
                      >
                        {entry.cashRegister.name} ·{" "}
                        {formatDateTime(entry.period.openedAt)}{" "}
                        {entry.period.closedAt
                          ? `· ${t("delivery.couriers.summary.closed")}`
                          : `· ${t("delivery.couriers.summary.open")}`}
                      </option>
                    ))}
                  </select>
                </label>
                <span>
                  {/* Tres estados distintos, nunca um so: periodo conhecido,
                      periodo que a consulta NAO trouxe (falha) e carga em
                      andamento. Antes a falha herdava o texto de carregamento
                      e o painel ficava "Carregando periodo..." para sempre. */}
                  {summary
                    ? `${formatDateTime(summary.from)} — ${formatDateTime(summary.to)}`
                    : summaryQuery.isError
                      ? t("delivery.couriers.summary.periodUnavailable")
                      : t("delivery.couriers.summary.loadingPeriod")}
                </span>
              </div>
              {summaryQuery.isError && (
                <div className="rd-load-alert" role="alert">
                  <TriangleAlert size={15} aria-hidden="true" />
                  <span>
                    {loadFailureText(
                      t,
                      summaryQuery.error,
                      t("delivery.couriers.summary.loadError"),
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => void summaryQuery.refetch()}
                  >
                    {t("common.retry")}
                  </button>
                </div>
              )}
              {summary && (
                <>
                  <div
                    className={`rd-summary-insight is-${summary.insight.status.toLowerCase()}`}
                  >
                    <Sparkles size={17} />
                    <div>
                      <span>
                        {t("delivery.couriers.summary.insightKicker")}
                      </span>
                      <strong>{summary.insight.title}</strong>
                      <p>{summary.insight.message}</p>
                      <small>{summary.insight.evidence.join(" · ")}</small>
                    </div>
                  </div>
                  {/*
                    QUANTO EU PAGO NO PERIODO — a pergunta que o dono faz
                    quando abre este relatorio, e a unica que os dez cartoes
                    abaixo nao respondiam. Eles falam de venda, caixa e km.

                    E DE PROPOSITO QUE ELE NAO E O DECIMO PRIMEIRO CARTAO. Dez
                    retangulos com a mesma borda, o mesmo raio e o mesmo peso
                    ja achatam a leitura: quando tudo tem a mesma enfase, nada
                    tem. Este e o unico numero da tela que vira dinheiro saindo
                    do caixa para uma pessoa — ele fica numa faixa propria,
                    antes da grade, e a parte incompleta vem declarada ao lado
                    sempre, porque o total do periodo so existe quando nao
                    sobrou entrega sem valor.
                  */}
                  <div className="rd-summary-pay">
                    <span>{t("delivery.couriers.summary.colPay")}</span>
                    <CourierPayAmount pay={summary.totals.pay} />
                  </div>
                  <div className="rd-summary-kpis">
                    <div>
                      <span>{t("delivery.couriers.summary.kpiCouriers")}</span>
                      <strong>{summary.totals.couriers}</strong>
                    </div>
                    <div>
                      <span>{t("delivery.couriers.summary.kpiDelivered")}</span>
                      <strong>{summary.totals.delivered}</strong>
                    </div>
                    <div>
                      <span>{t("delivery.couriers.summary.kpiGross")}</span>
                      <strong>{money(summary.totals.grossCents)}</strong>
                    </div>
                    <div>
                      <span>{t("delivery.couriers.summary.kpiReceived")}</span>
                      <strong>{money(summary.totals.receivedCents)}</strong>
                    </div>
                    <div>
                      <span>{t("delivery.couriers.summary.kpiFees")}</span>
                      <strong>{money(summary.totals.deliveryFeesCents)}</strong>
                    </div>
                    <div>
                      <span>{t("delivery.couriers.summary.kpiKmOut")}</span>
                      <strong>
                        {(summary.totals.outboundDistanceMeters / 1000).toFixed(
                          1,
                        )}{" "}
                        km
                      </strong>
                    </div>
                    <div>
                      <span>{t("delivery.couriers.summary.kpiKmReturn")}</span>
                      <strong>
                        {(summary.totals.returnDistanceMeters / 1000).toFixed(
                          1,
                        )}{" "}
                        km
                      </strong>
                    </div>
                    <div>
                      <span>{t("delivery.couriers.summary.kpiKmTotal")}</span>
                      <strong>
                        {(summary.totals.totalDistanceMeters / 1000).toFixed(1)}{" "}
                        km
                      </strong>
                    </div>
                    <div
                      className={
                        summary.totals.awaitingReturn ? "is-warning" : ""
                      }
                    >
                      <span>
                        {t("delivery.couriers.summary.kpiAwaitingReturn")}
                      </span>
                      <strong>{summary.totals.awaitingReturn}</strong>
                    </div>
                    <div
                      className={
                        summary.totals.reconciliationDifferenceCents
                          ? "is-warning"
                          : ""
                      }
                    >
                      <span>
                        {t("delivery.couriers.summary.kpiReconciliation")}
                      </span>
                      <strong>
                        {money(summary.totals.reconciliationDifferenceCents)}
                      </strong>
                    </div>
                  </div>
                  <div className="rd-summary-table-wrap">
                    <table className="rd-summary-table">
                      <thead>
                        <tr>
                          <th>{t("delivery.couriers.summary.colCourier")}</th>
                          <th>
                            {t("delivery.couriers.summary.colDeliveries")}
                          </th>
                          <th>{t("delivery.couriers.summary.colSales")}</th>
                          <th>{t("delivery.couriers.summary.colReceived")}</th>
                          <th>{t("delivery.couriers.summary.colRoundTrip")}</th>
                          <th>{t("delivery.couriers.summary.colAvgTime")}</th>
                          <th>{t("delivery.couriers.summary.colOnTime")}</th>
                          {/*
                            A COLUNA QUE FALTAVA (17/09/2026).

                            O servidor sempre calculou e sempre mandou `pay`;
                            o tipo do cliente e que nao o declarava, e nenhuma
                            tela lia. O dono configurava a regua de pagamento no
                            formulario ao lado e nunca via o resultado — contava
                            entregas, somava km na mao e multiplicava pela regua
                            que tinha digitado. Esta e a tela que o commit da
                            funcionalidade dizia existir.
                          */}
                          <th>{t("delivery.couriers.summary.colPay")}</th>
                          <th>{t("delivery.couriers.summary.colPending")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.rows.map((row) => (
                          <tr key={row.courier.id}>
                            <td>
                              <strong>{row.courier.name}</strong>
                              <small>
                                {row.courier.plate || row.courier.vehicle}
                              </small>
                            </td>
                            <td>
                              {row.delivered}
                              <small>
                                {t("delivery.couriers.summary.dispatches", {
                                  count: row.dispatched,
                                })}
                              </small>
                            </td>
                            <td>
                              {money(row.grossCents)}
                              <small>
                                {t("delivery.couriers.summary.feesSuffix", {
                                  value: money(row.deliveryFeesCents),
                                })}
                              </small>
                            </td>
                            <td>
                              {money(row.receivedCents)}
                              <small>
                                {t(
                                  "delivery.couriers.summary.differenceSuffix",
                                  {
                                    value: money(
                                      row.reconciliationDifferenceCents,
                                    ),
                                  },
                                )}
                              </small>
                            </td>
                            <td>
                              {(row.totalDistanceMeters / 1000).toFixed(1)} km
                              <small>
                                {t("delivery.couriers.summary.kmBreakdown", {
                                  out: (
                                    row.outboundDistanceMeters / 1000
                                  ).toFixed(1),
                                  ret: (
                                    row.returnDistanceMeters / 1000
                                  ).toFixed(1),
                                })}
                              </small>
                            </td>
                            <td>
                              {row.averageDeliveryMinutes == null
                                ? "—"
                                : `${row.averageDeliveryMinutes} min`}
                            </td>
                            <td>
                              {row.onTimeRate == null
                                ? "—"
                                : `${row.onTimeRate}%`}
                              <small>
                                {t("delivery.couriers.summary.lates", {
                                  count: row.lateCount,
                                })}
                              </small>
                            </td>
                            {/*
                              O VALOR, E O QUE FALTA PARA ELE ESTAR COMPLETO.

                              Quem decide se ha numero a imprimir e
                              `CourierPayAmount`, que le o total pela unica
                              porta que trata o estado sem centavos. A celula
                              nao chama o formatador de moeda: era exatamente
                              essa chamada sem condicional que imprimia
                              "R$ 0,00" para um entregador sem regua.
                            */}
                            <td>
                              <CourierPayAmount
                                pay={row.pay}
                                onFix={
                                  canManage
                                    ? () => openPaySetup(row.courier.id)
                                    : undefined
                                }
                              />
                            </td>
                            <td>
                              {row.awaitingSettlement + row.awaitingReturn}
                              <small>
                                {t(
                                  "delivery.couriers.summary.pendingBreakdown",
                                  {
                                    settlement: row.awaitingSettlement,
                                    returns: row.awaitingReturn,
                                  },
                                )}
                              </small>
                              {/*
                                O VALOR QUE ESTA NA RUA, e nao so a contagem.
                                Desde que o toque do motoboy marca a entrega,
                                "entregues" conta pelo relogio da porta e o
                                bruto soma pelo da gaveta: a entrega tocada e
                                ainda nao baixada aparece numa coluna e nao na
                                outra. Esta linha e a explicacao da diferenca,
                                com valor — sem ela o dono faria a conta de
                                cabeca ou desconfiaria do numero.
                              */}
                              {row.awaitingSettlementCents > 0 ? (
                                <small>
                                  {t("delivery.couriers.summary.pendingMoney", {
                                    amount: money(row.awaitingSettlementCents),
                                  })}
                                </small>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <section className="rd-delivery-ledger">
                    <header>
                      <div>
                        <strong>{t("delivery.couriers.ledger.title")}</strong>
                        <span>{t("delivery.couriers.ledger.subtitle")}</span>
                      </div>
                      <small>
                        {t("delivery.couriers.ledger.records", {
                          count: summary.rows.reduce(
                            (sum, row) => sum + row.deliveries.length,
                            0,
                          ),
                        })}
                      </small>
                    </header>
                    {summary.rows
                      .filter((row) => row.deliveries.length > 0)
                      .map((row) => (
                        <details key={row.courier.id}>
                          <summary>
                            <span>
                              <strong>{row.courier.name}</strong>
                              <small>
                                {t("delivery.couriers.ledger.deliveriesCount", {
                                  count: row.deliveries.length,
                                })}
                              </small>
                            </span>
                            <b>
                              {(row.totalDistanceMeters / 1000).toFixed(1)} km ·{" "}
                              {money(row.receivedCents)}
                            </b>
                          </summary>
                          <div className="rd-ledger-table-wrap">
                            <table>
                              <thead>
                                <tr>
                                  <th>
                                    {t("delivery.couriers.ledger.colOrder")}
                                  </th>
                                  <th>
                                    {t(
                                      "delivery.couriers.ledger.colTimeToCustomer",
                                    )}
                                  </th>
                                  <th>
                                    {t("delivery.couriers.ledger.colPayment")}
                                  </th>
                                  <th>
                                    {t(
                                      "delivery.couriers.ledger.colReceivedChange",
                                    )}
                                  </th>
                                  <th>
                                    {t("delivery.couriers.ledger.colOutReturn")}
                                  </th>
                                  <th>
                                    {t("delivery.couriers.ledger.colSla")}
                                  </th>
                                  <th>
                                    {t("delivery.couriers.ledger.colReturn")}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {row.deliveries.map((delivery) => (
                                  <tr key={delivery.id}>
                                    <td>
                                      <strong>{delivery.code}</strong>
                                      <small>
                                        {money(delivery.totalCents)}
                                      </small>
                                    </td>
                                    <td>
                                      {delivery.travelMinutes == null
                                        ? "—"
                                        : `${delivery.travelMinutes} min`}
                                      <small>
                                        {formatTime(delivery.deliveredAt)}
                                      </small>
                                    </td>
                                    <td>
                                      {paymentLabelKey[
                                        delivery.paymentMethod ??
                                          delivery.paymentStatus
                                      ]
                                        ? t(
                                            paymentLabelKey[
                                              delivery.paymentMethod ??
                                                delivery.paymentStatus
                                            ],
                                          )
                                        : delivery.paymentStatus}
                                      <small>
                                        {delivery.cashRegisterId
                                          ? t(
                                              "delivery.couriers.ledger.linkedCash",
                                            )
                                          : t(
                                              "delivery.couriers.ledger.noCash",
                                            )}
                                      </small>
                                    </td>
                                    <td>
                                      {money(delivery.receivedCents)}
                                      <small>
                                        {t(
                                          "delivery.couriers.ledger.changeSuffix",
                                          {
                                            value: money(delivery.changeCents),
                                          },
                                        )}
                                      </small>
                                    </td>
                                    <td>
                                      {(delivery.outboundMeters / 1000).toFixed(
                                        1,
                                      )}{" "}
                                      /{" "}
                                      {(delivery.returnMeters / 1000).toFixed(
                                        1,
                                      )}{" "}
                                      km
                                      <small>
                                        {t("delivery.couriers.ledger.totalKm", {
                                          km: (
                                            delivery.totalMeters / 1000
                                          ).toFixed(1),
                                        })}
                                      </small>
                                    </td>
                                    <td>
                                      {delivery.onTime == null
                                        ? "—"
                                        : delivery.onTime
                                          ? t("delivery.couriers.ledger.onTime")
                                          : t(
                                              "delivery.couriers.ledger.lateFem",
                                            )}
                                    </td>
                                    <td>
                                      {delivery.returnedAt
                                        ? t(
                                            "delivery.couriers.ledger.returnConfirmed",
                                          )
                                        : t(
                                            "delivery.couriers.ledger.returnPending",
                                          )}
                                      <small>
                                        {delivery.returnMinutes == null
                                          ? "—"
                                          : `${delivery.returnMinutes} min`}
                                      </small>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      ))}
                  </section>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </div>,
    portalTarget,
  );
}
