import { useRef } from "react";
import { ClipboardList, CloudUpload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { operatorErrorMessage } from "../../../../../lib/operator-error";
import { Button } from "../../../../../ui/components/Button";
import { joinList } from "../../../model/texto";
import { formatMoney } from "../../../model/dinheiro";
import { CasaLinhaChave } from "../../casa-campos";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { IrPara } from "../../pecas/IrPara";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { focoDaConexao } from "./conexoes";
import { CampoLocal, CodigoParaColar, LinhaDaRecusa, LinhaDeAviso, Nota, NumerosDoPlano, Passo } from "./pecas-dos-canais";
import {
  CATALOG_PLAN_TTL_MS,
  CATALOG_REASON_MAX,
  CATALOG_REASON_MIN,
  avisosDoPlano,
  bloqueiosDoPlano,
  contagensDoPlano,
  linhaDoResultado,
  resumoDoResultado,
  riscosDoPlano,
  type FaltaDaPublicacao,
} from "./publicacao";
import type { PublicacaoIfood } from "./use-publicacao-ifood";

/*
 * PUBLICAR NO iFOOD (conceito 4.8), em tres passos numerados:
 *   1. Conferir: "Ver o que muda" (tonal) le o plano ao vivo ("Lendo o cardapio
 *      do iFood..."); os numeros em mono, os bloqueadores com "Abrir no
 *      Cardapio" (o produto aberto no campo que conserta, ou o grupo em
 *      Complementos), os avisos e "O plano vale 5 minutos";
 *   2. Riscos: um reconhecimento por risco (a chave da casa com a frase);
 *   3. Confirmar: o motivo (12 a 500), o codigo desta conexao para colar, a
 *      confirmacao de identidade quando o servidor pede, e "Publicar no iFood
 *      da Caserita" (o dourado da vista, quando a publicacao e a tarefa
 *      aberta), com "Publicando item por item..." e o que falta escrito;
 *   e o resultado item por item, com a palavra do desfecho e "Ver se chegou".
 * Os conflitos dizem o que fazer: "O cardapio mudou durante a revisao. Veja
 * de novo." e "Uma alteracao anterior ainda esta sem confirmacao" (com o
 * caminho para Sem confirmacao). Sem a permissao do cardapio dos canais, o
 * passo 3 diz isso e nao oferece o ritual.
 * Comentario sem acento (catraca de i18n).
 */

const FALTA: Readonly<Record<FaltaDaPublicacao, string>> = {
  riscos: "cardapio.casa.canais.publicar.falta.riscos",
  motivo: "cardapio.casa.canais.publicar.falta.motivo",
  codigo: "cardapio.casa.canais.publicar.falta.codigo",
};

const CAMPO_DO_MOTIVO = "canais.publicar.motivo";
const CAMPO_DO_CODIGO = "canais.publicar.codigo";

export function Publicar({
  conexao,
  nome,
  publicacao,
  dourado,
  aoLer,
  aoIrSemConfirmacao,
}: {
  conexao: ConexaoDaCasa;
  /** "iFood da Caserita". */
  nome: string;
  publicacao: PublicacaoIfood;
  /** O botao de publicar e o dourado da vista (a publicacao e a tarefa aberta). */
  dourado: boolean;
  aoLer: () => void;
  aoIrSemConfirmacao: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { pode, data, abrirProduto, ir } = useCasa();
  const traduzir = (texto: CasaTexto) => t(texto.key, texto.params);
  const raiz = useRef<HTMLDivElement | null>(null);
  const { previa, ritual, conflito } = publicacao;
  const minutos = CATALOG_PLAN_TTL_MS / 60_000;

  const ler = () => {
    aoLer();
    publicacao.lerPlano();
  };

  const contagens = previa ? contagensDoPlano(previa.plan.preview) : [];
  const bloqueios = previa ? bloqueiosDoPlano(previa.plan.blockers, data.allProducts, data.groupsById.values()) : [];
  const avisos = previa ? avisosDoPlano(previa) : [];
  const riscos = previa && ritual.oferecido ? riscosDoPlano(previa, formatMoney) : [];
  const mudancas = previa ? previa.plan.items.some((item) => item.action !== "UNCHANGED") : false;

  /* O botao que nunca morre: sem tudo pronto, leva o foco ao primeiro que falta. */
  const irAoQueFalta = () => {
    const primeira = ritual.faltas[0];
    const alvo =
      primeira === "riscos"
        ? raiz.current?.querySelector<HTMLElement>(".cda-can-riscos input")
        : primeira === "motivo"
          ? raiz.current?.querySelector<HTMLElement>(`[data-campo="${CAMPO_DO_MOTIVO}"]`)
          : primeira === "codigo"
            ? raiz.current?.querySelector<HTMLElement>(`[data-campo="${CAMPO_DO_CODIGO}"]`)
            : null;
    alvo?.focus();
  };

  const recusa =
    publicacao.erro && conflito === null ? operatorErrorMessage(publicacao.erro, t, t("cardapio.casa.canais.publicar.falhou")) : null;

  /* A conexao parada (com erro ou desconectada) nao publica: nada de ritual que termina num botao cinza. */
  if (conexao.papel !== "publica") {
    return (
      <div className="cda-can-ritual" ref={raiz}>
        <Nota>{t("cardapio.casa.canais.publicar.parada")}</Nota>
        {publicacao.resultado ? <ResultadoDaPublicacao publicacao={publicacao} conexao={conexao} /> : null}
      </div>
    );
  }

  return (
    <div className="cda-can-ritual" ref={raiz}>
      <Passo numero={1} titulo={t("cardapio.casa.canais.passo.conferir")} campo={focoDaConexao("publicar", conexao.publicId)}>
        <div className="cda-can-acoes">
          <Button
            variant="secondary"
            iconLeft={<ClipboardList size={16} aria-hidden="true" />}
            state={publicacao.lendo ? "loading" : "idle"}
            data-campo={focoDaConexao("ler", conexao.publicId)}
            data-inv="11.publicar V7.publicar P2"
            onClick={ler}
          >
            {t("cardapio.casa.canais.publicar.ver")}
          </Button>
        </div>
        {publicacao.lendo ? (
          <p className="cda-can-nota" role="status">
            {t("cardapio.casa.canais.publicar.lendo")}
          </p>
        ) : publicacao.erroDaLeitura ? (
          <LinhaDaRecusa
            texto={operatorErrorMessage(publicacao.erroDaLeitura, t, t("cardapio.casa.canais.publicar.falhouLer"))}
            tentar={{ rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: ler }}
          />
        ) : previa ? (
          <div className="cda-can-plano" data-vencido={publicacao.vencido || undefined}>
            {!previa.plan.items.length ? (
              <Nota>{t("cardapio.casa.canais.publicar.vazio")}</Nota>
            ) : !mudancas ? (
              <Nota>{t("cardapio.casa.canais.publicar.nada")}</Nota>
            ) : (
              <NumerosDoPlano
                rotulo={t("cardapio.casa.canais.publicar.numeros")}
                itens={contagens.map((item) => ({ id: item.id, n: item.n, texto: t(item.rotulo, { count: item.n }) }))}
              />
            )}
            {bloqueios.length ? (
              <div className="cda-can-bloqueios">
                <p className="cda-can-aviso">{t("cardapio.casa.canais.publicar.impedem")}</p>
                <ul className="cda-can-lista" data-simetria="livre">
                  {bloqueios.map((bloqueio) => {
                    const alvo = bloqueio.alvo;
                    return (
                      <li key={bloqueio.chave} className="cda-can-lista__item">
                        <span className="cda-can-lista__texto">{traduzir(bloqueio.texto)}</span>
                        {alvo ? (
                          <IrPara
                            rotulo={t("cardapio.casa.canais.publicar.abrirNoCardapio")}
                            aoIr={() =>
                              alvo.tipo === "produto"
                                ? abrirProduto(alvo.produto, { bloco: "nome", foco: alvo.foco })
                                : ir({ area: "complementos", grupo: alvo.grupo })
                            }
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
            {avisos.map((aviso) => (
              <Nota key={`${aviso.key}:${String(aviso.params?.nome ?? "")}`}>{traduzir(aviso)}</Nota>
            ))}
            {publicacao.vencido ? (
              <LinhaDeAviso texto={t("cardapio.casa.canais.publicar.venceu", { minutos })} papel="alert" />
            ) : mudancas ? (
              <Nota>{t("cardapio.casa.canais.publicar.vale", { minutos })}</Nota>
            ) : null}
            {conflito === "mudou" ? <LinhaDaRecusa texto={t("cardapio.casa.canais.publicar.conflito.mudou")} /> : null}
            {conflito === "semConfirmacao" ? (
              <p className="cda-can-recusa" role="alert">
                <span className="cda-can-recusa__texto">{t("cardapio.casa.canais.publicar.conflito.semConfirmacao")}</span>
                <IrPara rotulo={t("cardapio.casa.canais.publicar.conflito.verSemConfirmacao")} aoIr={aoIrSemConfirmacao} />
              </p>
            ) : null}
          </div>
        ) : null}
      </Passo>

      <Passo numero={2} titulo={t("cardapio.casa.canais.passo.riscos")}>
        {!ritual.oferecido ? (
          <Nota>{t("cardapio.casa.canais.passo.antes")}</Nota>
        ) : riscos.length ? (
          <div className="cda-can-riscos">
            {riscos.map((risco) => (
              <CasaLinhaChave
                key={risco.id}
                titulo={traduzir(risco.texto)}
                ligado={publicacao.cientes[risco.id]}
                estadoLigado={t("cardapio.casa.canais.risco.ciente")}
                estadoDesligado={t("cardapio.casa.canais.risco.confira")}
                onTrocar={(ciente) => publicacao.marcarCiente(risco.id, ciente)}
              />
            ))}
          </div>
        ) : (
          <Nota>{t("cardapio.casa.canais.risco.nenhum")}</Nota>
        )}
      </Passo>

      <Passo numero={3} titulo={t("cardapio.casa.canais.passo.confirmar")}>
        {ritual.conexaoImpede.length ? (
          <div className="cda-can-bloqueios">
            <p className="cda-can-aviso">{t("cardapio.casa.canais.publicar.conexaoImpede")}</p>
            <ul className="cda-can-lista" data-simetria="livre">
              {ritual.conexaoImpede.map((motivo) => (
                <li key={motivo} className="cda-can-lista__item">
                  <span className="cda-can-lista__texto">{motivo}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : !ritual.oferecido ? (
          <Nota>{t("cardapio.casa.canais.passo.antes")}</Nota>
        ) : !pode.canais ? (
          <Nota>{t("cardapio.casa.estado.canaisSoLeitura")}</Nota>
        ) : (
          <div className="cda-can-confirmar">
            <CampoLocal
              rotulo={t("cardapio.casa.canais.publicar.porQue")}
              valor={publicacao.motivo}
              aoMudar={publicacao.setMotivo}
              max={CATALOG_REASON_MAX}
              linhas={3}
              ajuda={t("cardapio.casa.canais.ritual.motivoAjuda", { min: CATALOG_REASON_MIN, max: CATALOG_REASON_MAX })}
              campo={CAMPO_DO_MOTIVO}
            />
            <CodigoParaColar
              rotulo={t("cardapio.casa.canais.ritual.codigo")}
              codigo={conexao.publicId}
              valor={publicacao.confirmacao}
              aoMudar={publicacao.setConfirmacao}
              ajuda={t("cardapio.casa.canais.publicar.codigoAjuda")}
              naoConfere={t("cardapio.casa.canais.ritual.naoConfere")}
              copiar={t("cardapio.casa.canais.ritual.copiar")}
              copiado={t("cardapio.casa.canais.ritual.copiado")}
              rotuloDoCampo={t("cardapio.casa.canais.ritual.colar")}
              campo={CAMPO_DO_CODIGO}
            />
            {conflito === "confirmar" ? <LinhaDeAviso texto={t("cardapio.casa.estado.confirmeQueEVoce")} papel="alert" /> : null}
            <LinhaDaRecusa texto={recusa} />
            <div className="cda-can-acoes">
              <Button
                variant={dourado ? "primary" : "secondary"}
                iconLeft={<CloudUpload size={16} aria-hidden="true" />}
                state={publicacao.publicando ? "loading" : "idle"}
                aria-disabled={!ritual.podePublicar || undefined}
                data-inv="11.publicar V7.publicar"
                onClick={() => {
                  if (ritual.podePublicar) void publicacao.publicar();
                  else irAoQueFalta();
                }}
              >
                {t("cardapio.casa.canais.publicar.botao", { conexao: nome })}
              </Button>
              {publicacao.publicando ? (
                <span className="cda-can-nota" role="status">
                  {t("cardapio.casa.canais.publicar.publicando")}
                </span>
              ) : null}
            </div>
            {ritual.faltas.length && !publicacao.publicando ? (
              <p className="cda-can-falta">
                {t("cardapio.casa.canais.publicar.falta.frase", { lista: joinList(i18n.language, ritual.faltas.map((falta) => t(FALTA[falta]))) })}
              </p>
            ) : null}
          </div>
        )}
      </Passo>

      {publicacao.resultado ? <ResultadoDaPublicacao publicacao={publicacao} conexao={conexao} /> : null}
    </div>
  );
}

/** O resultado item por item, contado da lista da resposta (nunca do numero do payload). */
function ResultadoDaPublicacao({ publicacao, conexao }: { publicacao: PublicacaoIfood; conexao: ConexaoDaCasa }) {
  const { t } = useTranslation();
  const resultado = publicacao.resultado;
  if (!resultado) return null;
  const traduzir = (texto: CasaTexto) => t(texto.key, texto.params);
  const resumo = resumoDoResultado(resultado);
  const separador = ` ${t("cardapio.casa.comum.separador")} `;
  return (
    <section className="cda-can-resultado" aria-labelledby={`cda-can-resultado-${conexao.publicId}`} data-tem-falha={resumo.temFalha || undefined}>
      <h4
        className="cda-can-resultado__titulo"
        id={`cda-can-resultado-${conexao.publicId}`}
        tabIndex={-1}
        data-campo={focoDaConexao("resultado", conexao.publicId)}
      >
        {t("cardapio.casa.canais.publicar.resultado.titulo")}
      </h4>
      <p className="cda-can-resultado__resumo" role="status">
        {resumo.textos.map(traduzir).join(separador)}
      </p>
      {resultado.requiresReview ? <Nota>{t("cardapio.casa.canais.publicar.resultado.revisar")}</Nota> : null}
      <ul className="cda-can-resultado__lista" data-simetria="livre">
        {resultado.items.map((item) => {
          const linha = linhaDoResultado(item, traduzir);
          return (
            <li key={`${linha.id}:${item.outcome}`} className="cda-can-resultado__item" data-tom={linha.tom}>
              <span className="cda-can-resultado__nome">{linha.nome}</span>
              <span className="cda-can-resultado__palavra">{traduzir(linha.palavra)}</span>
              {linha.detalhe ? <span className="cda-can-resultado__detalhe">{linha.detalhe}</span> : null}
              {linha.foto ? <span className="cda-can-resultado__detalhe">{t("cardapio.casa.canais.publicar.resultado.foto", { motivo: linha.foto })}</span> : null}
            </li>
          );
        })}
      </ul>
      <span className="cda-can-resultado__chegou" data-inv="Q1">
        <LinkParaFora id="verSeChegou" rotulo={t("cardapio.casa.fora.verSeChegou.rotulo")} conexao={conexao.publicId} />
      </span>
    </section>
  );
}
