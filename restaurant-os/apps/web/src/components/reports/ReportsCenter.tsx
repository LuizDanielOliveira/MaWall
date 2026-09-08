import { useQuery, useQueryClient } from "@tanstack/react-query";
import "../../reports.css";
import "../../customers.css";
// O painel de avaliacoes de canal e montado aqui (aba Canais) e traz consigo
// as classes .channel-review-*; sem a folha ele renderiza sem estilo nenhum.
import "../integrations/integrations.css";
import {
  formatCurrency,
  currentBranchDateKey,
  addCalendarDays,
  formatDate as fmtDate,
  formatDateTime as fmtDateTime,
} from "../../ui/formatters";
import {
  BarChart3,
  CalendarDays,
  ChefHat,
  CreditCard,
  Download,
  Landmark,
  Lock,
  MessageCircleQuestion,
  Package,
  Printer,
  Receipt,
  RefreshCcw,
  Sparkles,
  Sun,
  Table2,
  Users,
  Store,
  Utensils,
} from "lucide-react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileText,
  Info,
  Layers,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChannelReviewsPanel } from "../integrations/ChannelReviewsPanel";
import { GatewayPanel, GatewayStatementSection } from "./GatewayPanel";
import {
  api,
  type FullReport,
  type ImpactCockpit as ImpactCockpitData,
  type ReportRange,
} from "../../lib/api";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import { dashboardReportPath, parseDashboardRoute } from "../../lib/dashboard-route";
import { csvRow, impactMetricRows } from "../../lib/impact-cockpit";
import { ImpactCockpit } from "../impact/ImpactCockpit";
import { PrintButton } from "../documents/PrintButton";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";

type Props = {
  token: string | null;
  canView: boolean;
  canExport: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
};

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

type Tab =
  | "day"
  | "ask"
  | "overview"
  | "full"
  | "impact"
  | "reconciliation"
  | "consistency"
  | "payments"
  | "gateway"
  | "channels"
  | "products"
  | "cash"
  | "tables"
  | "production"
  | "inventory"
  | "customers"
  | "reservations";

/*
 * DUAS PORTAS, E O DETALHE ATRAS DELAS (08/09/2026).
 *
 * A tela abria com dezesseis abas de mesmo peso e oito ladrilhos antes de
 * qualquer frase. Quem ja sabia o que procurar se virava; quem so queria saber
 * como foi o dia tinha de parar e ler tudo — foi assim que ela foi reportada.
 *
 * Agora sao duas portas: "O dia" (o recado, com o veredito e o que pede acao) e
 * "Perguntar" (a pergunta vira resposta, e a pilha de respostas vira o
 * relatorio). Os quinze relatorios continuam INTEIROS, agrupados por assunto
 * atras de um botao — nenhum saiu do produto, e cada um mantem a URL que
 * sempre teve.
 */
type TabDefinition = { id: Tab; labelKey: string; icon: React.ReactNode };

const primaryTabs: TabDefinition[] = [
  { id: "day", labelKey: "reports.tabs.day", icon: <Sun size={15} /> },
  { id: "ask", labelKey: "reports.tabs.ask", icon: <MessageCircleQuestion size={15} /> },
];

/** Os quinze relatorios por assunto — a ordem dentro do grupo e a de leitura. */
const detailGroups: { id: string; labelKey: string; tabs: Tab[] }[] = [
  {
    id: "money",
    labelKey: "reports.day.groups.money",
    tabs: ["overview", "reconciliation", "payments", "gateway", "cash", "full"],
  },
  {
    id: "operation",
    labelKey: "reports.day.groups.operation",
    tabs: ["production", "tables", "consistency", "impact"],
  },
  {
    id: "catalog",
    labelKey: "reports.day.groups.catalog",
    tabs: ["products", "inventory", "channels"],
  },
  {
    id: "people",
    labelKey: "reports.day.groups.people",
    tabs: ["customers", "reservations"],
  },
];

const detailTabs: { id: Tab; labelKey: string; icon: React.ReactNode }[] = [
  { id: "overview", labelKey: "reports.tabs.overview", icon: <BarChart3 size={15} /> },
  { id: "full", labelKey: "reports.tabs.full", icon: <Layers size={15} /> },
  { id: "impact", labelKey: "reports.tabs.impact", icon: <Sparkles size={15} /> },
  { id: "reconciliation", labelKey: "reports.tabs.reconciliation", icon: <ShieldCheck size={15} /> },
  { id: "consistency", labelKey: "reports.tabs.consistency", icon: <Activity size={15} /> },
  { id: "payments", labelKey: "reports.tabs.payments", icon: <CreditCard size={15} /> },
  // Extrato do gateway + dinheiro preso: a taxa retida, o liquido, a data do
  // repasse e as cobrancas que exigem um humano. Ao lado de Pagamentos porque
  // e a mesma pergunta em dois tempos — o que entrou, e o que ficou pelo
  // caminho.
  { id: "gateway", labelKey: "reports.tabs.gateway", icon: <Receipt size={15} /> },
  { id: "channels", labelKey: "reports.tabs.channels", icon: <Store size={15} /> },
  { id: "products", labelKey: "reports.tabs.products", icon: <Utensils size={15} /> },
  { id: "cash", labelKey: "reports.tabs.cash", icon: <Landmark size={15} /> },
  { id: "tables", labelKey: "reports.tabs.tables", icon: <Table2 size={15} /> },
  { id: "production", labelKey: "reports.tabs.production", icon: <ChefHat size={15} /> },
  { id: "inventory", labelKey: "reports.tabs.inventory", icon: <Package size={15} /> },
  { id: "customers", labelKey: "reports.tabs.customers", icon: <Users size={15} /> },
  { id: "reservations", labelKey: "reports.tabs.reservations", icon: <CalendarDays size={15} /> },
];

/** Todas as abas, na ordem em que a barra as apresenta. */
const tabs: TabDefinition[] = [...primaryTabs, ...detailTabs];

function tabDefinition(id: Tab): TabDefinition | undefined {
  return tabs.find((item) => item.id === id);
}

type Preset = "today" | "yesterday" | "7d" | "30d" | "month" | "lastMonth" | "custom";

/**
 * De quanto em quanto tempo um relatorio de periodo ABERTO se re-le.
 *
 * 45 s e o intervalo em que um numero muda o suficiente para valer a leitura
 * sem transformar a tela num painel piscando. Relatorio de periodo fechado
 * (ontem, mes passado) nao se atualiza: o passado nao muda, e repetir a consulta
 * seria carga de banco em troca de nada.
 */
const LIVE_REFRESH_MS = 45_000;
/** O relogio que faz "hoje" virar de dia sozinho, sem recarregar a pagina. */
const DAY_TICK_MS = 60_000;

export function ReportsCenter({
  token,
  canView,
  canExport,
  onRemoteStateChange,
}: Props) {
  // Alias para nao colidir com a variavel `t` do map de abas abaixo.
  const { t: translate } = useTranslation();
  const [tab, setTab] = useState<Tab>(initialTabFromLocation);
  const [preset, setPreset] = useState<Preset>("today");
  const [custom, setCustom] = useState<ReportRange>(() => ({
    from: localDate(new Date()),
    to: localDate(new Date()),
  }));
  const [live, setLive] = useState(true);
  const [printing, setPrinting] = useState(false);
  /* A gaveta do detalhe e um gesto do usuario, e so isso. */
  const [detailOpen, setDetailOpen] = useState(false);
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  // Muda de valor quando o DIA vira. Sem isto, uma tela aberta desde ontem
  // continuaria mostrando "hoje" com a data de ontem — silenciosamente, que e
  // como um relatorio erra sem ninguem perceber.
  const [dayKey, setDayKey] = useState(() => localDate(new Date()));

  useEffect(() => {
    const timer = window.setInterval(() => {
      const today = localDate(new Date());
      setDayKey((current) => (current === today ? current : today));
    }, DAY_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const range = useMemo(
    () => resolvePreset(preset, custom),
    // `dayKey` nao e lido aqui de proposito: ele existe so para recalcular o
    // periodo quando o dia virar. Ver o comentario do estado acima.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preset, custom, dayKey],
  );

  // Um periodo que TERMINA hoje ainda esta sendo escrito pela operacao; um que
  // terminou ontem ja e historia. So o primeiro merece atualizacao automatica.
  const openPeriod = range.to >= dayKey;
  const autoRefresh = live && openPeriod;

  const query = useQuery({
    queryKey: ["report", tab, range.from, range.to],
    queryFn: () => fetchReport(token as string, tab, range),
    enabled: Boolean(token && canView),
    // Periodo aberto atualiza no ritmo "ao vivo"; periodo fechado mantem a
    // retaguarda W/2 da janela de autoridade (5min) — sem cadencia garantida
    // o derive expira e a faixa "atualizacao pendente" vira permanente.
    refetchInterval: autoRefresh ? LIVE_REFRESH_MS : 150_000,
    refetchIntervalInBackground: false,
    // Volta a aba, volta o numero: quem sai para atender e retorna nao deve
    // tomar decisao com o dado de dez minutos atras.
    refetchOnWindowFocus: autoRefresh,
    /**
     * Segura o dado anterior enquanto o novo carrega — MAS so quando a ABA e a
     * mesma. Cada aba tem um formato proprio, e servir o relatorio de produtos
     * como espelho provisorio do completo faz o painel do completo ler campos
     * que nao existem e derrubar a tela inteira. O que se quer preservar aqui e
     * a troca de PERIODO (a tabela nao pisca ao mudar de "hoje" para "7 dias"),
     * nao a troca de assunto.
     */
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey?.[1] === tab ? previous : undefined,
  });
  const reportState = deriveRemoteDataState({
    signals: [query],
    hasData: query.data !== undefined,
    isEmpty: query.isSuccess && query.data == null,
    online,
    unavailable: !canView,
    staleAfterMs: 5 * 60_000,
  });
  const reportAuthorityKnown = isRemoteAuthorityKnown(reportState);

  useEffect(() => {
    onRemoteStateChange?.(reportState, query.dataUpdatedAt);
  }, [onRemoteStateChange, query.dataUpdatedAt, reportState]);

  useEffect(() => {
    const syncTab = () => setTab(initialTabFromLocation());
    window.addEventListener("popstate", syncTab);
    return () => window.removeEventListener("popstate", syncTab);
  }, []);

  /*
   * A BARRA MOSTRA AS DUAS PORTAS — e mais nada, exceto o relatorio de detalhe
   * que estiver aberto. Ele entra como um terceiro chip para o estado
   * selecionado ficar VISIVEL e dentro do `tablist`: `aria-selected` num
   * elemento que ninguem ve nao diz onde a pessoa esta.
   *
   * Os quinze links da gaveta sao NAVEGACAO, nao abas. Marca-los como `tab`
   * duplicaria os mesmos quinze destinos dentro do mesmo `tablist` — foi o que
   * a primeira versao fez, e a barra virou uma lista de dezessete chips com os
   * mesmos nomes repetidos logo abaixo. Eles continuam sendo `<a href>` com a
   * URL de sempre: funcionam com F5, com o meio do mouse e sem JavaScript.
   *
   * A ordem de teclado (setas, Home/End) percorre exatamente esta lista.
   */
  const visibleTabs = [
    ...primaryTabs,
    ...detailTabs.filter((item) => item.id === tab),
  ];

  function selectTab(nextTab: Tab) {
    const nextPath = dashboardReportPath(nextTab);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
    }
    // Escolheu um relatorio na gaveta: ela ja fez o trabalho dela e fecha.
    if (detailTabs.some((item) => item.id === nextTab)) setDetailOpen(false);
    setTab(nextTab);
  }

  function moveTabFocus(event: React.KeyboardEvent<HTMLAnchorElement>, current: Tab) {
    const list = visibleTabs;
    const currentIndex = list.findIndex((item) => item.id === current);
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % list.length;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + list.length) % list.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = list.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = list[nextIndex];
    if (!next) return;
    selectTab(next.id);
    window.requestAnimationFrame(() => {
      document.getElementById(`report-tab-${next.id}`)?.focus();
    });
  }

  /**
   * Imprimir o relatorio INTEIRO, nao a aba aberta.
   *
   * A versao anterior chamava `window.print()` direto: saia do papel o que
   * estivesse na tela. Quem pedia "imprimir o relatorio" recebia um pedaco dele
   * e so descobria depois de assinar. Agora a impressao troca para a aba
   * "Completo" e espera os dados chegarem antes de abrir o dialogo — imprimir
   * um esqueleto de carregamento seria pior que nao imprimir.
   */
  async function printFullReport() {
    if (!reportAuthorityKnown) return;
    setPrinting(true);
    try {
      if (tab !== "full") selectTab("full");
      await queryClient.fetchQuery({
        queryKey: ["report", "full", range.from, range.to],
        queryFn: () => fetchReport(token as string, "full", range),
      });
      // Duas saidas para a mesma limpeza. `afterprint` e a correta quando o
      // navegador a dispara; o `finally` cobre os que nao disparam e o caso de
      // a impressao ser bloqueada. Sem a segunda, a classe ficaria presa e a
      // proxima impressao sairia com o layout da anterior.
      const cleanup = () => document.body.classList.remove("printing-report");
      window.addEventListener("afterprint", cleanup, { once: true });
      document.body.classList.add("printing-report");
      // Dois frames: o primeiro compromete a troca de aba no DOM, o segundo
      // garante que o layout ja foi calculado quando o dialogo abre.
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      window.print();
      cleanup();
    } finally {
      setPrinting(false);
    }
  }

  if (!canView) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>{translate("common.accessRestricted")}</strong>
        <span>{translate("reports.noPermission")}</span>
      </div>
    );
  }

  return (
    <div className="rep-page">
      <header className="rep-head no-print">
        <div>
          <span className="cc-kicker">
            <BarChart3 size={13} />
            {translate("nav.group.management")}
          </span>
          <h2>{translate("nav.reports.label")}</h2>
        </div>
        {/*
          O cabecalho carrega SO identidade e estado: de que tela se trata e se
          ela esta ao vivo. Ate 10/08/2026 ele carregava tambem cinco botoes
          empilhados na mesma linha do titulo — atualizar, CSV, imprimir
          relatorio, imprimir resumo do dia e o selo ao vivo — sem hierarquia
          entre eles e sem quebra de linha. Em tela estreita o bloco colidia com
          o titulo, e mesmo em tela larga a leitura era ruim: cinco pesos iguais
          nao dizem por onde comecar.

          As quatro ACOES desceram para a barra de periodo. E o lugar certo:
          exportar e imprimir agem sobre o recorte de datas escolhido ali ao
          lado, entao a decisao e a consequencia ficaram juntas.
        */}
        <LiveBadge
          enabled={autoRefresh}
          openPeriod={openPeriod}
          fetching={query.isFetching}
          updatedAt={query.dataUpdatedAt}
          onToggle={() => setLive((current) => !current)}
        />
      </header>

      <div className="rep-toolbar no-print">
        <div className="rep-presets">
          {(
            [
              ["today", translate("reports.presets.today")],
              ["yesterday", translate("reports.presets.yesterday")],
              ["7d", translate("reports.presets.last7")],
              ["30d", translate("reports.presets.last30")],
              ["month", translate("reports.presets.month")],
              ["lastMonth", translate("reports.presets.lastMonth")],
            ] as [Preset, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={preset === id ? "is-active" : ""}
              onClick={() => setPreset(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="rep-range">
          <input
            type="date"
            aria-label={translate("reports.range.fromAria")}
            value={range.from}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, from: e.target.value }));
            }}
          />
          <span>{translate("reports.range.to")}</span>
          <input
            type="date"
            aria-label={translate("reports.range.toAria")}
            value={range.to}
            onChange={(e) => {
              setPreset("custom");
              setCustom((c) => ({ ...c, to: e.target.value }));
            }}
          />
        </div>
        <div className="rep-toolbar-actions">
          <button className="cust-ghost" onClick={() => query.refetch()}>
            <RefreshCcw size={14} /> {translate("nav.refresh")}
          </button>
          {canExport && (
            <button
              className="cust-ghost"
              onClick={() => {
                if (!reportAuthorityKnown) return;
                exportCsv(translate, tab, query.data);
              }}
              disabled={!query.data || !reportAuthorityKnown}
            >
              <Download size={14} /> CSV
            </button>
          )}
          <button
            className="cust-ghost"
            onClick={() => void printFullReport()}
            disabled={printing || !reportAuthorityKnown}
          >
            <Printer size={14} />{" "}
            {printing
              ? translate("reports.printPreparing")
              : translate("reports.printFull")}
          </button>
          <PrintButton
            load={(token) => api.documents.dailyReport(token, range)}
            reference={{ type: "report", id: "daily" }}
            permission="document.print_report"
            label={translate("reports.dailyReport")}
            icon={<FileText size={14} />}
            enabled={reportAuthorityKnown}
          />
        </div>
      </div>

      <div className="rep-print-header print-only">
        <strong>{translate("reports.print.title")}</strong>
        <span>
          {translate("reports.print.period", {
            from: formatDate(range.from),
            to: formatDate(range.to),
            issuedAt: fmtDateTime(new Date().toISOString()),
          })}
        </span>
      </div>

      {/*
        A barra apresenta as DUAS PORTAS; o detalhe abre num botao ao lado. As
        abas de detalhe so entram no `tablist` quando estao visiveis — um `tab`
        escondido continuaria na ordem de leitura de quem usa leitor de tela,
        prometendo um destino que a tela nao mostra. Quando a aba ativa e de
        detalhe, a gaveta ja nasce aberta: a aba selecionada nunca fica fora do
        que se ve.
      */}
      <div className="rep-tabsbar no-print">
        <nav
          className="rep-tabs"
          aria-label={translate("reports.tabsAria")}
          role="tablist"
        >
          {visibleTabs.map((t) => (
            <a
              key={t.id}
              id={`report-tab-${t.id}`}
              href={dashboardReportPath(t.id)}
              role="tab"
              aria-controls="report-panel"
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              className={tab === t.id ? "is-active" : ""}
              onClick={(event) => {
                event.preventDefault();
                selectTab(t.id);
              }}
              onKeyDown={(event) => moveTabFocus(event, t.id)}
            >
              {t.icon}
              {translate(t.labelKey)}
            </a>
          ))}
        </nav>
        <button
          type="button"
          className="rep-tabs-more"
          aria-expanded={detailOpen}
          aria-controls="report-detail-groups"
          onClick={() => setDetailOpen((open) => !open)}
        >
          <Layers size={14} />
          {translate("reports.day.groupsEyebrow")}
          <ChevronDown size={14} className={detailOpen ? "is-open" : ""} />
        </button>
      </div>

      <div
        id="report-detail-groups"
        className="rep-groups no-print"
        hidden={!detailOpen}
      >
        {detailGroups.map((group) => (
          <section key={group.id} className="rep-group">
            <h3>{translate(group.labelKey)}</h3>
            <div className="rep-group-links">
              {group.tabs.map((id) => {
                const definition = tabDefinition(id);
                if (!definition) return null;
                return (
                  <a
                    key={id}
                    href={dashboardReportPath(id)}
                    className={tab === id ? "is-active" : ""}
                    onClick={(event) => {
                      event.preventDefault();
                      selectTab(id);
                    }}
                  >
                    {definition.icon}
                    {translate(definition.labelKey)}
                  </a>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <div
        id="report-panel"
        className="rep-body"
        role="tabpanel"
        aria-labelledby={`report-tab-${tab}`}
        aria-live="polite"
        aria-busy={query.isFetching}
      >
        <RemoteDataBoundary
          state={reportState}
          updatedAt={query.dataUpdatedAt}
          surface="reports"
          onRetry={() => query.refetch()}
          blockInteractionWhenStale
          empty={<Empty />}
        >
          <ReportContent
            tab={tab}
            data={query.data}
            token={token}
            range={range}
            onOpenReport={selectTab}
          />
        </RemoteDataBoundary>
      </div>
    </div>
  );
}

/* -------------------------------------------------------- live indicator */

/**
 * "Atualizado ha 12 s" — e o botao para parar.
 *
 * Um relatorio que se atualiza sozinho sem dizer isso e pior que um estatico:
 * a pessoa anota um numero, o numero muda, e ela nao sabe se leu errado. E
 * quando alguem esta CONFERINDO uma linha com o caixa na mao, o numero nao pode
 * mudar embaixo do dedo — dai o botao de pausa, que congela a leitura sem
 * congelar a tela inteira.
 */
function LiveBadge({
  enabled,
  openPeriod,
  fetching,
  updatedAt,
  onToggle,
}: {
  enabled: boolean;
  openPeriod: boolean;
  fetching: boolean;
  updatedAt: number;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const [, forceTick] = useState(0);

  // Um tique por segundo so enquanto esta ao vivo: o rotulo "ha N s" precisa
  // envelhecer sozinho, e um periodo fechado nao tem idade para mostrar.
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => forceTick((n) => n + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  if (!openPeriod) {
    return (
      <span className="rep-live is-closed" title={t("reports.live.closedHint")}>
        {t("reports.live.closedPeriod")}
      </span>
    );
  }

  const seconds = updatedAt ? Math.max(0, Math.round((Date.now() - updatedAt) / 1000)) : null;

  return (
    <button
      type="button"
      className={enabled ? "rep-live is-on" : "rep-live is-off"}
      onClick={onToggle}
      aria-pressed={enabled}
      title={enabled ? t("reports.live.pauseHint") : t("reports.live.resumeHint")}
    >
      {enabled ? <Radio size={13} /> : <Play size={13} />}
      <span>
        {fetching
          ? t("reports.live.updating")
          : enabled
            ? seconds === null
              ? t("reports.live.on")
              : t("reports.live.updatedAgo", { seconds })
            : t("reports.live.paused")}
      </span>
      {enabled && <Pause size={11} className="rep-live-toggle" />}
    </button>
  );
}

/* ----------------------------------------------------------- content */

function ReportContent({
  tab,
  data,
  token,
  range,
  onOpenReport,
}: {
  tab: Tab;
  data: unknown;
  token: string | null;
  range: ReportRange;
  onOpenReport: (tab: Tab) => void;
}) {
  if (!data) return <Empty />;
  switch (tab) {
    case "day":
      return (
        <DayPanel
          d={data as ReportData["overview"]}
          onOpenReport={onOpenReport}
        />
      );
    case "ask":
      return (
        <AskPanel
          d={data as ReportData["overview"]}
          token={token}
          range={range}
          onOpenReport={onOpenReport}
        />
      );
    case "overview":
      return <OverviewPanelV2 d={data as ReportData["overview"]} />;
    case "full":
      return <FullReportPanel d={data as FullReport} />;
    case "impact":
      return <ImpactCockpit data={data as ReportData["impact"]} />;
    case "reconciliation":
      return <ReconciliationPanel d={data as ReportData["reconciliation"]} />;
    case "consistency":
      return <ConsistencyPanel d={data as ReportData["consistency"]} />;
    case "payments":
      return <PaymentsPanel d={data as ReportData["payments"]} />;
    case "gateway":
      /*
       * MESMO PAYLOAD DA ABA PAGAMENTOS, outra leitura. O extrato do gateway ja
       * vem dentro de `/reports/payments` (bloco `gateway`) — pedir uma rota
       * propria seria uma segunda consulta ao mesmo periodo. O dinheiro preso,
       * esse sim, vem de outra rota, e o painel a chama sozinho: ela ignora o
       * periodo de proposito.
       */
      return (
        <GatewayPanel d={data as ReportData["gateway"]} token={token} />
      );
    case "channels":
      // As AVALIACOES vivem aqui tambem, e nao so em Integracoes.
      //
      // O backend separou de proposito LEITURA (`report.view`) de RESPOSTA
      // (`report.view` + `settings.manage`) — mas a aba Integracoes inteira
      // exige `settings.manage` e faz early-return de "acesso restrito".
      // Resultado: para LER a nota da loja era preciso ganhar justamente o
      // poder de reconfigurar a integracao, que e o que a separacao existia
      // para nao conceder. Em Relatorios > Canais, o perfil de leitura ve a
      // lista (e o painel esconde sozinho o botao de responder).
      return (
        <>
          <ChannelsPanel d={data as ReportData["channels"]} />
          {token && <ChannelReviewsPanel token={token} />}
        </>
      );
    case "products":
      return <ProductsPanel d={data as ReportData["products"]} />;
    case "cash":
      return <CashPanel d={data as ReportData["cash"]} />;
    case "tables":
      return <TablesPanel d={data as ReportData["tables"]} />;
    case "production":
      return <ProductionPanel d={data as ReportData["production"]} />;
    case "inventory":
      return <InventoryPanel d={data as ReportData["inventory"]} />;
    case "customers":
      return <CustomersPanel d={data as ReportData["customers"]} />;
    case "reservations":
      return <ReservationsPanel d={data as ReportData["reservations"]} />;
    default:
      return <Empty />;
  }
}

/* ------------------------------------------------------ relatorio completo */

/**
 * O relatorio inteiro, na ordem em que uma pessoa le: primeiro o que esta
 * acontecendo agora, depois o dinheiro, depois o que foi vendido, depois a
 * operacao. Cada bloco reaproveita o painel da sua aba — a aba "Completo" e a
 * aba individual mostram o MESMO componente, entao nunca divergem.
 */
function FullReportPanel({ d }: { d: FullReport }) {
  const { t } = useTranslation();
  return (
    <div className="rep-full">
      <header className="rep-full-head">
        <div>
          <strong>{d.branch.name ?? t("reports.full.branchFallback")}</strong>
          <span>
            {t("reports.full.subtitle", {
              from: formatDate(d.period.from),
              to: formatDate(d.period.to),
              generatedAt: formatDateTime(d.generatedAt),
            })}
          </span>
        </div>
      </header>

      <Section
        title={t("reports.full.nowTitle")}
        description={t("reports.full.nowDesc")}
      >
        <MetricsGrid
          items={[
            {
              label: t("reports.full.now.openSessions"),
              value: String(d.now.openSessions),
            },
            {
              label: t("reports.full.now.openBills"),
              value: String(d.now.openBills),
            },
            {
              label: t("reports.full.now.production"),
              value: String(d.now.ticketsInProduction),
            },
            {
              label: t("reports.full.now.deliveries"),
              value: String(d.now.deliveriesInFlight),
            },
            {
              label: t("reports.full.now.cashRegister"),
              value: d.now.cashRegisterOpen
                ? t("reports.full.now.cashOpen")
                : t("reports.full.now.cashClosed"),
              tone: d.now.cashRegisterOpen ? "ok" : "attention",
            },
            {
              label: t("reports.full.now.unresolved"),
              value: `${d.now.unresolvedPaymentsCount} · ${money(d.now.unresolvedPaymentsCents)}`,
              tone: d.now.unresolvedPaymentsCount > 0 ? "danger" : "ok",
              hint: t("reports.full.now.unresolvedHint"),
            },
          ]}
        />
      </Section>

      <FullBlock title={t("reports.tabs.overview")}>
        <OverviewPanelV2 d={d.overview} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.reconciliation")}>
        <ReconciliationPanel d={d.reconciliation} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.payments")}>
        <PaymentsPanel d={d.payments} />
      </FullBlock>
      {/*
       * O EXTRATO DO GATEWAY ENTRA NO COMPLETO, e o dinheiro preso NAO. Este
       * bloco e o que se leva para o fechamento do mes: quanto o provedor
       * reteve e quando repassa, conferido contra o extrato dele. A lista de
       * cobrancas presas e uma fila de trabalho de agora e nao pertence a um
       * documento datado — imprimi-la seria imprimir uma tarefa.
       */}
      <FullBlock title={t("reports.gateway.title")}>
        <GatewayStatementSection gateway={d.payments.gateway} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.cash")}>
        <CashPanel d={d.cash} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.products")}>
        <ProductsPanel d={d.products} />
      </FullBlock>
      <FullBlock title={t("reports.full.categories")}>
        <ReportTable
          columns={[
            t("reports.columns.category"),
            t("reports.columns.qty"),
            t("reports.columns.revenue"),
            "%",
          ]}
          rows={d.categories.categories.map((c) => [
            c.category,
            String(c.quantitySold),
            money(c.revenueCents),
            `${c.percent}%`,
          ])}
          empty={t("reports.products.empty")}
        />
      </FullBlock>
      <FullBlock title={t("reports.tabs.tables")}>
        <TablesPanel d={d.tables} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.production")}>
        <ProductionPanel d={d.production} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.inventory")}>
        <InventoryPanel d={d.inventory} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.customers")}>
        <CustomersPanel d={d.customers} />
      </FullBlock>
      <FullBlock title={t("reports.tabs.reservations")}>
        <ReservationsPanel d={d.reservations} />
      </FullBlock>
    </div>
  );
}

/** Um bloco do completo: titulo que sobrevive a impressao, sem quebrar no meio. */
function FullBlock({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rep-full-block">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

type ReportData = {
  overview: Awaited<ReturnType<typeof api.reportOverview>>;
  impact: Awaited<ReturnType<typeof api.impactCockpit>>;
  reconciliation: Awaited<ReturnType<typeof api.reportReconciliation>>;
  consistency: Awaited<ReturnType<typeof api.reportConsistency>>;
  payments: Awaited<ReturnType<typeof api.reportPayments>>;
  /** Mesma leitura de `payments`: o extrato do gateway vem dentro dela. */
  gateway: Awaited<ReturnType<typeof api.reportPayments>>;
  channels: Awaited<ReturnType<typeof api.reportChannels>>;
  products: Awaited<ReturnType<typeof api.reportProducts>>;
  cash: Awaited<ReturnType<typeof api.reportCash>>;
  tables: Awaited<ReturnType<typeof api.reportTables>>;
  production: Awaited<ReturnType<typeof api.reportProduction>>;
  inventory: Awaited<ReturnType<typeof api.reportInventory>>;
  customers: Awaited<ReturnType<typeof api.reportCustomers>>;
  reservations: Awaited<ReturnType<typeof api.reportReservations>>;
};

/* ==========================================================================
   "O DIA" — o relatorio como recado (08/09/2026).
   ==========================================================================
   Uma frase de veredito, tres paragrafos com o numero DENTRO do texto e a
   lista do que pede acao. Nenhum ladrilho: quem quer o painel de numeros abre
   "Visao geral", que continua inteira em /app/reports/overview.

   O dado e o MESMO de la (`/reports/overview`). O que muda e a leitura: o
   diagnostico deixa de ser um canto do topo e vira a segunda secao da tela,
   com a acao ao lado de cada item.
   ========================================================================== */
function DayPanel({
  d,
  onOpenReport,
}: {
  d: ReportData["overview"];
  onOpenReport: (tab: Tab) => void;
}) {
  const { t } = useTranslation();
  const indicators = d.indicators ?? fallbackOverviewIndicators(d);
  const diagnostics =
    d.diagnostics ?? fallbackOverviewDiagnostics(t, d, indicators);
  const stateClass =
    diagnostics.status === "CRITICAL"
      ? "is-critical"
      : diagnostics.status === "ATTENTION"
        ? "is-attention"
        : "is-ok";

  const delta = indicators.receiptsVsClosedBillsDeltaCents;
  const cards =
    d.payments.creditMachineCents +
    d.payments.debitMachineCents +
    d.payments.cardTerminalCreditCents +
    d.payments.cardTerminalDebitCents +
    d.payments.cardOnlineCents;
  const pix = d.payments.pixExternalCents + d.payments.pixOnlineCents;
  const methods = t("reports.day.gotMethods", {
    cash: money(d.payments.cashCents),
    cards: money(cards),
    pix: money(pix),
  });
  // CMV zerado nao e margem cheia: e ausencia de custo. A frase precisa dizer
  // isso, senao a tela declara 100% de margem para uma operacao que so nao
  // baixou estoque.
  const semCmv = d.inventory.cmvCents === 0;

  return (
    <>
      <section className={`rep-verdict ${stateClass}`}>
        <span className="rep-eyebrow">{t("reports.day.eyebrow")}</span>
        <h2>{diagnostics.title}</h2>
        <p>{diagnostics.message}</p>
      </section>

      <dl className="rep-story">
        <div className="rep-story-part">
          <dt>{t("reports.day.inTitle")}</dt>
          <dd>
            <strong>{money(d.sales.netSalesCents)}</strong>
            <p>
              {t("reports.day.inBody", {
                count: d.sales.billsClosed,
                ticket: money(d.sales.averageTicketCents),
              })}
            </p>
          </dd>
        </div>
        <div className={delta === 0 ? "rep-story-part" : "rep-story-part is-off"}>
          <dt>{t("reports.day.gotTitle")}</dt>
          <dd>
            <strong>{money(d.payments.totalCents)}</strong>
            <p>
              {delta === 0
                ? t("reports.day.gotBodyMatch", { methods })
                : t("reports.day.gotBodyDiff", {
                    delta: signedMoney(delta),
                    methods,
                  })}
            </p>
          </dd>
        </div>
        <div className="rep-story-part">
          <dt>{t("reports.day.leftTitle")}</dt>
          <dd>
            <strong>{money(d.inventory.marginCents)}</strong>
            <p>
              {semCmv
                ? t("reports.day.leftBodyNoCmv", {
                    cmv: money(d.inventory.cmvCents),
                  })
                : t("reports.day.leftBody", {
                    percent: indicators.grossMarginPercent,
                    cmv: money(d.inventory.cmvCents),
                  })}
            </p>
          </dd>
        </div>
      </dl>

      <section className="rep-attention">
        <span className="rep-eyebrow">
          {t("reports.day.attentionEyebrow", {
            count: diagnostics.items.length,
          })}
        </span>
        {diagnostics.items.length === 0 ? (
          <article className="rep-diagnostic is-low">
            <div>
              <strong>{t("reports.day.calmTitle")}</strong>
            </div>
            <p>{t("reports.day.calmBody")}</p>
          </article>
        ) : (
          <div className="rep-attention-list">
            {diagnostics.items.map((item) => (
              <article
                key={item.key}
                className={`rep-diagnostic is-${item.severity.toLowerCase()}`}
              >
                <div>
                  <span>{severityUiLabel(t, item.severity)}</span>
                  <strong>{item.title}</strong>
                </div>
                <p>{item.message}</p>
                <small>{item.action}</small>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rep-drawers">
        <span className="rep-eyebrow">{t("reports.day.groupsEyebrow")}</span>
        <div className="rep-drawers-grid">
          {detailGroups.map((group) => (
            <button
              key={group.id}
              type="button"
              onClick={() => onOpenReport(group.tabs[0] as Tab)}
            >
              <strong>{t(group.labelKey)}</strong>
              <small>
                {t("reports.day.groupCount", { count: group.tabs.length })}
              </small>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

/* ==========================================================================
   "PERGUNTAR" — o relatorio como resposta (08/09/2026).
   ==========================================================================
   A tela abre com uma pergunta em vez de um painel. Cada pergunta e uma
   consulta que a tela JA FAZIA, com outra roupa: um numero, uma frase e a
   fonte que provou. As respostas que interessam vao para uma pilha, e a pilha
   vira o documento — e a resposta literal ao pedido de "gerar relatorio sobre
   o que eu quiser".

   As perguntas que se respondem com a visao geral nao pedem nada ao servidor:
   o painel ja recebe `d`. As outras duas (produtos, canais) pedem a sua fonte
   SO quando escolhidas — nao ha consulta especulativa.
   ========================================================================== */
type AskId = "income" | "reconcile" | "best" | "margin" | "channel";

type AskAnswer = { id: AskId; value: string; detail: string; source: string };

const askQuestions: { id: AskId; labelKey: string; tab: Tab }[] = [
  { id: "income", labelKey: "reports.ask.q.income", tab: "overview" },
  { id: "reconcile", labelKey: "reports.ask.q.reconcile", tab: "reconciliation" },
  { id: "best", labelKey: "reports.ask.q.best", tab: "products" },
  { id: "margin", labelKey: "reports.ask.q.margin", tab: "inventory" },
  { id: "channel", labelKey: "reports.ask.q.channel", tab: "channels" },
];

function AskPanel({
  d,
  token,
  range,
  onOpenReport,
}: {
  d: ReportData["overview"];
  token: string | null;
  range: ReportRange;
  onOpenReport: (tab: Tab) => void;
}) {
  const { t } = useTranslation();
  const [asked, setAsked] = useState<AskId>("income");
  const [stack, setStack] = useState<AskAnswer[]>([]);

  const question = askQuestions.find((item) => item.id === asked);
  const needsProducts = asked === "best";
  const needsChannels = asked === "channel";

  const products = useQuery({
    queryKey: ["report", "ask-products", range.from, range.to],
    queryFn: () => api.reportProducts(token as string, range),
    enabled: Boolean(token) && needsProducts,
    staleTime: 60_000,
  });
  const channels = useQuery({
    queryKey: ["report", "ask-channels", range.from, range.to],
    queryFn: () => api.reportChannels(token as string, range),
    enabled: Boolean(token) && needsChannels,
    staleTime: 60_000,
  });

  const loading =
    (needsProducts && products.isLoading) ||
    (needsChannels && channels.isLoading);

  const indicators = d.indicators ?? fallbackOverviewIndicators(d);
  const answer = buildAskAnswer(t, asked, {
    d,
    indicators,
    products: products.data ?? null,
    channels: channels.data ?? null,
  });

  const inStack = stack.some((item) => item.id === asked);

  return (
    <section className="rep-ask">
      <div className="rep-ask-head">
        <span className="rep-eyebrow">{t("reports.ask.eyebrow")}</span>
        <p>{t("reports.ask.lead")}</p>
      </div>

      <div
        className="rep-ask-chips"
        role="group"
        aria-label={t("reports.ask.questionsAria")}
      >
        {askQuestions.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={asked === item.id}
            className={asked === item.id ? "is-active" : ""}
            onClick={() => setAsked(item.id)}
          >
            {t(item.labelKey)}
          </button>
        ))}
      </div>

      <article className="rep-ask-answer" aria-live="polite" aria-busy={loading}>
        {loading || !answer ? (
          <p className="rep-ask-loading">{t("reports.ask.loading")}</p>
        ) : (
          <>
            <strong>{answer.value}</strong>
            <p>{answer.detail}</p>
            <footer>
              <span>
                {t("reports.ask.source")}: <code>{answer.source}</code>
              </span>
              <span>
                {t("reports.ask.period")}:{" "}
                <code>
                  {range.from === range.to
                    ? range.from
                    : `${range.from} — ${range.to}`}
                </code>
              </span>
              {question && (
                <button type="button" onClick={() => onOpenReport(question.tab)}>
                  {t("reports.ask.openDetail")}
                </button>
              )}
            </footer>
          </>
        )}
      </article>

      <div className="rep-ask-stack">
        <span>
          {stack.length === 0
            ? t("reports.ask.stackEmpty")
            : t("reports.ask.stack", { count: stack.length })}
        </span>
        <div className="rep-ask-stack-actions">
          <button
            type="button"
            disabled={!answer || loading || inStack}
            onClick={() => answer && setStack((list) => [...list, answer])}
          >
            {inStack ? t("reports.ask.added") : t("reports.ask.add")}
          </button>
          <button
            type="button"
            disabled={stack.length === 0}
            onClick={() => setStack([])}
          >
            {t("reports.ask.clear")}
          </button>
          <button
            type="button"
            className="is-primary"
            disabled={stack.length === 0}
            onClick={() => downloadAskReport(t, stack, range)}
          >
            {t("reports.ask.generate")}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * A resposta de cada pergunta. Uma funcao pura: recebe o que ja foi lido e
 * devolve numero, frase e fonte — nada aqui consulta nada.
 *
 * O caso "sem leitura" e uma RESPOSTA, nao um vazio: quando o CMV e zero
 * porque nao houve baixa de estoque, a margem de 100% nao e resultado, e a
 * frase diz isso em vez de imprimir o numero como se fosse conclusao.
 */
function buildAskAnswer(
  t: Translator,
  id: AskId,
  input: {
    d: ReportData["overview"];
    indicators: NonNullable<ReportData["overview"]["indicators"]>;
    products: ReportData["products"] | null;
    channels: ReportData["channels"] | null;
  },
): AskAnswer | null {
  const { d, indicators, products, channels } = input;
  if (id === "income") {
    return {
      id,
      value: money(d.sales.netSalesCents),
      detail: t("reports.ask.a.incomeDetail", {
        count: d.sales.billsClosed,
        ticket: money(d.sales.averageTicketCents),
        gross: money(d.sales.grossSalesCents),
        discount: money(d.sales.discountCents),
      }),
      source: t("reports.ask.a.incomeSource"),
    };
  }
  if (id === "reconcile") {
    const delta = indicators.receiptsVsClosedBillsDeltaCents;
    return {
      id,
      value: delta === 0 ? money(d.payments.totalCents) : signedMoney(delta),
      detail:
        delta === 0
          ? t("reports.ask.a.reconcileMatch", {
              received: money(d.payments.totalCents),
              net: money(d.sales.netSalesCents),
            })
          : t("reports.ask.a.reconcileDiff", {
              received: money(d.payments.totalCents),
              net: money(d.sales.netSalesCents),
              delta: signedMoney(delta),
            }),
      source: t("reports.ask.a.reconcileSource"),
    };
  }
  if (id === "margin") {
    const semCmv = d.inventory.cmvCents === 0;
    return {
      id,
      /*
       * "Sem leitura" e a RESPOSTA, nao um vazio. Repetir a pergunta no lugar
       * do numero (era o que estava aqui) deixava o titulo dizendo "Onde perdi
       * margem?" sobre a frase que explica por que nao da para saber.
       */
      value: semCmv
        ? t("reports.ask.a.noReading")
        : money(d.inventory.marginCents),
      detail: semCmv
        ? t("reports.ask.a.marginNoCmv", {
            cmv: money(d.inventory.cmvCents),
            percent: indicators.grossMarginPercent,
          })
        : t("reports.ask.a.marginDetail", {
            margin: money(d.inventory.marginCents),
            percent: indicators.grossMarginPercent,
            cmv: money(d.inventory.cmvCents),
            cmvPercent: d.inventory.cmvPercent,
            waste: money(d.inventory.wasteCostCents),
          }),
      source: t("reports.ask.a.marginSource"),
    };
  }
  if (id === "best") {
    if (!products) return null;
    const top = [...products.products].sort(
      (a, b) => b.quantitySold - a.quantitySold,
    )[0];
    return {
      id,
      value: top ? String(top.quantitySold) : String(d.sales.itemsSold),
      detail: top
        ? t("reports.ask.a.bestDetail", {
            name: top.name,
            qty: top.quantitySold,
            revenue: money(top.revenueCents),
          })
        : t("reports.ask.a.bestEmpty"),
      source: t("reports.ask.a.bestSource"),
    };
  }
  if (!channels) return null;
  const top = [...channels.channels].sort((a, b) => b.orders - a.orders)[0];
  return {
    id,
    value: top ? String(top.orders) : String(channels.totals.orders),
    detail: top
      ? t("reports.ask.a.channelDetail", {
          name: channelOriginLabel(t, top.origin),
          count: top.orders,
          revenue: money(top.revenueCents),
        })
      : t("reports.ask.a.channelEmpty"),
    source: t("reports.ask.a.channelSource"),
  };
}

/** A pilha vira um CSV com a pergunta, a resposta, a leitura e a fonte. */
function downloadAskReport(
  t: Translator,
  stack: AskAnswer[],
  range: ReportRange,
) {
  const columns = [
    t("reports.ask.csvQuestion"),
    t("reports.ask.csvAnswer"),
    t("reports.ask.csvDetail"),
    t("reports.ask.csvSource"),
  ];
  const rows = stack.map((item) => {
    const question = askQuestions.find((q) => q.id === item.id);
    return [
      question ? t(question.labelKey) : item.id,
      item.value,
      item.detail,
      item.source,
    ];
  });
  downloadCsv(`relatorio-${range.from}-${range.to}`, columns, rows);
}

function OverviewPanelV2({ d }: { d: ReportData["overview"] }) {
  const { t } = useTranslation();
  const indicators = d.indicators ?? fallbackOverviewIndicators(d);
  const diagnostics =
    d.diagnostics ?? fallbackOverviewDiagnostics(t, d, indicators);
  const diagnosticClass =
    diagnostics.status === "CRITICAL"
      ? "is-critical"
      : diagnostics.status === "ATTENTION"
        ? "is-attention"
        : "is-ok";
  const paymentDelta = indicators.receiptsVsClosedBillsDeltaCents;

  return (
    <>
      <section className={`rep-executive ${diagnosticClass}`}>
        <div className="rep-executive-main">
          <span className="rep-eyebrow">{t("reports.overview.executiveSummary")}</span>
          <h2>{diagnostics.title}</h2>
          <p>{diagnostics.message}</p>
          <div className="rep-executive-facts">
            <span>
              <strong>{money(d.sales.netSalesCents)}</strong>
              {t("reports.overview.facts.netSales")}
            </span>
            <span>
              <strong>{money(d.payments.totalCents)}</strong>
              {t("reports.overview.facts.received")}
            </span>
            <span>
              <strong>{indicators.grossMarginPercent}%</strong>
              {t("reports.overview.facts.grossMargin")}
            </span>
          </div>
        </div>
        <div className="rep-diagnostic-list">
          {diagnostics.items.slice(0, 4).map((item) => (
            <article key={item.key} className={`rep-diagnostic is-${item.severity.toLowerCase()}`}>
              <div>
                <span>{severityUiLabel(t, item.severity)}</span>
                <strong>{item.title}</strong>
              </div>
              <p>{item.message}</p>
              <small>{item.action}</small>
            </article>
          ))}
        </div>
      </section>

      <MetricsGrid
        items={[
          {
            label: t("reports.overview.metrics.netSales"),
            value: money(d.sales.netSalesCents),
            big: true,
            hint: t("reports.overview.metrics.netSalesHint"),
            source: t("reports.overview.sources.bills"),
          },
          {
            label: t("reports.overview.metrics.avgTicket"),
            value: money(d.sales.averageTicketCents),
            hint: t("reports.overview.metrics.avgTicketHint"),
            source: t("reports.overview.sources.bills"),
          },
          {
            label: t("reports.overview.metrics.billsClosed"),
            value: String(d.sales.billsClosed),
            hint: t("reports.overview.metrics.billsClosedHint"),
            source: t("reports.overview.sources.closing"),
          },
          {
            label: t("reports.overview.metrics.itemsSold"),
            value: String(d.sales.itemsSold),
            hint: t("reports.overview.metrics.itemsSoldHint", {
              value: indicators.averageItemsPerBill,
            }),
            source: t("reports.overview.sources.orders"),
          },
          {
            label: t("reports.overview.metrics.received"),
            value: money(d.payments.totalCents),
            hint: t("reports.overview.metrics.receivedHint", {
              percent: indicators.paymentCoveragePercent,
            }),
            source: t("reports.overview.sources.payments"),
            tone: paymentDelta === 0 ? "ok" : "attention",
          },
          {
            label: t("reports.overview.metrics.cmv"),
            value: (
              <>
                {money(d.inventory.cmvCents)}{" "}
                <small className="rep-metric-sub">{d.inventory.cmvPercent}%</small>
              </>
            ),
            hint: t("reports.overview.metrics.cmvHint"),
            source: t("reports.overview.sources.inventory"),
            tone:
              d.inventory.cmvPercent >= 45
                ? "danger"
                : d.inventory.cmvPercent >= 35
                  ? "attention"
                  : "ok",
          },
          {
            label: t("reports.overview.metrics.grossMargin"),
            value: money(d.inventory.marginCents),
            hint: t("reports.overview.metrics.grossMarginHint", {
              percent: indicators.grossMarginPercent,
            }),
            source: t("reports.overview.sources.salesMinusCmv"),
          },
          {
            label: t("reports.overview.metrics.serviceFee"),
            value: money(d.sales.serviceFeeCents),
            hint: t("reports.overview.metrics.serviceFeeHint", {
              percent: indicators.serviceFeePercent,
            }),
            source: t("reports.overview.sources.bills"),
          },
        ]}
      />

      <div className="rep-cols">
        <Section
          title={t("reports.overview.sections.paymentsByMethod")}
          description={t("reports.overview.sections.paymentsByMethodDesc")}
        >
          <Bars
            rows={[
              [t("reports.methods.cash"), d.payments.cashCents],
              [t("reports.methods.credit"), d.payments.creditMachineCents],
              [t("reports.methods.debit"), d.payments.debitMachineCents],
              [t("reports.methods.pix"), d.payments.pixExternalCents],
              // Separado do Pix externo porque responde outra pergunta, e
              // presente porque `totalCents` ja o soma: sem esta barra o
              // grafico nao fecha com o proprio total.
              [t("reports.methods.pixOnline"), d.payments.pixOnlineCents],
              // Pelo mesmo motivo, e nao somado as duas barras de maquininha:
              // aquelas o dono confere no extrato da adquirente dele, esta no
              // extrato do PagSeguro.
              [t("reports.methods.cardOnline"), d.payments.cardOnlineCents],
              // DUAS barras, e pelo mesmo motivo estrutural das anteriores:
              // `totalCents` ja soma estes valores, entao sem elas a soma das
              // barras nao fecha com o total impresso ao lado — e nada avisa.
              //
              // Nao entram nas barras de maquininha acima: aquelas sao o
              // aparelho de OUTRA adquirente, digitado a mao, conferido no
              // extrato dela. Nao entram na de cartao online: aquela e o
              // cartao do link, que nunca encostou em aparelho nenhum. Aqui o
              // cartao encostou na maquininha da casa e quem mandou cobrar foi
              // o sistema — tres origens, tres conferencias.
              //
              // Duas entre si porque debito liquida em D+1 e credito em D+30
              // (ou por parcela). Uma barra unica somaria dinheiro que ja esta
              // na conta com dinheiro que o provedor ainda deve.
              [
                t("reports.methods.cardTerminalCredit"),
                d.payments.cardTerminalCreditCents,
              ],
              [
                t("reports.methods.cardTerminalDebit"),
                d.payments.cardTerminalDebitCents,
              ],
              [t("reports.methods.voucher"), d.payments.voucherCents],
              // AS DUAS ULTIMAS BARRAS existem para o grafico fechar com o
              // proprio total. `totalCents` soma tudo que nao e pendencia; sem
              // elas, um periodo com cortesia ou com pedido pre-pago de canal
              // mostrava barras que somavam menos que o numero ao lado, e nao
              // havia como o dono descobrir a diferenca.
              //
              // Nenhuma das duas e recebimento da casa: cortesia foi perdoada e
              // some da conferencia de caixa; pre-pago de canal esta com o
              // marketplace e vira repasse. Elas aparecem porque estao no total,
              // e nao porque haja dinheiro na gaveta.
              [t("reports.methods.courtesy"), d.payments.courtesyCents],
              [
                t("reports.methods.channelPrepaid"),
                d.payments.channelPrepaidCents,
              ],
            ]}
          />
        </Section>
        <Section
          title={t("reports.overview.sections.operation")}
          description={t("reports.overview.sections.operationDesc")}
        >
          <KeyVals
            rows={[
              [t("reports.overview.keyvals.sessions"), String(d.operations.sessionsCount)],
              [t("reports.overview.keyvals.tablesServed"), String(d.operations.tablesServed)],
              [
                t("reports.overview.keyvals.avgTableTime"),
                t("reports.minutes", { value: d.operations.averageSessionMinutes }),
              ],
              [t("reports.overview.keyvals.ticketsDelivered"), String(d.operations.ticketsDelivered)],
              [t("reports.overview.keyvals.reservations"), String(d.operations.reservationsCount)],
              [t("reports.overview.keyvals.noShows"), String(d.operations.noShowCount)],
              [t("reports.overview.keyvals.losses"), money(d.inventory.wasteCostCents)],
              [t("reports.overview.keyvals.purchases"), money(d.inventory.purchasesCents)],
            ]}
          />
        </Section>
      </div>

      <div className="rep-cols">
        <Section
          title={t("reports.overview.sections.financialReading")}
          description={t("reports.overview.sections.financialReadingDesc")}
        >
          <ReportTable
            columns={[
              t("reports.columns.line"),
              t("reports.columns.value"),
              t("reports.columns.reason"),
            ]}
            rows={[
              [
                t("reports.overview.reading.grossSales"),
                money(d.sales.grossSalesCents),
                t("reports.overview.reading.grossSalesWhy"),
              ],
              [
                t("reports.overview.reading.serviceFee"),
                money(d.sales.serviceFeeCents),
                t("reports.overview.reading.serviceFeeWhy"),
              ],
              [
                t("reports.overview.reading.discounts"),
                money(d.sales.discountCents),
                t("reports.overview.reading.discountsWhy"),
              ],
              [
                t("reports.overview.reading.netSales"),
                money(d.sales.netSalesCents),
                t("reports.overview.reading.netSalesWhy"),
              ],
              [
                t("reports.overview.reading.received"),
                money(d.payments.totalCents),
                t("reports.overview.reading.receivedWhy"),
              ],
              /*
               * QUANTO VOLTOU. So aparece quando o SERVIDOR informa: a
               * retaguarda local refaz todos os outros indicadores a partir do
               * payload e este NAO — somar `PaymentReversal` e leitura de
               * banco. Imprimir "R$ 0,00 devolvido" por nao saber afirmaria
               * que nada voltou, que e a mentira que esta linha existe para
               * impedir.
               */
              ...(indicators.reversedPaymentsCents === undefined
                ? []
                : [
                    [
                      t("reports.overview.reading.reversed"),
                      signedMoney(-indicators.reversedPaymentsCents),
                      t("reports.overview.reading.reversedWhy", {
                        count: indicators.reversedPaymentsCount ?? 0,
                      }),
                    ],
                  ]),
              [
                t("reports.overview.reading.difference"),
                signedMoney(paymentDelta),
                t("reports.overview.reading.differenceWhy"),
              ],
            ]}
            empty={t("reports.overview.reading.empty")}
          />
        </Section>
        <Section
          title={t("reports.overview.sections.whyTrust")}
          description={t("reports.overview.sections.whyTrustDesc")}
        >
          <div className="rep-source-grid">
            {[
              [
                t("reports.overview.trust.sales"),
                t("reports.overview.trust.salesSource"),
                t("reports.overview.trust.salesReason"),
              ],
              [
                t("reports.overview.trust.receipts"),
                t("reports.overview.trust.receiptsSource"),
                t("reports.overview.trust.receiptsReason"),
              ],
              [
                t("reports.overview.trust.cmv"),
                t("reports.overview.trust.cmvSource"),
                t("reports.overview.trust.cmvReason"),
              ],
              [
                t("reports.overview.trust.operation"),
                t("reports.overview.trust.operationSource"),
                t("reports.overview.trust.operationReason"),
              ],
            ].map(([label, source, reason]) => (
              <article key={label}>
                <span>{label}</span>
                <strong>{source}</strong>
                <p>{reason}</p>
              </article>
            ))}
          </div>
        </Section>
      </div>

      <Section
        title={t("reports.overview.sections.alertReasons")}
        description={t("reports.overview.sections.alertReasonsDesc")}
      >
        <div className="rep-reason-list">
          {diagnostics.items.map((item) => (
            <article key={item.key} className={`rep-reason is-${item.severity.toLowerCase()}`}>
              <header>
                <span>{severityUiLabel(t, item.severity)}</span>
                <strong>{item.title}</strong>
              </header>
              <p>{item.reason}</p>
              <small>{t("reports.overview.origin", { source: item.source })}</small>
            </article>
          ))}
        </div>
      </Section>
    </>
  );
}

const severityKey: Record<string, string> = {
  INFO: "reports.severity.info",
  LOW: "reports.severity.low",
  MEDIUM: "reports.severity.medium",
  HIGH: "reports.severity.high",
  CRITICAL: "reports.severity.critical",
};

function ConsistencyPanel({ d }: { d: ReportData["consistency"] }) {
  const { t } = useTranslation();
  const tone =
    d.status === "OK"
      ? "is-ok"
      : d.status === "CRITICAL"
        ? "is-crit"
        : "is-bad";
  const title =
    d.status === "OK"
      ? t("reports.consistency.okTitle")
      : d.status === "CRITICAL"
        ? t("reports.consistency.criticalTitle")
        : t("reports.consistency.attentionTitle");
  return (
    <>
      <div className={`rep-recon-banner ${tone}`}>
        {d.status === "OK" ? (
          <CheckCircle2 size={20} />
        ) : (
          <AlertTriangle size={20} />
        )}
        <div>
          <strong>{title}</strong>
          <span>
            {t("reports.consistency.summary", {
              ok: d.totals.ok,
              checks: d.totals.checks,
              issues: d.totals.issues,
            })}
          </span>
        </div>
      </div>

      <ul className="rep-recon-list">
        {d.checks.map((c) => (
          <li key={c.key} className={c.count > 0 ? "is-bad" : "is-ok"}>
            <span className="rep-recon-icon">
              {c.count > 0 ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
            </span>
            <div className="rep-recon-text">
              <strong>
                {c.label}
                <span className={`rep-sev rep-sev-${c.severity.toLowerCase()}`}>
                  {severityKey[c.severity] ? t(severityKey[c.severity]) : c.severity}
                </span>
              </strong>
              <span>{c.message}</span>
            </div>
            {c.count > 0 && <span className="rep-recon-badge">{c.count}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

function ReconciliationPanel({ d }: { d: ReportData["reconciliation"] }) {
  const { t } = useTranslation();
  const s = d.summary;
  return (
    <>
      <div
        className={
          d.allOk ? "rep-recon-banner is-ok" : "rep-recon-banner is-bad"
        }
      >
        {d.allOk ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
        <div>
          <strong>
            {d.allOk
              ? t("reports.reconciliation.okTitle")
              : t("reports.reconciliation.issuesTitle")}
          </strong>
          <span>
            {d.allOk
              ? t("reports.reconciliation.okMessage")
              : t("reports.reconciliation.issuesMessage")}
          </span>
        </div>
      </div>

      <ul className="rep-recon-list">
        {d.checks.map((c) => (
          <li key={c.key} className={c.ok ? "is-ok" : "is-bad"}>
            <span className="rep-recon-icon">
              {c.ok ? <CheckCircle2 size={17} /> : <XCircle size={17} />}
            </span>
            <div className="rep-recon-text">
              <strong>{c.label}</strong>
              {c.leftLabel && (
                <span>
                  {c.leftLabel}: {money(c.leftCents ?? 0)} · {c.rightLabel}:{" "}
                  {money(c.rightCents ?? 0)} · Δ {money(c.deltaCents ?? 0)}
                </span>
              )}
              {c.note && <span>{c.note}</span>}
            </div>
          </li>
        ))}
      </ul>

      <MetricsGrid
        items={[
          {
            label: t("reports.reconciliation.sales"),
            value: money(s.sales.totalCents),
          },
          { label: t("reports.reconciliation.received"), value: money(s.payments.totalCents) },
          { label: t("reports.reconciliation.inCash"), value: money(s.payments.inCashCents) },
          { label: t("reports.reconciliation.outCash"), value: money(s.payments.outCashCents) },
          { label: t("reports.reconciliation.cmv"), value: money(s.cost.cmvCents) },
          { label: t("reports.reconciliation.purchases"), value: money(s.cost.purchasesCents) },
        ]}
      />
    </>
  );
}

function PaymentsPanel({ d }: { d: ReportData["payments"] }) {
  const { t } = useTranslation();
  const rec = d.reconciliation;
  /*
   * QUANTO VOLTOU, dito em voz alta. `totalCents` ja chega LIQUIDO de estorno
   * do servidor: sem esta linha na folha, o dono le um total menor do que a
   * soma que ele mesmo fez e nao ha nada na tela explicando a diferenca — a
   * segunda pior forma de errar, depois de mostrar o bruto.
   *
   * `?? 0` porque o campo e novo no payload: uma aba aberta contra uma API mais
   * velha nao o recebe, e ali "nenhum estorno conhecido" e a leitura honesta —
   * o total daquela API tambem seria bruto.
   */
  const devolvido = d.reversedCents ?? 0;
  const devolucoes = d.reversedCount ?? 0;
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.payments.total"), value: money(d.totalCents), big: true },
          {
            label: t("reports.payments.reversed"),
            value: money(devolvido),
            tone: devolvido > 0 ? "attention" : undefined,
            hint:
              devolucoes > 0
                ? t("reports.payments.reversedHint", { count: devolucoes })
                : t("reports.payments.reversedNone"),
          },
        ]}
      />
      {rec && (
        <MetricsGrid
          items={[
            { label: t("reports.payments.received"), value: money(rec.receivedCents) },
            { label: t("reports.payments.inCash"), value: money(rec.inCashRegisterCents) },
            { label: t("reports.payments.outCash"), value: money(rec.outsideCashCents) },
            {
              // Fora da gaveta, mas COM destino: a carteira da filial. Somado ao
              // pendente, virava alarme de um dinheiro que ninguem conseguia
              // resolver — a tela de pendencias ja mostra zero para ele.
              label: t("reports.payments.inWallet"),
              value: money(rec.inWalletCents),
            },
            {
              label: t("reports.payments.pendingOutside"),
              value: money(rec.pendingOutsideCents),
            },
          ]}
        />
      )}
      <ReportTable
        columns={[
          t("reports.columns.method"),
          t("reports.columns.payments"),
          t("reports.columns.value"),
          t("reports.columns.reversed"),
          "%",
        ]}
        rows={d.methods.map((m) => {
          /*
           * O BRUTO NAO SE PERDE. `amountCents` ja e liquido do estorno DESTE
           * metodo — quem quiser conferir contra o extrato do provedor precisa
           * do bruto, e ele e a soma dos dois. Fica no title da celula para nao
           * dobrar a largura da tabela com uma coluna que so uma pessoa por mes
           * consulta.
           */
          const devolvido = m.reversedCents ?? 0;
          return [
            methodLabel(t, m.method),
            String(m.count),
            <span
              key="valor"
              title={
                devolvido > 0
                  ? t("reports.payments.grossHint", {
                      value: money(m.amountCents + devolvido),
                    })
                  : undefined
              }
            >
              {money(m.amountCents)}
            </span>,
            devolvido > 0 ? signedMoney(-devolvido) : money(0),
            `${m.percent}%`,
          ];
        })}
        empty={t("reports.payments.empty")}
      />
    </>
  );
}

/**
 * Rotulo do canal. Extraido de `ChannelsPanel` em 08/09/2026 porque a tela
 * "Perguntar" precisa do MESMO nome — dois mapas para a mesma origem viram
 * dois nomes diferentes para o mesmo canal na mesma tela.
 */
function channelOriginLabel(t: Translator, origin: string): string {
  if (origin === "IFOOD") return t("orders.origin.ifood");
  if (origin === "PUBLIC_LINK") return t("orders.origin.publicLink");
  return t("orders.origin.internal");
}

function ChannelsPanel({ d }: { d: ReportData["channels"] }) {
  const { t } = useTranslation();
  const originLabel = (origin: string) => channelOriginLabel(t, origin);
  // Nulo e "nunca chegou nesse marco", nao "zero segundos". Mostrar 0s aqui
  // faria um canal sem nenhuma entrega concluida parecer instantaneo.
  const duration = (seconds: number | null) =>
    seconds === null ? "—" : `${Math.round(seconds / 60)} min`;
  // Mesma regra para dinheiro: comissao nula e "nao informada", nunca R$ 0,00.
  // Imprimir zero aqui afirmaria "canal sem taxa" — exatamente a mentira sobre
  // margem que a comissao configuravel existe para evitar.
  const moneyOrDash = (cents: number | null) =>
    cents === null ? "—" : money(cents);
  // O financeiro vem ANINHADO em `finance` (null para origem sem vinculo de
  // canal, como pedido interno). Ler campo achatado aqui ja imprimiu R$ 0,00
  // em todas as colunas uma vez: undefined nao e null para o moneyOrDash e
  // passa por `?? 0` no formatador — por isso todas as leituras abaixo
  // normalizam para null explicitamente.
  // A coluna "Taxa iFood" SOMA comissao + taxa de pagamento online: e o que
  // sai do bolso do dono para o marketplace por vender pelo app. O breakdown
  // fica no title da celula — somar sem mostrar as partes esconderia qual das
  // duas taxas esta configurada errada. Ambas nulas = nao informada (traco);
  // uma parte nula nao vira zero: soma so o que foi informado e o title diz
  // qual parte falta.
  const channelFeeCents = (
    finance: ReportData["channels"]["channels"][number]["finance"],
  ) => {
    const commission = finance?.commissionCents ?? null;
    const paymentFee = finance?.paymentFeeCents ?? null;
    if (commission === null && paymentFee === null) return null;
    return (commission ?? 0) + (paymentFee ?? 0);
  };
  // O aviso e do iFood: e o unico canal com comissao configuravel hoje, e o
  // caminho da correcao ("configure na conexao") so existe la.
  const missingCommission = d.channels
    .filter((c) => c.origin === "IFOOD")
    .reduce((total, c) => total + (c.finance?.ordersWithoutCommission ?? 0), 0);
  // Pedido sem total informado fica FORA da soma do Bruto: sem este aviso a
  // soma parcial passaria por bruto do canal inteiro e as colunas parariam de
  // fechar entre si sem explicacao.
  const missingTotal = d.channels.reduce(
    (total, c) => total + (c.finance?.ordersWithoutTotal ?? 0),
    0,
  );
  // Estimativa deixa de ser estimativa quando a conciliacao com os eventos
  // financeiros REAIS do parceiro cobriu todos os pedidos do canal. Enquanto
  // qualquer canal tiver reconciledOrders < orders, a nota de estimativa
  // permanece — trocar a nota cedo demais afirmaria numero apurado onde ainda
  // ha palpite.
  const channelsWithFinance = d.channels.filter((c) => c.finance !== null);
  const fullyReconciled =
    channelsWithFinance.length > 0 &&
    channelsWithFinance.every(
      (c) => (c.finance?.reconciledOrders ?? 0) >= c.orders,
    );

  return (
    <>
      {missingCommission > 0 && (
        <div className="rep-channels-warning" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            <strong>
              {t("reports.channels.missingCommissionTitle", {
                count: missingCommission,
              })}
            </strong>
            {t("reports.channels.missingCommissionBody")}
          </span>
        </div>
      )}
      {missingTotal > 0 && (
        <div className="rep-channels-warning" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            <strong>
              {t("reports.channels.missingTotalTitle", {
                count: missingTotal,
              })}
            </strong>
            {t("reports.channels.missingTotalBody")}
          </span>
        </div>
      )}
      <ReportTable
        columns={[
          t("reports.columns.channel"),
          t("reports.columns.channelOrders"),
          t("reports.columns.revenue"),
          t("reports.columns.share"),
          t("reports.columns.channelAvgTicket"),
          t("reports.columns.margin"),
          t("reports.columns.channelGross"),
          t("reports.columns.channelCommission"),
          t("reports.columns.channelDeliveryFee"),
          t("reports.columns.channelNet"),
          t("reports.columns.cancelled"),
          t("reports.columns.acceptTime"),
          t("reports.columns.fulfillTime"),
          t("reports.columns.topProduct"),
        ]}
        rows={d.channels.map((c) => [
          // Chip no padrao ja aceito da marca (#ea1d2c): o pedido do
          // marketplace nao pode se confundir com a identidade da casa.
          c.origin === "IFOOD" ? (
            <i className="rep-origin-badge is-ifood">{originLabel(c.origin)}</i>
          ) : (
            originLabel(c.origin)
          ),
          String(c.orders),
          money(c.revenueCents),
          `${c.revenueSharePercent}%`,
          money(c.averageTicketCents),
          `${c.marginPercent}%`,
          moneyOrDash(c.finance?.grossCents ?? null),
          // Comissao + taxa de pagamento SOMADAS; o breakdown vive no title e
          // o badge diz quantos pedidos ja foram conciliados com o parceiro.
          <span
            className="rep-channel-fee"
            title={t("reports.channels.feeBreakdown", {
              commission: moneyOrDash(c.finance?.commissionCents ?? null),
              paymentFee: moneyOrDash(c.finance?.paymentFeeCents ?? null),
            })}
          >
            {moneyOrDash(channelFeeCents(c.finance))}
            {(c.finance?.reconciledOrders ?? 0) > 0 && (
              <em className="rep-reconciled-badge">
                {t("reports.channels.reconciledBadge", {
                  count: c.finance?.reconciledOrders ?? 0,
                })}
              </em>
            )}
          </span>,
          moneyOrDash(c.finance?.deliveryFeeCents ?? null),
          moneyOrDash(c.finance?.netCents ?? null),
          `${c.cancelledOrders} (${c.cancellationRate}%)`,
          duration(c.medianAcceptanceSeconds),
          duration(c.medianFulfillmentSeconds),
          c.topProducts[0]
            ? `${c.topProducts[0].name} (${c.topProducts[0].quantity})`
            : "—",
        ])}
        empty={t("reports.channels.empty")}
      />
      {/* A nota de estimativa fica junto dos numeros ENQUANTO houver pedido
          nao conciliado: a taxa e configurada na conexao e so vira valor
          apurado quando a conciliacao com os eventos financeiros do parceiro
          cobre o canal inteiro — ai a nota troca para dizer isso. */}
      {fullyReconciled ? (
        <p className="rep-channels-note">
          <Info size={14} aria-hidden="true" />
          {t("reports.channels.reconciledNote")}
        </p>
      ) : (
        <p className="rep-channels-note">
          <Info size={14} aria-hidden="true" />
          {t("reports.channels.estimateNote")}
        </p>
      )}
    </>
  );
}

function ProductsPanel({ d }: { d: ReportData["products"] }) {
  const { t } = useTranslation();
  return (
    <ReportTable
      columns={[
        t("reports.columns.product"),
        t("reports.columns.category"),
        t("reports.columns.qty"),
        t("reports.columns.revenue"),
        t("reports.columns.cost"),
        t("reports.columns.margin"),
        t("reports.columns.marginPercent"),
      ]}
      rows={d.products.map((p) => [
        p.name,
        p.category,
        String(p.quantitySold),
        money(p.revenueCents),
        money(p.costCents),
        money(p.marginCents),
        `${p.marginPercent}%`,
      ])}
      empty={t("reports.products.empty")}
    />
  );
}

function CashPanel({ d }: { d: ReportData["cash"] }) {
  const { t } = useTranslation();
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.cash.closedCount"), value: String(d.summary.closedCount) },
          { label: t("reports.cash.withdrawals"), value: money(d.summary.withdrawalsCents) },
          { label: t("reports.cash.positiveDiff"), value: money(d.summary.positiveDifferenceCents) },
          { label: t("reports.cash.negativeDiff"), value: money(d.summary.negativeDifferenceCents) },
        ]}
      />
      <ReportTable
        columns={[
          t("reports.columns.opening"),
          t("reports.columns.openedBy"),
          t("reports.columns.closedBy"),
          t("reports.columns.expected"),
          t("reports.columns.counted"),
          t("reports.columns.difference"),
        ]}
        rows={d.registers.map((r) => [
          r.closedAt ? formatDateTime(r.closedAt) : "—",
          r.openedByUser ?? "—",
          r.closedByUser ?? "—",
          money(r.expectedCashCents),
          money(r.countedCashCents),
          money(r.differenceCents),
        ])}
        empty={t("reports.cash.empty")}
      />
    </>
  );
}

function TablesPanel({ d }: { d: ReportData["tables"] }) {
  const { t } = useTranslation();
  return (
    <ReportTable
      columns={[
        t("reports.columns.table"),
        t("reports.columns.sessions"),
        t("reports.columns.totalSold"),
        t("reports.columns.avgTicket"),
        t("reports.columns.avgTime"),
      ]}
      rows={d.tables.map((row) => [
        row.label,
        String(row.sessions),
        money(row.revenueCents),
        money(row.averageTicketCents),
        t("reports.minutes", { value: row.averageMinutes }),
      ])}
      empty={t("reports.tables.empty")}
    />
  );
}

function ProductionPanel({ d }: { d: ReportData["production"] }) {
  const { t } = useTranslation();
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.production.created"), value: String(d.summary.ticketsCreated) },
          { label: t("reports.production.delivered"), value: String(d.summary.ticketsDelivered) },
          {
            label: t("reports.production.avgPrep"),
            value: d.summary.avgPrepMinutes == null ? t("reports.production.noSample") : t("reports.minutes", { value: d.summary.avgPrepMinutes }),
            hint: t("reports.production.samples", { count: d.summary.prepSampleCount, excluded: d.summary.prepExcludedCount }),
          },
          {
            label: t("reports.production.avgToDeliver"),
            value: d.summary.avgToDeliverMinutes == null ? t("reports.production.noSample") : t("reports.minutes", { value: d.summary.avgToDeliverMinutes }),
            hint: t("reports.production.samples", { count: d.summary.toDeliverSampleCount, excluded: d.summary.toDeliverExcludedCount }),
          },
        ]}
      />
      <ReportTable
        columns={[
          t("reports.columns.station"),
          t("reports.columns.tickets"),
          t("reports.production.avgToDeliver"),
        ]}
        rows={d.stations.map((s) => [
          s.station,
          String(s.tickets),
          s.avgMinutes == null ? t("reports.production.noSample") : `${t("reports.minutes", { value: s.avgMinutes })} · ${t("reports.production.samples", { count: s.sampleCount, excluded: s.excludedCount })}`,
        ])}
        empty={t("reports.production.empty")}
      />
    </>
  );
}

function InventoryPanel({ d }: { d: ReportData["inventory"] }) {
  const { t } = useTranslation();
  return (
    <>
      <MetricsGrid
        items={[
          { label: t("reports.inventory.cmv"), value: money(d.cmvCents), big: true },
          { label: t("reports.inventory.losses"), value: money(d.wasteCostCents) },
          { label: t("reports.inventory.purchases"), value: money(d.purchasesCents) },
        ]}
      />
      <Section title={t("reports.inventory.consumptionSection")}>
        <ReportTable
          columns={[
            t("reports.columns.ingredient"),
            t("reports.columns.quantity"),
            t("reports.columns.cost"),
          ]}
          rows={d.consumption.map((c) => [c.name, `${c.quantity} ${c.unit}`, money(c.costCents)])}
          empty={t("reports.inventory.empty")}
        />
      </Section>
    </>
  );
}

function CustomersPanel({ d }: { d: ReportData["customers"] }) {
  const { t } = useTranslation();
  return (
    <ReportTable
      columns={[
        t("reports.columns.customer"),
        t("reports.columns.visits"),
        t("reports.columns.totalSpent"),
        t("reports.columns.avgTicket"),
        t("reports.columns.lastVisit"),
      ]}
      rows={d.customers.map((c) => [
        c.name,
        String(c.visits),
        money(c.totalSpentCents),
        money(c.averageTicketCents),
        c.lastVisitAt ? formatDate(c.lastVisitAt.slice(0, 10)) : "—",
      ])}
      empty={t("reports.customers.empty")}
    />
  );
}

function ReservationsPanel({ d }: { d: ReportData["reservations"] }) {
  const { t } = useTranslation();
  return (
    <MetricsGrid
      items={[
        { label: t("reports.reservations.total"), value: String(d.total), big: true },
        { label: t("reports.reservations.confirmed"), value: String(d.confirmed) },
        { label: t("reports.reservations.seated"), value: String(d.seated) },
        { label: t("reports.reservations.cancelled"), value: String(d.cancelled) },
        { label: t("reports.reservations.noShow"), value: String(d.noShow) },
        { label: t("reports.reservations.conversion"), value: `${d.conversionRate}%` },
        { label: t("reports.reservations.noShowRate"), value: `${d.noShowRate}%` },
      ]}
    />
  );
}

/* ----------------------------------------------------------- shared UI */

function MetricsGrid({
  items,
}: {
  items: {
    label: string;
    value: React.ReactNode;
    big?: boolean;
    hint?: string;
    source?: string;
    tone?: "ok" | "attention" | "danger";
  }[];
}) {
  return (
    <div className="rep-metrics">
      {items.map((m) => (
        <div
          key={m.label}
          className={[
            "rep-metric",
            m.big ? "is-big" : "",
            m.tone ? `is-${m.tone}` : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <div className="rep-metric-top">
            <span>{m.label}</span>
            {m.source && <em>{m.source}</em>}
          </div>
          <strong>{m.value}</strong>
          {m.hint && <small>{m.hint}</small>}
        </div>
      ))}
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rep-section">
      <header className="rep-section-head">
        <h3>{title}</h3>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  );
}

function ReportTable({
  columns,
  rows,
  empty,
}: {
  columns: string[];
  // ReactNode e nao string: a celula de canal carrega o chip de origem do
  // iFood — o mesmo selo vermelho que identifica o marketplace nos pedidos.
  rows: React.ReactNode[][];
  empty: string;
}) {
  if (rows.length === 0) return <div className="cust-muted">{empty}</div>;
  return (
    <div className="rep-table-wrap">
      <table className="rep-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Bars({ rows }: { rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map(([, v]) => v));
  return (
    <div className="rep-bars">
      {rows.map(([label, value]) => (
        <div key={label} className="rep-bar-row">
          <span className="rep-bar-label">{label}</span>
          <span className="rep-bar-track">
            <i style={{ width: `${(value / max) * 100}%` }} />
          </span>
          <span className="rep-bar-value">{money(value)}</span>
        </div>
      ))}
    </div>
  );
}

function KeyVals({ rows }: { rows: [string, string][] }) {
  return (
    <div className="rep-kv">
      {rows.map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}

function Empty() {
  const { t } = useTranslation();
  return <div className="cust-muted">{t("reports.empty")}</div>;
}

/* ----------------------------------------------------------- helpers */

function fallbackOverviewIndicators(
  d: ReportData["overview"],
): NonNullable<ReportData["overview"]["indicators"]> {
  return {
    paymentCoveragePercent:
      d.sales.netSalesCents > 0
        ? Math.round((d.payments.totalCents / d.sales.netSalesCents) * 1000) / 10
        : 0,
    grossMarginPercent:
      d.sales.netSalesCents > 0
        ? Math.round((d.inventory.marginCents / d.sales.netSalesCents) * 1000) / 10
        : 0,
    serviceFeePercent:
      d.sales.grossSalesCents > 0
        ? Math.round((d.sales.serviceFeeCents / d.sales.grossSalesCents) * 1000) / 10
        : 0,
    averageItemsPerBill:
      d.sales.billsClosed > 0
        ? Math.round((d.sales.itemsSold / d.sales.billsClosed) * 10) / 10
        : 0,
    receiptsVsClosedBillsDeltaCents: d.payments.totalCents - d.sales.netSalesCents,
    noShowRate:
      d.operations.reservationsCount > 0
        ? Math.round((d.operations.noShowCount / d.operations.reservationsCount) * 1000) / 10
        : 0,
  };
}

function fallbackOverviewDiagnostics(
  t: Translator,
  d: ReportData["overview"],
  indicators: NonNullable<ReportData["overview"]["indicators"]>,
): NonNullable<ReportData["overview"]["diagnostics"]> {
  const hasPaymentDelta = indicators.receiptsVsClosedBillsDeltaCents !== 0;
  const hasCmvAttention = d.inventory.cmvPercent >= 35;
  const severity: "LOW" | "MEDIUM" | "HIGH" =
    Math.abs(indicators.receiptsVsClosedBillsDeltaCents) >= 5000 ||
    d.inventory.cmvPercent >= 45
      ? "HIGH"
      : hasPaymentDelta || hasCmvAttention || d.inventory.lowStockCount > 0
        ? "MEDIUM"
        : "LOW";

  return {
    status: severity === "HIGH" ? "CRITICAL" : severity === "MEDIUM" ? "ATTENTION" : "OK",
    title:
      severity === "HIGH"
        ? t("reports.overview.fallback.criticalTitle")
        : severity === "MEDIUM"
          ? t("reports.overview.fallback.reviewTitle")
          : t("reports.overview.fallback.healthyTitle"),
    message:
      severity === "LOW"
        ? t("reports.overview.fallback.okMessage")
        : t("reports.overview.fallback.localMessage"),
    items: [
      {
        key: "fallback_overview",
        severity,
        title: hasPaymentDelta
          ? t("reports.overview.fallback.paymentDeltaTitle")
          : hasCmvAttention
            ? t("reports.overview.fallback.cmvTitle")
            : t("reports.overview.fallback.genericTitle"),
        message: hasPaymentDelta
          ? t("reports.overview.fallback.paymentDeltaMessage", {
              delta: signedMoney(indicators.receiptsVsClosedBillsDeltaCents),
            })
          : t("reports.overview.fallback.marginMessage", {
              percent: indicators.grossMarginPercent,
            }),
        reason: t("reports.overview.fallback.reason"),
        action: t("reports.overview.fallback.action"),
        source: "ReportOverview",
      },
    ],
  };
}

function fetchReport(token: string, tab: Tab, range: ReportRange): Promise<unknown> {
  switch (tab) {
    // "O dia" e "Perguntar" leem a MESMA visao geral que a aba "overview":
    // nenhuma consulta nova ao servidor para uma leitura nova na tela. As
    // perguntas que precisam de outra fonte (produtos, canais) chamam a delas
    // sob demanda, dentro do proprio painel.
    case "day":
    case "ask":
    case "overview":
      return api.reportOverview(token, range);
    case "full":
      return api.reportFull(token, range);
    case "impact":
      return api.impactCockpit(token, range);
    case "reconciliation":
      return api.reportReconciliation(token, range);
    case "consistency":
      return api.reportConsistency(token);
    case "payments":
    case "gateway":
      return api.reportPayments(token, range);
    case "channels":
      return api.reportChannels(token, range);
    case "products":
      return api.reportProducts(token, range);
    case "cash":
      return api.reportCash(token, range);
    case "tables":
      return api.reportTables(token, range);
    case "production":
      return api.reportProduction(token, range);
    case "inventory":
      return api.reportInventory(token, range);
    case "customers":
      return api.reportCustomers(token, range);
    case "reservations":
      return api.reportReservations(token, range);
    default:
      return Promise.resolve(null);
  }
}

function exportCsv(t: Translator, tab: Tab, data: unknown) {
  if (!data) return;
  let columns: string[];
  let rows: (string | number)[][];
  const d = data as Record<string, unknown>;

  if (tab === "full") {
    // O completo vira uma planilha de LINHAS, nao de secoes: quem exporta o
    // relatorio inteiro vai abrir isto numa planilha e filtrar. Uma coluna
    // "secao" faz esse filtro existir; doze arquivos separados, nao.
    const full = data as FullReport;
    columns = [
      t("reports.csv.full.section"),
      t("reports.columns.metric"),
      t("reports.columns.value"),
    ];
    rows = fullReportCsvRows(t, full);
  } else if (tab === "impact") {
    columns = [
      t("reports.csv.impact.indicator"),
      t("reports.csv.impact.value"),
      t("reports.csv.impact.unit"),
      t("reports.csv.impact.baseline"),
      t("reports.csv.impact.direction"),
      t("reports.csv.impact.sample"),
      t("reports.csv.impact.coverage"),
      t("reports.csv.impact.quality"),
      t("reports.csv.impact.score"),
      t("reports.csv.impact.formula"),
      t("reports.csv.impact.attribution"),
    ];
    rows = impactMetricRows(data as ImpactCockpitData);
  } else if (tab === "products") {
    columns = [
      t("reports.columns.product"),
      t("reports.columns.category"),
      t("reports.columns.qty"),
      t("reports.columns.revenue"),
      t("reports.columns.cost"),
      t("reports.columns.margin"),
      t("reports.columns.marginPercent"),
    ];
    rows = (d.products as ReportData["products"]["products"]).map((p) => [
      p.name, p.category, p.quantitySold, p.revenueCents / 100, p.costCents / 100, p.marginCents / 100, p.marginPercent,
    ]);
  } else if (tab === "payments") {
    columns = [
      t("reports.columns.method"),
      t("reports.columns.payments"),
      t("reports.columns.value"),
      t("reports.columns.reversed"),
      "%",
    ];
    rows = (d.methods as ReportData["payments"]["methods"]).map((m) => [
      methodLabel(t, m.method), m.count, m.amountCents / 100, (m.reversedCents ?? 0) / 100, m.percent,
    ]);
  } else if (tab === "gateway") {
    /*
     * O extrato sai POR ORIGEM DO DINHEIRO, que e a forma como quem concilia
     * abre a planilha: uma linha por metodo, para casar com o extrato de cada
     * provedor. `unreportedCount` viaja junto porque sem ele a coluna de taxa
     * parece completa quando nao esta.
     */
    const gateway = d.gateway as ReportData["gateway"]["gateway"] | undefined;
    columns = [
      t("reports.columns.method"),
      t("reports.columns.charges"),
      t("reports.columns.gross"),
      t("reports.columns.fee"),
      t("reports.columns.net"),
      t("reports.gateway.unreported"),
    ];
    rows = (gateway?.byMethod ?? []).map((linha) => [
      methodLabel(t, linha.method),
      linha.count,
      linha.grossCents / 100,
      linha.feeCents / 100,
      linha.netCents / 100,
      linha.unreportedCount,
    ]);
  } else if (tab === "cash") {
    columns = [
      t("reports.columns.closedAt"),
      t("reports.columns.openedBy"),
      t("reports.columns.closedBy"),
      t("reports.columns.expected"),
      t("reports.columns.counted"),
      t("reports.columns.difference"),
    ];
    rows = (d.registers as ReportData["cash"]["registers"]).map((r) => [
      r.closedAt ?? "", r.openedByUser ?? "", r.closedByUser ?? "", r.expectedCashCents / 100, r.countedCashCents / 100, r.differenceCents / 100,
    ]);
  } else if (tab === "tables") {
    columns = [
      t("reports.columns.table"),
      t("reports.columns.sessions"),
      t("reports.columns.total"),
      t("reports.columns.avgTicket"),
      t("reports.columns.avgTime"),
    ];
    rows = (d.tables as ReportData["tables"]["tables"]).map((row) => [
      row.label, row.sessions, row.revenueCents / 100, row.averageTicketCents / 100, row.averageMinutes,
    ]);
  } else if (tab === "inventory") {
    columns = [
      t("reports.columns.ingredient"),
      t("reports.columns.quantity"),
      t("reports.columns.unit"),
      t("reports.columns.cost"),
    ];
    rows = (d.consumption as ReportData["inventory"]["consumption"]).map((c) => [
      c.name, c.quantity, c.unit, c.costCents / 100,
    ]);
  } else if (tab === "customers") {
    columns = [
      t("reports.columns.customer"),
      t("reports.columns.visits"),
      t("reports.columns.totalSpent"),
      t("reports.columns.avgTicket"),
    ];
    rows = (d.customers as ReportData["customers"]["customers"]).map((c) => [
      c.name, c.visits, c.totalSpentCents / 100, c.averageTicketCents / 100,
    ]);
  } else {
    columns = [t("reports.columns.metric"), t("reports.columns.value")];
    rows = Object.entries(flatten(d)).map(([k, v]) => [k, v]);
  }

  downloadCsv(`relatorio-${tab}`, columns, rows);
}

/**
 * Escreve o CSV e entrega o arquivo. Extraido de `exportCsv` em 08/09/2026: a
 * tela "Perguntar" gera o relatorio da PILHA de respostas, e duplicar o BOM,
 * o revoke do object URL e a extensao seria duplicar exatamente as tres coisas
 * que ninguem lembra de fazer igual.
 */
function downloadCsv(
  name: string,
  columns: string[],
  rows: (string | number)[][],
) {
  const csv = [columns, ...rows].map(csvRow).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * O completo em linhas planas: secao, indicador, valor.
 *
 * As listas longas (produtos, mesas, clientes) entram como linha por item, nao
 * como um resumo: quem exporta o relatorio inteiro quer os dados brutos para
 * cruzar numa planilha — se quisesse o resumo, leria a tela.
 */
function fullReportCsvRows(t: Translator, d: FullReport): (string | number)[][] {
  const rows: (string | number)[][] = [];
  const push = (section: string, metric: string, value: string | number) =>
    rows.push([section, metric, value]);

  const nowSection = t("reports.full.nowTitle");
  push(nowSection, t("reports.full.now.openSessions"), d.now.openSessions);
  push(nowSection, t("reports.full.now.openBills"), d.now.openBills);
  push(nowSection, t("reports.full.now.production"), d.now.ticketsInProduction);
  push(nowSection, t("reports.full.now.deliveries"), d.now.deliveriesInFlight);
  push(
    nowSection,
    t("reports.full.now.cashRegister"),
    d.now.cashRegisterOpen
      ? t("reports.full.now.cashOpen")
      : t("reports.full.now.cashClosed"),
  );
  push(
    nowSection,
    t("reports.full.now.unresolved"),
    d.now.unresolvedPaymentsCents / 100,
  );

  const overviewSection = t("reports.tabs.overview");
  for (const [key, value] of Object.entries(
    flatten(d.overview as unknown as Record<string, unknown>),
  )) {
    push(overviewSection, key, value);
  }

  const paymentsSection = t("reports.tabs.payments");
  for (const method of d.payments.methods) {
    push(
      paymentsSection,
      methodLabel(t, method.method),
      method.amountCents / 100,
    );
  }

  const productsSection = t("reports.tabs.products");
  for (const product of d.products.products) {
    push(productsSection, product.name, product.revenueCents / 100);
  }

  const tablesSection = t("reports.tabs.tables");
  for (const table of d.tables.tables) {
    push(tablesSection, table.label, table.revenueCents / 100);
  }

  const customersSection = t("reports.tabs.customers");
  for (const customer of d.customers.customers) {
    push(customersSection, customer.name, customer.totalSpentCents / 100);
  }

  const cashSection = t("reports.tabs.cash");
  push(
    cashSection,
    t("reports.cash.closedCount"),
    d.cash.summary.closedCount,
  );
  push(
    cashSection,
    t("reports.cash.positiveDiff"),
    d.cash.summary.positiveDifferenceCents / 100,
  );
  push(
    cashSection,
    t("reports.cash.negativeDiff"),
    d.cash.summary.negativeDifferenceCents / 100,
  );

  return rows;
}

function initialTabFromLocation(): Tab {
  const route = parseDashboardRoute(window.location.pathname);
  if (route?.section === "reports" && route.entity?.type === "report") {
    const candidate = route.entity.id;
    if (tabs.some((item) => item.id === candidate)) return candidate;
  }
  return "day";
}

function flatten(obj: Record<string, unknown>, prefix = ""): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "period") continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(out, flatten(v as Record<string, unknown>, `${prefix}${k}.`));
    } else if (typeof v === "number" || typeof v === "string") {
      out[`${prefix}${k}`] = v;
    }
  }
  return out;
}

function resolvePreset(preset: Preset, custom: ReportRange, now = new Date()): { from: string; to: string } {
  const today = currentBranchDateKey(now);
  switch (preset) {
    case "today": return { from: today, to: today };
    case "yesterday": {
      const yesterday = addCalendarDays(today, -1);
      return { from: yesterday, to: yesterday };
    }
    case "7d": return { from: addCalendarDays(today, -6), to: today };
    case "30d": return { from: addCalendarDays(today, -29), to: today };
    case "month": return { from: `${today.slice(0, 7)}-01`, to: today };
    case "lastMonth": {
      const end = addCalendarDays(`${today.slice(0, 7)}-01`, -1);
      return { from: `${end.slice(0, 7)}-01`, to: end };
    }
    default: return { from: custom.from ?? today, to: custom.to ?? today };
  }
}

function localDate(date: Date): string {
  return currentBranchDateKey(date);
}

function money(cents: number): string {
  return formatCurrency(cents);
}

function signedMoney(cents: number): string {
  if (cents === 0) return money(0);
  return `${cents > 0 ? "+" : "-"}${money(Math.abs(cents))}`;
}

function severityUiLabel(t: Translator, severity: "LOW" | "MEDIUM" | "HIGH"): string {
  return severity === "HIGH"
    ? t("reports.severityFem.high")
    : severity === "MEDIUM"
      ? t("reports.severityFem.medium")
      : t("reports.severityFem.low");
}

function formatDate(value: string): string {
  return fmtDate(value, "UTC");
}

function formatDateTime(value: string): string {
  return fmtDateTime(value);
}

const methodKey: Record<string, string> = {
  CASH: "reports.methods.cash",
  CREDIT_MACHINE: "reports.methods.credit",
  DEBIT_MACHINE: "reports.methods.debit",
  PIX_EXTERNAL: "reports.methods.pix",
  PIX_ONLINE: "reports.methods.pixOnline",
  CARD_ONLINE: "reports.methods.cardOnline",
  /*
   * AS TRES QUE FALTAVAM. O relatorio de pagamentos varre TODO o enum de
   * metodos do servidor, entao a primeira venda por maquininha do sistema ou
   * por pedido pre-pago de canal ja chegava a tabela — com a chave crua
   * ("CARD_TERMINAL_CREDIT") no lugar do nome, porque este mapa parou no enum
   * de antes. O grafico da visao geral ja tinha as barras; a tabela, nao.
   */
  CARD_TERMINAL_CREDIT: "reports.methods.cardTerminalCredit",
  CARD_TERMINAL_DEBIT: "reports.methods.cardTerminalDebit",
  CHANNEL_PREPAID: "reports.methods.channelPrepaid",
  VOUCHER: "reports.methods.voucher",
  COURTESY: "reports.methods.courtesy",
  PENDING: "reports.methods.pending",
};

function methodLabel(t: Translator, method: string): string {
  const key = methodKey[method];
  return key ? t(key) : method;
}
