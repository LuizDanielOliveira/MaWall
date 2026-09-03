import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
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
  ApiError,
  api,
  type PaymentTerminal,
  type PaymentTerminalDevice,
  type PaymentTerminalUnpaired,
} from "../../lib/api";
import {
  pointUnavailableReason,
  pointUnavailableTextKey,
  terminalPanelSituation,
} from "../../lib/point-terminal.js";
import { useEffectiveFeatureFlags } from "../../app/feature-flags-context";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
/*
 * `formatDateTime` e nao `Date#toLocaleString()`, pelo mesmo motivo do painel
 * vizinho: o segundo le o fuso DO APARELHO, e "vista pela ultima vez" com uma
 * hora de diferenca e a unica pista que o lojista tem para decidir se a
 * maquininha esta desligada ou se e a rede da loja que caiu.
 */
import { formatDateTime } from "../../ui/formatters";
import "./point-terminal-panel.css";

type Props = {
  token: string | null;
  canManage: boolean;
};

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
 * cliente na frente.
 *
 * Nenhuma credencial atravessa esta tela. O numero de serie aparece e nao e
 * segredo: ele vai impresso embaixo do aparelho, e e como o lojista confere
 * que pareou a maquininha do salao e nao a do balcao.
 */
export function PointTerminalPanel({ token, canManage }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [falha, setFalha] = useState<string | null>(null);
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
   * So que este painel nao sabia disso. Ele montava inteiro, com o titulo
   * "Maquininha da filial" e o botao "Procurar aparelhos", e o lojista clicava
   * para receber um 404 traduzido como falha generica: a tela PROMETIA um
   * pareamento que o servidor recusa por desenho, e o unico jeito de descobrir
   * era tentando. Pior, ela sugeria que o cartao da mesa esta a um clique de
   * funcionar quando ele esta atras de um bloqueio de hardware.
   *
   * `hold` e tratado como carregamento e `mount` desconhecido monta: uma
   * resposta antiga da API, sem o mapa, NUNCA vira "desligado" — esconder o
   * painel por falta de informacao seria a mesma mentira ao contrario.
   */
  const releasePolicy = releaseCapabilityQueryPolicy(
    useEffectiveFeatureFlags(),
    "TERMINAL_PAYMENTS",
  );

  const consulta = useQuery({
    queryKey: ["payment-terminals"],
    queryFn: () => api.paymentTerminals.list(token as string),
    enabled: Boolean(token) && releasePolicy === "mount",
  });

  /**
   * Traduz a recusa do servidor. `POINT_TERMINAL_UNAVAILABLE` chega com um
   * `reason` entre seis, e cada um tem um caminho de saida diferente — tres
   * deles com um botao nesta mesma tela. Colapsar os seis num "indisponivel"
   * mandaria o lojista procurar aparelho quando o problema e a conta.
   */
  function mensagemDe(erro: unknown): string {
    const reason = pointUnavailableReason(erro);
    const chave = pointUnavailableTextKey("settings", reason);
    if (chave) return t(chave);
    if (erro instanceof ApiError) {
      const payload = erro.payload as { message?: string } | null;
      return payload?.message ?? erro.message;
    }
    return t("settings.pointTerminal.errors.generic");
  }

  /** Toda resposta traz o retrato inteiro; a tela apenas o adota. */
  function adotarRetrato(retrato: Awaited<ReturnType<typeof api.paymentTerminals.list>>) {
    queryClient.setQueryData(["payment-terminals"], retrato);
    setFalha(null);
  }

  const procurar = useMutation({
    mutationFn: () => api.paymentTerminals.discover(token as string),
    onSuccess: ({ devices: encontrados }) => {
      setFalha(null);
      setDevices(encontrados);
      setDeviceEscolhido(encontrados[0]?.id ?? null);
      setApelido(encontrados[0]?.label ?? "");
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  const parear = useMutation({
    mutationFn: ({ deviceId, label }: { deviceId: string; label: string }) =>
      api.paymentTerminals.pair(token as string, deviceId, label),
    onSuccess: (retrato) => {
      adotarRetrato(retrato);
      setDevices(null);
      setDeviceEscolhido(null);
      setApelido("");
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  const ativar = useMutation({
    mutationFn: (publicId: string) =>
      api.paymentTerminals.activate(token as string, publicId),
    onSuccess: adotarRetrato,
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  const remover = useMutation({
    mutationFn: (publicId: string) =>
      api.paymentTerminals.unpair(token as string, publicId),
    onSuccess: ({ unpaired, ...retrato }) => {
      adotarRetrato(retrato);
      setConfirmandoRemocao(null);
      setUltimaRemocao(unpaired);
    },
    onError: (erro) => setFalha(mensagemDe(erro)),
  });

  if (!token) return null;

  if (releasePolicy === "unavailable") {
    return (
      <div className="ptp">
        <Cabecalho />
        <p className="ptp__failure" role="status">
          {t("settings.pointTerminal.releaseOff")}
        </p>
        <p className="ptp__explain">
          {t("settings.pointTerminal.releaseOffBody")}
        </p>
      </div>
    );
  }

  if (releasePolicy === "hold" || consulta.isLoading) {
    return <p className="ptp__loading">{t("settings.pointTerminal.loading")}</p>;
  }

  if (consulta.isError || !consulta.data) {
    return (
      <div className="ptp">
        <Cabecalho />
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
  const emTrabalho =
    procurar.isPending ||
    parear.isPending ||
    ativar.isPending ||
    remover.isPending;

  function Cabecalho() {
    return (
      <header className="ptp__head">
        <span className="cc-kicker">
          <Smartphone size={13} aria-hidden="true" />
          {t("settings.pointTerminal.kicker")}
        </span>
        <h3>{t("settings.pointTerminal.title")}</h3>
        <p>{t("settings.pointTerminal.subtitle")}</p>
      </header>
    );
  }

  function Aparelho({ terminal }: { terminal: PaymentTerminal }) {
    /*
     * O CRACHA DE CADA APARELHO responde a pergunta que interessa, e nao a que
     * e facil de responder. "Ativa" nao basta: uma maquininha ativa em modo
     * autonomo esta tao longe de cobrar quanto uma desligada, e a lista
     * precisa dizer isso na linha do aparelho — nao so no resumo de cima,
     * porque com dois aparelhos pareados o resumo nao diz QUAL deles engana.
     */
    const autonoma = !terminal.acceptsRemoteOrders;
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
            {!terminal.active ? (
              <AlertTriangle size={13} aria-hidden="true" />
            ) : autonoma ? (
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
            {!terminal.active ? (
              <button
                type="button"
                className="ptp__btn ptp__btn--primary"
                disabled={emTrabalho}
                onClick={() => ativar.mutate(terminal.publicId)}
              >
                <PlugZap size={15} aria-hidden="true" />
                {t("settings.pointTerminal.actions.activate")}
              </button>
            ) : null}
            <button
              type="button"
              className="ptp__btn"
              disabled={emTrabalho}
              onClick={() =>
                setConfirmandoRemocao((atual) =>
                  atual === terminal.publicId ? null : terminal.publicId,
                )
              }
            >
              <Link2Off size={15} aria-hidden="true" />
              {t("settings.pointTerminal.actions.unpair")}
            </button>
          </div>
        ) : null}

        {confirmandoRemocao === terminal.publicId ? (
          <div className="ptp__confirm">
            <p className="ptp__hint">
              {t("settings.pointTerminal.unpair.warning")}
            </p>
            <div className="ptp__actions">
              <button
                type="button"
                className="ptp__btn ptp__btn--danger"
                disabled={emTrabalho}
                onClick={() => remover.mutate(terminal.publicId)}
              >
                {t("settings.pointTerminal.unpair.confirm")}
              </button>
              <button
                type="button"
                className="ptp__btn"
                disabled={emTrabalho}
                onClick={() => setConfirmandoRemocao(null)}
              >
                {t("settings.pointTerminal.actions.cancel")}
              </button>
            </div>
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <div className="ptp" data-ptp-state={situacao}>
      <Cabecalho />

      {falha ? (
        <p className="ptp__failure" role="alert">
          {falha}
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
              <Aparelho key={terminal.publicId} terminal={terminal} />
            ))}
          </ul>
        ) : null}

        {/*
          SEM CONTA VINCULADA NAO HA BOTAO DE PROCURAR.
          Oferece-lo aqui seria um toque que so pode terminar em recusa, sobre
          um problema que se resolve no painel de cima. A explicacao ja diz
          para onde ir; um botao morto ao lado dela diria o contrario.
        */}
        {canManage && situacao !== "SEM_CONTA" ? (
          <div className="ptp__actions">
            <button
              type="button"
              className="ptp__btn ptp__btn--primary"
              disabled={emTrabalho}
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

      {devices !== null ? (
        <section className="ptp__card ptp__discover">
          <h4>{t("settings.pointTerminal.discover.title")}</h4>

          {devices.length === 0 ? (
            <p className="ptp__explain">
              {t("settings.pointTerminal.discover.empty")}
            </p>
          ) : (
            <>
              <ul
                className="ptp__found"
                role="radiogroup"
                aria-label={t("settings.pointTerminal.discover.title")}
              >
                {devices.map((device) => (
                  <li key={device.id}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={deviceEscolhido === device.id}
                      className={`ptp__found-item ${
                        deviceEscolhido === device.id ? "is-active" : ""
                      }`}
                      onClick={() => {
                        setDeviceEscolhido(device.id);
                        setApelido(device.label);
                      }}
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
                ))}
              </ul>

              {deviceEscolhido &&
              !devices.find((device) => device.id === deviceEscolhido)
                ?.acceptsRemoteOrders ? (
                <p className="ptp__alarm" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  {t("settings.pointTerminal.discover.autonomous")}
                </p>
              ) : null}

              <label className="ptp__field">
                <span className="ptp__label">
                  {t("settings.pointTerminal.discover.labelLabel")}
                </span>
                <input
                  type="text"
                  maxLength={60}
                  value={apelido}
                  placeholder={t(
                    "settings.pointTerminal.discover.labelPlaceholder",
                  )}
                  onChange={(event) => setApelido(event.target.value)}
                />
              </label>
              {/*
                O BOTAO DE PAREAR FICA CINZA SEM APELIDO, e um botao cinza mudo
                e a mesma promessa vazia de um botao que nao faz nada: quem
                apagou o campo sem querer nao tem como saber por que a acao
                sumiu. A frase troca de lugar com a dica, e nao se soma a ela.
              */}
              <p className="ptp__hint">
                {apelido.trim().length === 0
                  ? t("settings.pointTerminal.errors.labelRequired")
                  : t("settings.pointTerminal.discover.labelHint")}
              </p>

              <div className="ptp__actions">
                <button
                  type="button"
                  className="ptp__btn ptp__btn--primary"
                  disabled={
                    emTrabalho || !deviceEscolhido || apelido.trim().length === 0
                  }
                  aria-busy={parear.isPending}
                  onClick={() =>
                    parear.mutate({
                      deviceId: deviceEscolhido as string,
                      label: apelido.trim(),
                    })
                  }
                >
                  {parear.isPending
                    ? t("settings.pointTerminal.actions.pairing")
                    : t("settings.pointTerminal.actions.pair")}
                </button>
                <button
                  type="button"
                  className="ptp__btn"
                  disabled={emTrabalho}
                  onClick={() => {
                    setDevices(null);
                    setDeviceEscolhido(null);
                    setApelido("");
                  }}
                >
                  {t("settings.pointTerminal.actions.cancel")}
                </button>
              </div>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
