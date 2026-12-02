import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, type CatalogUncertainCommand } from "../../../../../lib/api";
import { operatorErrorMessage, serverErrorCode } from "../../../../../lib/operator-error";
import { Button } from "../../../../../ui/components/Button";
import { joinList } from "../../../model/texto";
import { CasaLinhaChave } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { enviadaEm } from "./conexoes";
import { CampoLocal, CodigoParaColar, EscolhaSemPadrao, LinhaDaRecusa, LinhaDeAviso, Nota } from "./pecas-dos-canais";
import {
  EVIDENCIA_MAX,
  EVIDENCIA_MIN,
  MOTIVO_MAX,
  MOTIVO_MIN,
  RASCUNHO_VAZIO,
  alvoDoComando,
  faltasDaResolucao,
  tipoDoComando,
  type Conclusao,
  type FaltaDaResolucao,
  type RascunhoDaResolucao,
} from "./sem-confirmacao";
import { chaveDaFalhaDoRegistro, type SemConfirmacao as EstadoDaPendencia } from "./use-sem-confirmacao";

/*
 * SEM CONFIRMACAO (conceito 4.8): as alteracoes que foram ao iFood e ficaram
 * sem resposta. Cada uma diz o que fazia, em quem, e quando foi enviada; com
 * permissao, "Registrar o que aconteceu" abre o registro no lugar (um por
 * vez): "Aplicada" ou "Nao aplicada", a evidencia, o motivo, o codigo da
 * alteracao para colar e a caixa de finalidade. Registrar nunca reenvia nada;
 * a frase do resultado sai da resposta do servidor. A recusa e falha da casa
 * enquanto esta a vista (`gravacao.registrarFalha`, chave
 * "canal:CONEXAO:comando:ID"): o selo diz "Nao foi salvo" e o "Tentar de
 * novo" da pergunta de saida registra de novo; ela sai no sucesso (dentro do
 * acompanhar), ao mudar o registro, no Cancelar e ao desmontar (o registro
 * aberto mora so aqui). O Cancelar desmonta o registro: a resposta que chega
 * depois dele, ou depois de sair da tela, nao tem lugar e nada faz (nem a
 * falha na casa, nem o "Registrada", que fecharia o registro aberto agora).
 * O 409 e a confirmacao de identidade NAO sao falha da casa, por escolha: o
 * 409 diz que a alteracao mudou no meio, entao o rascunho ja nao vale (o
 * "Tentar de novo" dele le de novo e fecha o registro, nunca reenvia; como o
 * conflito da Ordem dos produtos, que traz a de agora e solta o rascunho); a
 * identidade vencida pede o gesto da pessoa no lugar ("Para registrar,
 * confirme que e voce"), como o passo Confirmar da publicacao. Nos dois, a
 * pergunta de saida nao teria o que tentar de novo.
 * O "Ver se chegou" da coluna e do lote chega aqui quando nenhuma publicacao
 * desta visita responde. Esta parte so lista o que ficou sem resposta: a
 * pausa ou o preco que o iFood recusou, ou que ainda esta na fila, nao
 * aparece, e "Nenhuma alteracao sem confirmacao" nao quer dizer "chegou".
 * Por isso a parte termina sempre com o caminho para o diario da conexao
 * (Integracoes, iFood, Atividade), onde esta tudo o que foi enviado e o que
 * voltou com erro (conceito 4.9 e 8.2, Q1 e Q2).
 * Sem a permissao de registrar, a frase de so leitura e neutra (a nota):
 * falta de permissao nao impede vender. As notas sao prosa (a altura e a do
 * texto: `data-simetria="propria"`, a regra da regua).
 * Comentario sem acento (catraca de i18n).
 */

const FALTA: Readonly<Record<FaltaDaResolucao, string>> = {
  conclusao: "cardapio.casa.canais.semConfirmacao.falta.conclusao",
  evidencia: "cardapio.casa.canais.semConfirmacao.falta.evidencia",
  motivo: "cardapio.casa.canais.semConfirmacao.falta.motivo",
  codigo: "cardapio.casa.canais.semConfirmacao.falta.codigo",
  finalidade: "cardapio.casa.canais.semConfirmacao.falta.finalidade",
};

const REGISTRADA: Readonly<Record<Conclusao, string>> = {
  APPLIED: "cardapio.casa.canais.semConfirmacao.registrada.aplicada",
  NOT_APPLIED: "cardapio.casa.canais.semConfirmacao.registrada.naoAplicada",
};

export function SemConfirmacao({
  conexao,
  pendencias,
  dourado,
  aoAbrirRegistro,
}: {
  /** O publicId da conexao (o diario dela, em Integracoes). */
  conexao: string;
  pendencias: EstadoDaPendencia;
  dourado: boolean;
  aoAbrirRegistro: () => void;
}) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const [aberta, setAberta] = useState<string | null>(null);
  const [feito, setFeito] = useState<Conclusao | null>(null);

  if (pendencias.lendo) return <LugarGuardado forma="linhas" quantos={2} />;
  if (pendencias.falhou) {
    return (
      <LinhaDaRecusa
        texto={operatorErrorMessage(pendencias.erroDaLeitura, t, t("cardapio.casa.canais.semConfirmacao.falhou"))}
        tentar={{ rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: pendencias.reler }}
      />
    );
  }

  return (
    <div className="cda-can-pendencias" data-inv="V7.sem-confirmacao Q1">
      {/* O "Ver se chegou" que a ultima publicacao nao responde chega aqui: sem nada a registrar, o foco pousa na nota. */}
      <Nota focavel>{t("cardapio.casa.canais.semConfirmacao.nota")}</Nota>
      {feito ? (
        <p className="cda-can-feito" role="status">
          {t(REGISTRADA[feito])}
        </p>
      ) : null}
      {!pendencias.podeResolver && pendencias.itens.length ? <Nota>{t("cardapio.casa.canais.semConfirmacao.semPermissao")}</Nota> : null}
      {pendencias.itens.length ? (
        <ul className="cda-can-lista cda-can-lista--pendencias" data-simetria="livre">
          {pendencias.itens.map((comando) => {
            const quando = enviadaEm(comando.createdAt);
            const estaAberta = aberta === comando.id;
            const alvo = alvoDoComando(comando, data.allProducts, data.groupsById.values());
            return (
              <li key={comando.id} className="cda-can-pendencia" data-aberta={estaAberta || undefined}>
                <div className="cda-can-pendencia__linha">
                  <span className="cda-can-pendencia__texto">
                    <span className="cda-can-pendencia__tipo">{t(tipoDoComando(comando.type))}</span>
                    <span className="cda-can-pendencia__alvo">{alvo}</span>
                    {quando ? <span className="cda-can-pendencia__quando">{t(quando.key, quando.params)}</span> : null}
                  </span>
                  {pendencias.podeResolver && !estaAberta ? (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setFeito(null);
                        setAberta(comando.id);
                        pendencias.novaTentativa();
                        aoAbrirRegistro();
                      }}
                    >
                      {t("cardapio.casa.canais.semConfirmacao.registrar")}
                    </Button>
                  ) : null}
                </div>
                {estaAberta ? (
                  <RegistroDaPendencia
                    conexao={conexao}
                    comando={comando}
                    alvo={alvo}
                    pendencias={pendencias}
                    dourado={dourado}
                    aoFechar={() => setAberta(null)}
                    aoRegistrar={(conclusao) => {
                      setAberta(null);
                      setFeito(conclusao);
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <Nota>{t("cardapio.casa.canais.semConfirmacao.vazio")}</Nota>
      )}
      {/* Tudo o que foi enviado, e o que voltou com erro, mora no diario da conexao: um toque daqui. */}
      <p className="cda-can-nota" data-simetria="propria">
        {t("cardapio.casa.canais.semConfirmacao.diario")}{" "}
        <LinkParaFora id="verSeChegou" rotulo={t("cardapio.casa.canais.semConfirmacao.diarioIr")} conexao={conexao} />
      </p>
      {pendencias.pagina > 1 || pendencias.temMais ? (
        <div className="cda-can-acoes">
          {pendencias.pagina > 1 ? (
            <Button variant="ghost" onClick={() => pendencias.setPagina(pendencias.pagina - 1)}>
              {t("cardapio.casa.canais.semConfirmacao.anterior")}
            </Button>
          ) : null}
          {pendencias.temMais ? (
            <Button variant="ghost" onClick={() => pendencias.setPagina(pendencias.pagina + 1)}>
              {t("cardapio.casa.canais.semConfirmacao.proxima")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * O que a resposta de registrar diz: a identidade a confirmar, a alteracao que
 * mudou no meio (409, le de novo) ou a recusa, a unica que entra na casa como
 * falha (o "Tentar de novo" dela registra o mesmo rascunho de novo; o 409 e a
 * identidade ficam de fora por escolha, ver o topo).
 */
function tipoDoErro(erro: unknown): "nada" | "identidade" | "mudou" | "recusa" {
  if (!erro) return "nada";
  if (erro instanceof ApiError) {
    const codigo = serverErrorCode(erro);
    if (codigo === "MFA_STEP_UP_REQUIRED" || codigo === "MFA_STEP_UP_CANCELLED") return "identidade";
    if (erro.status === 409) return "mudou";
  }
  return "recusa";
}

function RegistroDaPendencia({
  conexao,
  comando,
  alvo,
  pendencias,
  dourado,
  aoFechar,
  aoRegistrar,
}: {
  /** O publicId da conexao (a chave da falha). */
  conexao: string;
  comando: CatalogUncertainCommand;
  /** O produto ou a opcao da alteracao, como a lista mostra (o nome da falha). */
  alvo: string;
  pendencias: EstadoDaPendencia;
  dourado: boolean;
  aoFechar: () => void;
  aoRegistrar: (conclusao: Conclusao) => void;
}) {
  const { t, i18n } = useTranslation();
  const { gravacao } = useCasa();
  const { acompanhar, registrarFalha } = gravacao;
  const raiz = useRef<HTMLDivElement | null>(null);
  const [rascunho, setRascunho] = useState<RascunhoDaResolucao>(RASCUNHO_VAZIO);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState<unknown>(null);
  const faltas = faltasDaResolucao(comando, rascunho);
  const prefixo = `canais.semConfirmacao.${comando.id}`;

  /* A falha que a recusa registrou na casa: sai no sucesso, ao mudar o
     registro, no Cancelar e ao desmontar (o registro aberto mora so aqui).
     Desmontado (o Cancelar desmonta), nada registra: a falha ficaria sem
     dono e sem lugar na tela (a regra de `useFalhaPorFora`, o gancho da casa em use-gravacao.ts). */
  const falha = useRef<(() => void) | null>(null);
  const vivo = useRef(false);
  const soltarFalha = useCallback(() => {
    const soltar = falha.current;
    falha.current = null;
    soltar?.();
  }, []);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
      soltarFalha();
    };
  }, [soltarFalha]);
  /* O "Tentar de novo" da pergunta de saida registra de novo com o rascunho de agora. */
  const registrarDeNovo = useRef<() => Promise<void>>(async () => undefined);

  /* Mudar o rascunho e outro pedido: a chave de idempotencia muda junto, e a recusa de antes sai. */
  const mudar = (parte: Partial<RascunhoDaResolucao>) => {
    setErro(null);
    soltarFalha();
    setRascunho((antes) => ({ ...antes, ...parte }));
    pendencias.novaTentativa();
  };

  const registrar = async () => {
    if (faltas.length) {
      const primeira = faltas[0];
      const campo =
        primeira === "conclusao"
          ? raiz.current?.querySelector<HTMLElement>(`[data-campo="${prefixo}.conclusao"] button`)
          : primeira === "finalidade"
            ? raiz.current?.querySelector<HTMLElement>(".cda-can-finalidade input")
            : raiz.current?.querySelector<HTMLElement>(`[data-campo="${prefixo}.${primeira}"]`);
      campo?.focus();
      return;
    }
    if (gravando) return;
    setGravando(true);
    const chave = chaveDaFalhaDoRegistro(conexao, comando.id);
    const nome = t("cardapio.casa.canais.semConfirmacao.naoSalvo", { alvo });
    /* Registrar e soltar dentro do acompanhar: a saida que espera nunca ve "nada gravando e nada falho" entre a resposta e a falha. */
    const saida = await acompanhar(async () => {
      const resposta = await pendencias.resolver(comando, rascunho);
      if (!resposta.ok && tipoDoErro(resposta.erro) === "recusa") {
        /* A recusa que chega depois do Cancelar ou de sair da tela nao tem lugar: nao entra na casa. */
        if (vivo.current) falha.current = registrarFalha(chave, nome, () => registrarDeNovo.current());
      } else soltarFalha();
      return resposta;
    });
    /* Desmontado, a resposta nada faz: o "Registrada" do pai fecharia o registro aberto depois do Cancelar (a lista relida ja diz o que mudou). */
    if (!vivo.current) return;
    setGravando(false);
    if (saida.ok) aoRegistrar(saida.conclusao);
    else setErro(saida.erro);
  };
  registrarDeNovo.current = registrar;

  const tipo = tipoDoErro(erro);
  const pedeIdentidade = tipo === "identidade";
  const mudou = tipo === "mudou";
  const recusa = tipo === "recusa" ? operatorErrorMessage(erro, t, t("cardapio.casa.canais.semConfirmacao.falhouRegistrar")) : null;

  return (
    <div className="cda-can-registro" ref={raiz}>
      <Nota>{t("cardapio.casa.canais.semConfirmacao.aviso")}</Nota>
      <div className="cdf-field">
        <div className="cdf-field__top">
          <span className="cdf-field__label">{t("cardapio.casa.canais.semConfirmacao.conclusao")}</span>
        </div>
        <EscolhaSemPadrao<Conclusao>
          rotulo={t("cardapio.casa.canais.semConfirmacao.conclusao")}
          valor={rascunho.conclusao}
          aoEscolher={(conclusao) => mudar({ conclusao })}
          campo={`${prefixo}.conclusao`}
          opcoes={[
            { valor: "APPLIED", rotulo: t("cardapio.casa.canais.semConfirmacao.aplicada") },
            { valor: "NOT_APPLIED", rotulo: t("cardapio.casa.canais.semConfirmacao.naoAplicada") },
          ]}
        />
      </div>
      <CampoLocal
        rotulo={t("cardapio.casa.canais.semConfirmacao.evidencia")}
        valor={rascunho.evidencia}
        aoMudar={(evidencia) => mudar({ evidencia })}
        max={EVIDENCIA_MAX}
        linhas={4}
        ajuda={t("cardapio.casa.canais.semConfirmacao.evidenciaAjuda", { min: EVIDENCIA_MIN, max: EVIDENCIA_MAX })}
        campo={`${prefixo}.evidencia`}
      />
      <CampoLocal
        rotulo={t("cardapio.casa.canais.semConfirmacao.motivo")}
        valor={rascunho.motivo}
        aoMudar={(motivo) => mudar({ motivo })}
        max={MOTIVO_MAX}
        linhas={3}
        ajuda={t("cardapio.casa.canais.ritual.motivoAjuda", { min: MOTIVO_MIN, max: MOTIVO_MAX })}
        campo={`${prefixo}.motivo`}
      />
      <CodigoParaColar
        rotulo={t("cardapio.casa.canais.semConfirmacao.codigo")}
        codigo={comando.id}
        valor={rascunho.codigo}
        aoMudar={(valor) => mudar({ codigo: valor })}
        ajuda={t("cardapio.casa.canais.semConfirmacao.codigoAjuda")}
        naoConfere={t("cardapio.casa.canais.ritual.naoConfere")}
        copiar={t("cardapio.casa.canais.ritual.copiar")}
        copiado={t("cardapio.casa.canais.ritual.copiado")}
        rotuloDoCampo={t("cardapio.casa.canais.ritual.colar")}
        campo={`${prefixo}.codigo`}
      />
      <div className="cda-can-finalidade">
        <CasaLinhaChave
          titulo={t("cardapio.casa.canais.semConfirmacao.finalidade")}
          ligado={rascunho.finalidade}
          estadoLigado={t("cardapio.casa.canais.risco.ciente")}
          estadoDesligado={t("cardapio.casa.canais.risco.confira")}
          onTrocar={(finalidade) => mudar({ finalidade })}
        />
      </div>
      {pedeIdentidade ? <LinhaDeAviso texto={t("cardapio.casa.canais.semConfirmacao.confirmeQueEVoce")} papel="alert" /> : null}
      {mudou ? (
        <LinhaDaRecusa
          texto={t("cardapio.casa.canais.semConfirmacao.mudou")}
          tentar={{
            rotulo: t("cardapio.casa.comum.tentarDeNovo"),
            aoTentar: () => {
              setErro(null);
              pendencias.reler();
              aoFechar();
            },
          }}
        />
      ) : null}
      <LinhaDaRecusa
        texto={recusa}
        tentar={recusa ? { rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: () => void registrar() } : null}
      />
      <div className="cda-can-acoes">
        <Button
          variant={dourado ? "primary" : "secondary"}
          state={gravando ? "loading" : "idle"}
          aria-disabled={faltas.length > 0 || undefined}
          data-inv="V7.sem-confirmacao"
          onClick={() => void registrar()}
        >
          {t("cardapio.casa.canais.semConfirmacao.botao")}
        </Button>
        <Button variant="ghost" onClick={aoFechar}>
          {t("cardapio.casa.canais.semConfirmacao.cancelar")}
        </Button>
      </div>
      {faltas.length && !gravando ? (
        <p className="cda-can-falta">
          {t("cardapio.casa.canais.semConfirmacao.falta.frase", { lista: joinList(i18n.language, faltas.map((falta) => t(FALTA[falta]))) })}
        </p>
      ) : null}
    </div>
  );
}
