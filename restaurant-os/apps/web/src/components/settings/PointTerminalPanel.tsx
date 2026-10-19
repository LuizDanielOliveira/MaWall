import { DialogPresence, DialogSurface } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  AlertTriangle,
  CheckCircle2,
  Link2Off,
  PlugZap,
  RefreshCw,
  Search,
  Smartphone,
} from "lucide-react";
import {
  api,
  type PaymentTerminal,
  type PaymentTerminalDevice,
  type PaymentTerminalsView,
  type PaymentTerminalUnpaired,
} from "../../lib/api";
import {
  pointUnavailableReason,
  pointUnavailableTextKey,
  terminalPanelSituation,
} from "../../lib/point-terminal.js";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
/*
 * `formatDateTime` e nao `Date#toLocaleString()`, pelo mesmo motivo do painel
 * vizinho: o segundo le o fuso DO APARELHO, e "confirmada pelo provedor em"
 * com uma hora de diferenca e a unica pista que o lojista tem para decidir se
 * a maquininha esta desligada ou se e a rede da loja que caiu.
 */
import { formatDateTime } from "../../ui/formatters";
import "./point-terminal-panel.css";
import "./personal-workspaces.css";
import { ReceivingPath } from "./ReceivingPath";

type Props = {
  token: string | null;
  canManage: boolean;
};

/** O apelido tem o mesmo teto do DTO (`@MaxLength(40)`): o campo aceitava 60. */
const LABEL_MAX = 40;

/** A acao em voo, escopada ao aparelho: desemparelhar um nao congela os outros. */
type AcaoEmVoo =
  | { kind: "discover" }
  | { kind: "pair" }
  | { kind: "activate"; publicId: string }
  | { kind: "unpair"; publicId: string }
  | null;

/**
 * A TELA DO PAREAMENTO — onde a maquininha vira periferico do sistema.
 *
 * O painel vizinho responde "esta filial recebe dinheiro?". Este responde uma
 * pergunta diferente e que ninguem tinha onde fazer: "quando o garcom tocar em
 * Debito, algum aparelho vai acender?".
 *
 * Sao perguntas separadas porque as respostas se separam na pratica: uma conta
 * vinculada com zero maquininhas pareadas cobra Pix online perfeitamente e nao
 * cobra um centavo no cartao da mesa. Juntar as duas num unico cracha de
 * "tudo certo" foi o que este painel existe para impedir.
 *
 * O estado que ele foi escrito para gritar e o TERCEIRO: pareada, ativa, e em
 * modo autonomo. Nele o sistema manda a cobranca, o aparelho descarta em
 * silencio, e NAO HA ERRO em lugar nenhum — nem aqui, nem na tela do garcom,
 * nem no log. O unico sintoma e um botao que nao faz nada, descoberto com o
 * cliente na frente. Desde 03/09/2026 esse estado e ALCANCAVEL: "Procurar
 * maquininhas" reconcilia o modo real de cada aparelho pareado com o que o
 * provedor lista, e o botao "Ligar o modo integrado" e a saida.
 *
 * Nenhuma credencial atravessa esta tela. O numero de serie aparece e nao e
 * segredo: ele vai impresso embaixo do aparelho, e e como o lojista confere
 * que pareou a maquininha do salao e nao a do balcao.
 */
export function PointTerminalPanel({ token, canManage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [falha, setFalha] = useState<string | null>(null);
  const [nota, setNota] = useState<string | null>(null);
  /*
   * OS APARELHOS QUE O PROVEDOR ACABOU DE LISTAR.
   *
   * Estado local e nao query: e o resultado de uma PERGUNTA para fora, feita
   * por um toque, e nao um retrato do nosso banco. Guardado numa query com
   * chave estavel, ele voltaria sozinho depois do pareamento — e o lojista
   * veria de novo a lista de escolher aparelho sobre uma escolha ja feita.
   */
  const [devices, setDevices] = useState<PaymentTerminalDevice[] | null>(null);
  const [deviceEscolhido, setDeviceEscolhido] = useState<string | null>(null);
  const [apelido, setApelido] = useState("");
  const [confirmandoRemocao, setConfirmandoRemocao] = useState<string | null>(
    null,
  );
  /*
   * TROCAR A MAQUININHA ATIVA pede confirmacao. Parear e reativar desativam a
   * ativa no mesmo instante — o servidor so aceita uma por filial — e a tela
   * nao dizia qual saia do ar, enquanto a acao menos perigosa (desemparelhar)
   * tinha confirmacao.
   */
  const [confirmandoTroca, setConfirmandoTroca] = useState<
    | { kind: "pair"; deviceId: string; label: string }
    | { kind: "activate"; publicId: string; label: string }
    | null
  >(null);
  /*
   * O DESFECHO DO ULTIMO DESPAREAMENTO fica na tela ate o proximo toque: a
   * linha some da lista, e sem isto o lojista nao teria como saber se o
   * aparelho voltou a aceitar valor digitado ou se continua mudo no balcao.
   */
  const [ultimaRemocao, setUltimaRemocao] =
    useState<PaymentTerminalUnpaired | null>(null);

  /*
   * A PAREDE DE RELEASE, LIDA AQUI E NAO SO NO SERVIDOR.
   *
   * `TERMINAL_PAYMENTS` esta atras de `BLK-TEF-001` (bloqueio de HARDWARE: a
   * evidencia que o fecha e venda, queda e retomada em aparelho real). Com ela
   * desligada, `discover`, `pair` e `activate` respondem 404 de proposito — a
   * parede esconde ate a existencia da rota.
   *
   * O que a parede NAO esconde, de proposito, sao `panel` e `unpair`: quem
   * pareou um aparelho antes de ela subir precisa conseguir ver e desfazer. Ate
   * 03/09/2026 este painel trancava a saida junto — com a capability
   * desligada nao montava nem a lista. Agora a consulta monta, a lista e o
   * desemparelhar ficam, e so procurar/parear/reativar somem.
   *
   * `hold` e tratado como carregamento: uma resposta antiga da API, sem o
   * mapa, NUNCA vira "desligado" — esconder o painel por falta de informacao
   * seria a mesma mentira ao contrario.
   */
  const releasePolicy = releaseCapabilityQueryPolicy(
    useEffectiveFeatureFlags(),
    "TERMINAL_PAYMENTS",
  );
  const paredeFechada = releasePolicy === "unavailable";

  const consulta = useQuery({
    queryKey: ["payment-terminals"],
    queryFn: () => api.paymentTerminals.list(token as string),
    enabled: Boolean(token) && releasePolicy !== "hold",
  });

  /**
   * Traduz a recusa do servidor. `POINT_TERMINAL_UNAVAILABLE` chega com um
   * `reason` entre sete, e cada um tem um caminho de saida diferente — tres
   * deles com um botao nesta mesma tela. Colapsar os sete num "indisponivel"
   * mandaria o lojista procurar aparelho quando o problema e a conta.
   */
  function mensagemDe(erro: unknown): string {
    const reason = pointUnavailableReason(erro);
    const chave = pointUnavailableTextKey("settings", reason);
    if (chave) return t(chave);
    return operatorErrorMessage(
      erro,
      t,
      t("settings.pointTerminal.errors.generic"),
    );
  }

  /** Toda resposta traz o retrato inteiro; a tela apenas o adota. */
  function adotarRetrato(retrato: PaymentTerminalsView) {
    queryClient.setQueryData(["payment-terminals"], retrato);
    setFalha(null);
  }

  const procurar = useMutation({
    mutationFn: () => api.paymentTerminals.discover(token as string),
    onSuccess: ({ devices: encontrados, panel }) => {
      adotarRetrato(panel);
      setNota(t("settings.pointTerminal.discover.reconciled"));
      setDevices(encontrados);
      setDeviceEscolhido(encontrados[0]?.id ?? null);
      setApelido(encontrados[0]?.label.slice(0, LABEL_MAX) ?? "");
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  const parear = useMutation({
    mutationFn: ({ deviceId, label }: { deviceId: string; label: string }) =>
      api.paymentTerminals.pair(token as string, deviceId, label),
    onSuccess: (retrato) => {
      adotarRetrato(retrato);
      setNota(null);
      setDevices(null);
      setDeviceEscolhido(null);
      setApelido("");
      setConfirmandoTroca(null);
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  const ativar = useMutation({
    mutationFn: (publicId: string) =>
      api.paymentTerminals.activate(token as string, publicId),
    onSuccess: (retrato) => {
      adotarRetrato(retrato);
      setNota(null);
      setConfirmandoTroca(null);
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  const remover = useMutation({
    mutationFn: (publicId: string) =>
      api.paymentTerminals.unpair(token as string, publicId),
    onSuccess: ({ unpaired, ...retrato }) => {
      adotarRetrato(retrato);
      setNota(null);
      setConfirmandoRemocao(null);
      setUltimaRemocao(unpaired);
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  if (!token) return null;

  if (releasePolicy === "hold" || consulta.isLoading) {
    return (
      <p className="ptp__loading">{t("settings.pointTerminal.loading")}</p>
    );
  }

  if (consulta.isError || !consulta.data) {
    return (
      <div className="ptp">
        <Cabecalho t={t} paredeFechada={paredeFechada} />
        <p className="ptp__failure" role="alert">
          {t("settings.pointTerminal.loadFailed")}
        </p>
        <button
          type="button"
          className="ptp__btn ptp__btn--primary ptp__retry"
          onClick={() => void consulta.refetch()}
        >
          <RefreshCw size={15} aria-hidden="true" />
          {t("common.retry")}
        </button>
      </div>
    );
  }

  const retrato = consulta.data;
  const situacao = terminalPanelSituation(retrato);
  const acaoEmVoo: AcaoEmVoo = procurar.isPending
    ? { kind: "discover" }
    : parear.isPending
      ? { kind: "pair" }
      : ativar.isPending
        ? { kind: "activate", publicId: ativar.variables as string }
        : remover.isPending
          ? { kind: "unpair", publicId: remover.variables as string }
          : null;
  const ativa = retrato.terminals.find((terminal) => terminal.active) ?? null;

  /** Reativar (ou ligar o modo integrado) — com confirmacao se trocar a ativa. */
  function pedirAtivacao(terminal: PaymentTerminal) {
    if (ativa && ativa.publicId !== terminal.publicId) {
      setConfirmandoTroca({
        kind: "activate",
        publicId: terminal.publicId,
        label: terminal.label,
      });
      return;
    }
    ativar.mutate(terminal.publicId);
  }

  function pedirPareamento() {
    if (!deviceEscolhido) return;
    const label = apelido.trim();
    if (ativa) {
      setConfirmandoTroca({ kind: "pair", deviceId: deviceEscolhido, label });
      return;
    }
    parear.mutate({ deviceId: deviceEscolhido, label });
  }

  function confirmarTroca() {
    if (!confirmandoTroca) return;
    if (confirmandoTroca.kind === "pair") {
      parear.mutate({
        deviceId: confirmandoTroca.deviceId,
        label: confirmandoTroca.label,
      });
    } else {
      ativar.mutate(confirmandoTroca.publicId);
    }
  }

  return (
    <div className="ptp pws-receiving" data-ptp-state={situacao}>
      <Cabecalho t={t} paredeFechada={paredeFechada} />
      <ReceivingPath current="terminal" />
      <dl className="pws-facts">
        <div>
          <dt>{t("settings.personalWorkspace.receiving.configured")}</dt>
          <dd>{retrato.terminals.length}</dd>
        </div>
        <div>
          <dt>{t("settings.personalWorkspace.receiving.active")}</dt>
          <dd>
            {ativa?.label ?? t("settings.personalWorkspace.receiving.none")}
          </dd>
        </div>
        <div>
          <dt>{t("settings.personalWorkspace.receiving.release")}</dt>
          <dd>
            {t(
              `settings.personalWorkspace.receiving.${paredeFechada ? "blocked" : "available"}`,
            )}
          </dd>
        </div>
      </dl>
      <p className="ptp__hint">
        {t("settings.personalWorkspace.receiving.deviceHint")}
      </p>

      {paredeFechada ? (
        <div className="ptp__notice" role="status">
          <strong>{t("settings.pointTerminal.releaseOff")}</strong>
          <p>{t("settings.pointTerminal.releaseOffBody")}</p>
          {retrato.terminals.length > 0 && (
            <p>{t("settings.pointTerminal.releaseOffExit")}</p>
          )}
        </div>
      ) : null}

      {falha ? (
        <p className="ptp__failure" role="alert">
          {falha}
        </p>
      ) : null}
      {nota ? (
        <p className="ptp__hint" role="status">
          {nota}
        </p>
      ) : null}

      {ultimaRemocao ? (
        ultimaRemocao.modeRestored === "restored" ? (
          <p className="ptp__hint" role="status" data-ptp-unpaired="restored">
            <CheckCircle2 size={15} aria-hidden="true" />
            {t("settings.pointTerminal.unpair.restored", {
              label: ultimaRemocao.label,
            })}
          </p>
        ) : (
          <p className="ptp__alarm" role="alert" data-ptp-unpaired="failed">
            <AlertTriangle size={16} aria-hidden="true" />
            {t("settings.pointTerminal.unpair.notRestored", {
              label: ultimaRemocao.label,
            })}
          </p>
        )
      ) : null}

      <section className="ptp__card">
        <div className="ptp__status">
          <span className={`ptp__badge ptp__badge--${situacao.toLowerCase()}`}>
            {situacao === "PRONTA" ? (
              <CheckCircle2 size={15} aria-hidden="true" />
            ) : (
              <AlertTriangle size={15} aria-hidden="true" />
            )}
            {t(`settings.pointTerminal.state.${situacao}`)}
          </span>
        </div>

        <p className="ptp__explain">
          {t(`settings.pointTerminal.explain.${situacao}`)}
        </p>

        {situacao === "MODO_AUTONOMO" ? (
          /*
           * O AVISO EM DESTAQUE, e com `role="alert"`.
           *
           * Este e o unico estado desta tela em que TUDO parece certo e nada
           * funciona: a maquininha esta pareada, ativa e listada, e descarta
           * as cobrancas do sistema sem devolver erro. Um paragrafo cinza no
           * meio do painel seria lido como detalhe; quem paga a diferenca e o
           * garcom, no salao, num botao que nao faz nada.
           */
          <p className="ptp__alarm" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            {t("settings.pointTerminal.autonomousWarning")}
          </p>
        ) : null}

        {retrato.terminals.length > 0 ? (
          <ul className="ptp__devices">
            {retrato.terminals.map((terminal) => (
              <Aparelho
                key={terminal.publicId}
                t={t}
                terminal={terminal}
                canManage={canManage}
                paredeFechada={paredeFechada}
                acaoEmVoo={acaoEmVoo}
                confirmandoRemocao={confirmandoRemocao === terminal.publicId}
                onAtivar={() => pedirAtivacao(terminal)}
                onPedirRemocao={() =>
                  setConfirmandoRemocao((atual) =>
                    atual === terminal.publicId ? null : terminal.publicId,
                  )
                }
                onRemover={() => remover.mutate(terminal.publicId)}
                onCancelarRemocao={() => setConfirmandoRemocao(null)}
              />
            ))}
          </ul>
        ) : null}

        {/*
          SEM CONTA VINCULADA NAO HA BOTAO DE PROCURAR.
          Oferece-lo aqui seria um toque que so pode terminar em recusa, sobre
          um problema que se resolve no painel de cima. A explicacao ja diz
          para onde ir; um botao morto ao lado dela diria o contrario.
        */}
        {canManage && !paredeFechada && situacao !== "SEM_CONTA" ? (
          <div className="ptp__actions">
            <button
              type="button"
              className="ptp__btn ptp__btn--primary"
              disabled={acaoEmVoo !== null}
              aria-busy={procurar.isPending}
              onClick={() => procurar.mutate()}
            >
              <Search size={15} aria-hidden="true" />
              {procurar.isPending
                ? t("settings.pointTerminal.actions.discovering")
                : retrato.terminals.length > 0
                  ? t("settings.pointTerminal.actions.rediscover")
                  : t("settings.pointTerminal.actions.discover")}
            </button>
          </div>
        ) : null}
      </section>

      <DialogPresence>
        {confirmandoTroca ? (
          <ConfirmacaoDeTroca
            t={t}
            atual={ativa?.label ?? "—"}
            proxima={confirmandoTroca.label}
            busy={parear.isPending || ativar.isPending}
            onConfirmar={confirmarTroca}
            onCancelar={() => setConfirmandoTroca(null)}
          />
        ) : null}
      </DialogPresence>

      {devices !== null ? (
        <section className="ptp__card ptp__discover">
          <h4>{t("settings.pointTerminal.discover.title")}</h4>

          {devices.length === 0 ? (
            <p className="ptp__explain">
              {t("settings.pointTerminal.discover.empty")}
            </p>
          ) : (
            <ListaDeAparelhos
              t={t}
              devices={devices}
              escolhido={deviceEscolhido}
              apelido={apelido}
              busy={acaoEmVoo !== null}
              pairing={parear.isPending}
              onEscolher={(device) => {
                setDeviceEscolhido(device.id);
                setApelido(device.label.slice(0, LABEL_MAX));
              }}
              onApelido={setApelido}
              onParear={pedirPareamento}
            />
          )}

          {/* O card fecha nos dois ramos: sem aparelho na conta ele so sumia
              depois de outra busca com resultado ou de um recarregamento. */}
          <div className="ptp__actions">
            <button
              type="button"
              className="ptp__btn"
              disabled={acaoEmVoo !== null}
              onClick={() => {
                setDevices(null);
                setDeviceEscolhido(null);
                setApelido("");
              }}
            >
              {t("settings.pointTerminal.actions.cancel")}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/*
 * OS SUBCOMPONENTES MORAM NO MODULO, nao dentro do painel: declarados no corpo
 * do componente ganhavam identidade nova a cada render, e o React desmontava
 * e remontava cada <li> a cada tecla digitada no apelido — o foco dentro do
 * bloco de confirmacao se perdia no meio do caminho.
 */
function Cabecalho({
  t,
  paredeFechada,
}: {
  t: TFunction;
  paredeFechada: boolean;
}) {
  return (
    <header className="ptp__head">
      <span className="cc-kicker">
        <Smartphone size={13} aria-hidden="true" />
        {t("settings.pointTerminal.kicker")}
      </span>
      <h3>{t("settings.pointTerminal.title")}</h3>
      {/* Sob a parede o subtitulo nao promete no presente o que a faixa
          seguinte diz nao estar liberado. */}
      <p>
        {paredeFechada
          ? t("settings.pointTerminal.subtitleReleaseOff")
          : t("settings.pointTerminal.subtitle")}
      </p>
    </header>
  );
}

function Aparelho({
  t,
  terminal,
  canManage,
  paredeFechada,
  acaoEmVoo,
  confirmandoRemocao,
  onAtivar,
  onPedirRemocao,
  onRemover,
  onCancelarRemocao,
}: {
  t: TFunction;
  terminal: PaymentTerminal;
  canManage: boolean;
  paredeFechada: boolean;
  acaoEmVoo: AcaoEmVoo;
  confirmandoRemocao: boolean;
  onAtivar: () => void;
  onPedirRemocao: () => void;
  onRemover: () => void;
  onCancelarRemocao: () => void;
}) {
  /*
   * O CRACHA DE CADA APARELHO responde a pergunta que interessa, e nao a que
   * e facil de responder. "Ativa" nao basta: uma maquininha ativa em modo
   * autonomo esta tao longe de cobrar quanto uma desligada, e a lista
   * precisa dizer isso na linha do aparelho — nao so no resumo de cima,
   * porque com dois aparelhos pareados o resumo nao diz QUAL deles engana.
   */
  const autonoma = !terminal.acceptsRemoteOrders;
  const confirmId = useId();
  const confirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (confirmandoRemocao) confirmRef.current?.focus();
  }, [confirmandoRemocao]);

  const ativando =
    acaoEmVoo?.kind === "activate" && acaoEmVoo.publicId === terminal.publicId;
  const removendo =
    acaoEmVoo?.kind === "unpair" && acaoEmVoo.publicId === terminal.publicId;
  // Outra acao em voo desabilita; a propria acao mostra o rotulo de progresso.
  const ocupado = acaoEmVoo !== null;

  return (
    <li className="ptp__device" data-ptp-device={terminal.publicId}>
      <div className="ptp__device-head">
        <strong>{terminal.label}</strong>
        <span
          className={
            !terminal.active
              ? "ptp__tag ptp__tag--off"
              : autonoma
                ? "ptp__tag ptp__tag--warn"
                : "ptp__tag ptp__tag--ok"
          }
        >
          {!terminal.active || autonoma ? (
            <AlertTriangle size={13} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={13} aria-hidden="true" />
          )}
          {!terminal.active
            ? t("settings.pointTerminal.badges.inactive")
            : autonoma
              ? t("settings.pointTerminal.badges.autonomous")
              : t("settings.pointTerminal.badges.ready")}
        </span>
      </div>

      <dl className="ptp__facts">
        <div>
          <dt>{t("settings.pointTerminal.facts.device")}</dt>
          <dd>
            <code>{terminal.deviceId}</code>
          </dd>
        </div>
        <div>
          <dt>{t("settings.pointTerminal.facts.lastSeen")}</dt>
          <dd>
            {terminal.lastSeenAt
              ? formatDateTime(terminal.lastSeenAt)
              : t("settings.pointTerminal.facts.never")}
          </dd>
        </div>
      </dl>

      {canManage ? (
        <div className="ptp__actions">
          {/* Reativar quando desligada; LIGAR O MODO INTEGRADO quando ativa em
              modo autonomo — e o mesmo `activate` do servidor, que ja liga o
              modo. O estado mais barulhento do painel nao tinha botao de
              saida. Os dois somem sob a parede de release (404 la). */}
          {!paredeFechada && (!terminal.active || autonoma) ? (
            <button
              type="button"
              className="ptp__btn ptp__btn--primary"
              disabled={ocupado}
              aria-busy={ativando}
              onClick={onAtivar}
            >
              <PlugZap size={15} aria-hidden="true" />
              {ativando
                ? terminal.active
                  ? t("settings.pointTerminal.actions.enablingRemote")
                  : t("settings.pointTerminal.actions.activating")
                : terminal.active
                  ? t("settings.pointTerminal.actions.enableRemote")
                  : t("settings.pointTerminal.actions.activate")}
            </button>
          ) : null}
          <button
            type="button"
            className="ptp__btn"
            disabled={ocupado}
            aria-expanded={confirmandoRemocao}
            aria-controls={confirmId}
            onClick={onPedirRemocao}
          >
            <Link2Off size={15} aria-hidden="true" />
            {t("settings.pointTerminal.actions.unpair")}
          </button>
        </div>
      ) : null}

      <DialogPresence>
        {confirmandoRemocao ? (
          <DialogSurface
            as="div"
            className="ptp__confirm"
            id={confirmId}
            ref={confirmRef}
            role="alertdialog"
            aria-labelledby={`${confirmId}-text`}
            tabIndex={-1}
          >
            <p className="ptp__hint" id={`${confirmId}-text`}>
              {t("settings.pointTerminal.unpair.warning")}
            </p>
            <div className="ptp__actions">
              <button
                type="button"
                className="ptp__btn ptp__btn--danger"
                disabled={ocupado}
                aria-busy={removendo}
                onClick={onRemover}
              >
                {removendo
                  ? t("settings.pointTerminal.actions.unpairing")
                  : t("settings.pointTerminal.unpair.confirm")}
              </button>
              <button
                type="button"
                className="ptp__btn"
                disabled={ocupado}
                onClick={onCancelarRemocao}
              >
                {t("settings.pointTerminal.actions.keepPaired")}
              </button>
            </div>
          </DialogSurface>
        ) : null}
      </DialogPresence>
    </li>
  );
}

function ConfirmacaoDeTroca({
  t,
  atual,
  proxima,
  busy,
  onConfirmar,
  onCancelar,
}: {
  t: TFunction;
  atual: string;
  proxima: string;
  busy: boolean;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <DialogSurface
      as="div"
      className="ptp__card ptp__confirm"
      ref={ref}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      tabIndex={-1}
      data-ptp-switch-confirm
    >
      <h4 id={`${id}-title`}>
        {t("settings.pointTerminal.switchActive.title")}
      </h4>
      <p className="ptp__hint" id={`${id}-body`}>
        {t("settings.pointTerminal.switchActive.body", {
          current: atual,
          next: proxima,
        })}
      </p>
      <div className="ptp__actions">
        <button
          type="button"
          className="ptp__btn ptp__btn--primary"
          disabled={busy}
          aria-busy={busy}
          onClick={onConfirmar}
        >
          {t("settings.pointTerminal.switchActive.confirm", { next: proxima })}
        </button>
        <button
          type="button"
          className="ptp__btn"
          disabled={busy}
          onClick={onCancelar}
        >
          {t("settings.pointTerminal.actions.keepCurrent")}
        </button>
      </div>
    </DialogSurface>
  );
}

function ListaDeAparelhos({
  t,
  devices,
  escolhido,
  apelido,
  busy,
  pairing,
  onEscolher,
  onApelido,
  onParear,
}: {
  t: TFunction;
  devices: PaymentTerminalDevice[];
  escolhido: string | null;
  apelido: string;
  busy: boolean;
  pairing: boolean;
  onEscolher: (device: PaymentTerminalDevice) => void;
  onApelido: (value: string) => void;
  onParear: () => void;
}) {
  const hintId = useId();
  const inputId = useId();
  const escolhidoAutonomo =
    escolhido !== null &&
    !devices.find((device) => device.id === escolhido)?.acceptsRemoteOrders;
  const semApelido = apelido.trim().length === 0;

  /*
   * O RADIOGROUP NAVEGA POR SETAS, com um so item tabulavel (roving tabindex):
   * cada radio era um Tab, e o <li> ficava entre o grupo e os radios na arvore
   * de acessibilidade — por isso `role="none"` nele.
   */
  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const keys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"];
    if (!keys.includes(event.key) || devices.length === 0) return;
    event.preventDefault();
    const atual = Math.max(
      0,
      devices.findIndex((device) => device.id === escolhido),
    );
    const delta =
      event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    const proximo = devices[(atual + delta + devices.length) % devices.length];
    if (!proximo) return;
    onEscolher(proximo);
    const alvo = event.currentTarget.querySelector<HTMLButtonElement>(
      `[data-device-id="${CSS.escape(proximo.id)}"]`,
    );
    alvo?.focus();
  }

  return (
    <>
      <ul
        className="ptp__found"
        role="radiogroup"
        aria-label={t("settings.pointTerminal.discover.title")}
        onKeyDown={onKeyDown}
      >
        {devices.map((device, index) => {
          const selecionado =
            escolhido === null ? index === 0 : escolhido === device.id;
          return (
            <li key={device.id} role="none">
              <button
                type="button"
                role="radio"
                aria-checked={escolhido === device.id}
                tabIndex={selecionado ? 0 : -1}
                data-device-id={device.id}
                className={`ptp__found-item ${
                  escolhido === device.id ? "is-active" : ""
                }`}
                onClick={() => onEscolher(device)}
              >
                <span className="ptp__found-label">{device.label}</span>
                <code>{device.id}</code>
                {/*
                  O MODO DO APARELHO APARECE ANTES DO PAREAMENTO.
                  Descobrir depois custa uma volta inteira: parear, achar
                  que acabou, e so saber que nao funciona quando o garcom
                  tentar cobrar de um cliente de verdade.
                */}
                {!device.acceptsRemoteOrders ? (
                  <span className="ptp__tag ptp__tag--warn">
                    <AlertTriangle size={13} aria-hidden="true" />
                    {t("settings.pointTerminal.badges.autonomous")}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>

      {escolhidoAutonomo ? (
        <p className="ptp__alarm" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          {t("settings.pointTerminal.discover.autonomous")}
        </p>
      ) : null}

      <label className="ptp__field" htmlFor={inputId}>
        <span className="ptp__label">
          {t("settings.pointTerminal.discover.labelLabel")}
        </span>
        <input
          id={inputId}
          type="text"
          maxLength={LABEL_MAX}
          required
          aria-invalid={semApelido || undefined}
          aria-describedby={hintId}
          value={apelido}
          placeholder={t("settings.pointTerminal.discover.labelPlaceholder")}
          onChange={(event) => onApelido(event.target.value)}
        />
        <span className="ptp__counter">
          {t("settings.pointTerminal.labelCounter", {
            used: apelido.length,
            max: LABEL_MAX,
          })}
        </span>
      </label>
      {/*
        O BOTAO DE PAREAR FICA CINZA SEM APELIDO, e um botao cinza mudo e a
        mesma promessa vazia de um botao que nao faz nada: quem apagou o campo
        sem querer nao tem como saber por que a acao sumiu. A frase troca de
        lugar com a dica, e nao se soma a ela — e esta LIGADA ao campo e ao
        botao (`aria-describedby`), com `aria-live` para a troca ser ouvida.
      */}
      <p className="ptp__hint" id={hintId} aria-live="polite">
        {semApelido
          ? t("settings.pointTerminal.errors.labelRequired")
          : t("settings.pointTerminal.discover.labelHint")}
      </p>

      <div className="ptp__actions">
        <button
          type="button"
          className="ptp__btn ptp__btn--primary"
          disabled={busy || escolhido === null || semApelido}
          aria-describedby={hintId}
          aria-busy={pairing}
          onClick={onParear}
        >
          {pairing
            ? t("settings.pointTerminal.actions.pairing")
            : t("settings.pointTerminal.actions.pair")}
        </button>
      </div>
    </>
  );
}
