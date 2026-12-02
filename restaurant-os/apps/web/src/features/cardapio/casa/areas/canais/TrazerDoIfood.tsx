import { useCallback, useId, useRef, useState } from "react";
import { ChevronDown, CloudDownload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { operatorErrorMessage } from "../../../../../lib/operator-error";
import { Button } from "../../../../../ui/components/Button";
import { joinList } from "../../../model/texto";
import { CasaLinhaChave } from "../../casa-campos";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { IrPara } from "../../pecas/IrPara";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { focoDaConexao } from "./conexoes";
import { CampoLocal, CodigoParaColar, LinhaDaRecusa, LinhaDeAviso, Nota, NumerosDoPlano, Passo } from "./pecas-dos-canais";
import {
  IMPORT_PLAN_TTL_MS,
  IMPORT_REASON_MAX,
  IMPORT_REASON_MIN,
  avisosDaImportacao,
  bloqueiosDaImportacao,
  contagensDaImportacao,
  palavraDaImportacao,
  resumoDaImportacao,
  riscosDaImportacao,
  type FaltaDaImportacao,
} from "./trazer";
import type { TrazerDoIfood as EstadoDeTrazer } from "./use-trazer-do-ifood";

/*
 * TRAZER DO iFOOD (conceito 4.8): o mesmo ritual da publicacao, com a praca
 * dos produtos novos.
 *   - no topo, a regra: "Nada e apagado. Produto que ja existe nao muda nome
 *     nem preco; so completa o que esta vazio.";
 *   1. Conferir: "Ver o que vem" le o iFood ao vivo; os numeros, o que fica
 *      de fora (o item sem nome, com preco invalido ou nome repetido la) e os
 *      avisos (sem estoque, so aqui, teto, precos do canal que ficam);
 *   2. Riscos: o preco do iFood que vira o preco da loja e o casamento so pelo
 *      nome, cada um com o seu reconhecimento;
 *   3. Confirmar: "Praca dos produtos novos" (obrigatoria quando cria produto
 *      e ha praca ligada; a lista fechada se nomeia pelo rotulo e pelo valor,
 *      `aria-labelledby="ID-rotulo ID"`, como CampoCategoria e EscolhaFiscal:
 *      o leitor ouve a praca escolhida), o motivo, o codigo e "Trazer do iFood
 *      da Caserita".
 *   O resultado e o da resposta: o que nasceu, completou e vinculou, o que
 *   ficou para a proxima e os vinculados que esperam a publicacao.
 * Comentario sem acento (catraca de i18n).
 */

const FALTA: Readonly<Record<FaltaDaImportacao, string>> = {
  riscos: "cardapio.casa.canais.trazer.falta.riscos",
  praca: "cardapio.casa.canais.trazer.falta.praca",
  motivo: "cardapio.casa.canais.trazer.falta.motivo",
  codigo: "cardapio.casa.canais.trazer.falta.codigo",
};

const CAMPO_DO_MOTIVO = "canais.trazer.motivo";
const CAMPO_DO_CODIGO = "canais.trazer.codigo";
const CAMPO_DA_PRACA = "canais.trazer.praca";

export function TrazerDoIfood({
  conexao,
  nome,
  trazer,
  dourado,
  aoLer,
}: {
  conexao: ConexaoDaCasa;
  /** "iFood da Caserita". */
  nome: string;
  trazer: EstadoDeTrazer;
  dourado: boolean;
  aoLer: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { pode, ir } = useCasa();
  const traduzir = (texto: CasaTexto) => t(texto.key, texto.params);
  const raiz = useRef<HTMLDivElement | null>(null);
  const [ancoraDaPraca, setAncoraDaPraca] = useState<HTMLElement | null>(null);
  const guardarAncora = useCallback((caixa: HTMLSpanElement | null) => setAncoraDaPraca(caixa?.querySelector<HTMLButtonElement>("button") ?? null), []);
  const [pracaAberta, setPracaAberta] = useState(false);
  const idDaPraca = useId();
  const { previa, ritual, conflito } = trazer;
  const minutos = IMPORT_PLAN_TTL_MS / 60_000;

  const ler = () => {
    aoLer();
    trazer.lerPlano();
  };

  if (!trazer.suportado || conexao.papel !== "publica") {
    return (
      <div className="cda-can-ritual" ref={raiz}>
        <Nota>{t("cardapio.casa.canais.trazer.nota")}</Nota>
        <Nota>{t("cardapio.casa.canais.trazer.parada")}</Nota>
      </div>
    );
  }

  const contagens = previa ? contagensDaImportacao(previa.plan.preview) : [];
  const bloqueios = previa ? bloqueiosDaImportacao(previa.plan.blockers) : [];
  const avisos = previa ? avisosDaImportacao(previa) : [];
  const riscos = previa && ritual.oferecido ? riscosDaImportacao(previa) : [];
  const trabalho = previa ? previa.plan.items.some((item) => item.action !== "UNCHANGED") : false;
  const pracaEscolhida = trazer.pracasLigadas.find((praca) => praca.id === trazer.praca) ?? null;

  const irAoQueFalta = () => {
    const primeira = ritual.faltas[0];
    const seletor =
      primeira === "riscos"
        ? ".cda-can-riscos input"
        : primeira === "praca"
          ? `[data-campo="${CAMPO_DA_PRACA}"] button`
          : primeira === "motivo"
            ? `[data-campo="${CAMPO_DO_MOTIVO}"]`
            : primeira === "codigo"
              ? `[data-campo="${CAMPO_DO_CODIGO}"]`
              : null;
    if (seletor) raiz.current?.querySelector<HTMLElement>(seletor)?.focus();
  };

  const recusa = trazer.erro && conflito === null ? operatorErrorMessage(trazer.erro, t, t("cardapio.casa.canais.trazer.falhou")) : null;

  return (
    <div className="cda-can-ritual" ref={raiz}>
      <Nota>{t("cardapio.casa.canais.trazer.nota")}</Nota>
      <Passo numero={1} titulo={t("cardapio.casa.canais.passo.conferir")} campo={focoDaConexao("trazer", conexao.publicId)}>
        <div className="cda-can-acoes">
          <Button
            variant="secondary"
            iconLeft={<CloudDownload size={16} aria-hidden="true" />}
            state={trazer.lendo ? "loading" : "idle"}
            data-inv="11.trazer V7.trazer P2"
            onClick={ler}
          >
            {t("cardapio.casa.canais.trazer.ver")}
          </Button>
        </div>
        {trazer.lendo ? (
          <p className="cda-can-nota" role="status">
            {t("cardapio.casa.canais.publicar.lendo")}
          </p>
        ) : trazer.erroDaLeitura ? (
          <LinhaDaRecusa
            texto={operatorErrorMessage(trazer.erroDaLeitura, t, t("cardapio.casa.canais.publicar.falhouLer"))}
            tentar={{ rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: ler }}
          />
        ) : previa ? (
          <div className="cda-can-plano" data-vencido={trazer.vencido || undefined}>
            {!previa.plan.items.length ? (
              <Nota>{t("cardapio.casa.canais.trazer.vazio")}</Nota>
            ) : !trabalho ? (
              <Nota>{t("cardapio.casa.canais.trazer.nada")}</Nota>
            ) : (
              <NumerosDoPlano
                rotulo={t("cardapio.casa.canais.trazer.numeros")}
                itens={contagens.map((item) => ({ id: item.id, n: item.n, texto: t(item.rotulo, { count: item.n }) }))}
              />
            )}
            {bloqueios.length ? (
              <div className="cda-can-bloqueios">
                <p className="cda-can-aviso">{t("cardapio.casa.canais.trazer.foraDaVez", { count: bloqueios.length })}</p>
                <ul className="cda-can-lista" data-simetria="livre">
                  {bloqueios.map((bloqueio) => (
                    <li key={bloqueio.chave} className="cda-can-lista__item">
                      <span className="cda-can-lista__texto">{traduzir(bloqueio.texto)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {avisos.map((aviso) => (
              <Nota key={aviso.key}>{traduzir(aviso)}</Nota>
            ))}
            {trazer.vencido ? (
              <LinhaDeAviso texto={t("cardapio.casa.canais.trazer.venceu", { minutos })} papel="alert" />
            ) : trabalho ? (
              <Nota>{t("cardapio.casa.canais.trazer.vale", { minutos })}</Nota>
            ) : null}
            {conflito === "mudou" ? <LinhaDaRecusa texto={t("cardapio.casa.canais.trazer.conflito")} /> : null}
          </div>
        ) : null}
      </Passo>

      <Passo numero={2} titulo={t("cardapio.casa.canais.passo.riscos")}>
        {!ritual.oferecido ? (
          <Nota>{t("cardapio.casa.canais.passo.antesDeTrazer")}</Nota>
        ) : riscos.length ? (
          <div className="cda-can-riscos">
            {riscos.map((risco) => (
              <CasaLinhaChave
                key={risco.id}
                titulo={traduzir(risco.texto)}
                ligado={trazer.cientes[risco.id]}
                estadoLigado={t("cardapio.casa.canais.risco.ciente")}
                estadoDesligado={t("cardapio.casa.canais.risco.confira")}
                onTrocar={(ciente) => trazer.marcarCiente(risco.id, ciente)}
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
            <p className="cda-can-aviso">{t("cardapio.casa.canais.trazer.conexaoImpede")}</p>
            <ul className="cda-can-lista" data-simetria="livre">
              {ritual.conexaoImpede.map((motivo) => (
                <li key={motivo} className="cda-can-lista__item">
                  <span className="cda-can-lista__texto">{motivo}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : !ritual.oferecido ? (
          <Nota>{t("cardapio.casa.canais.passo.antesDeTrazer")}</Nota>
        ) : !pode.canais ? (
          <Nota>{t("cardapio.casa.canais.trazer.soLeitura")}</Nota>
        ) : (
          <div className="cda-can-confirmar">
            {ritual.pedePraca ? (
              <div className="cdf-field" data-campo={CAMPO_DA_PRACA}>
                <div className="cdf-field__top">
                  <span className="cdf-field__label" id={`${idDaPraca}-rotulo`}>
                    {t("cardapio.casa.canais.trazer.praca.rotulo")}
                  </span>
                </div>
                <span className="cda-can-ancora" ref={guardarAncora}>
                  <Button
                    id={idDaPraca}
                    variant="secondary"
                    aria-labelledby={`${idDaPraca}-rotulo ${idDaPraca}`}
                    aria-haspopup="menu"
                    aria-expanded={pracaAberta}
                    iconRight={<ChevronDown size={16} aria-hidden="true" />}
                    onClick={() => setPracaAberta((antes) => !antes)}
                  >
                    {pracaEscolhida ? pracaEscolhida.name : t("cardapio.casa.canais.trazer.praca.escolher")}
                  </Button>
                </span>
                <p className="cdf-field__hint">{t("cardapio.casa.canais.trazer.praca.ajuda")}</p>
                <PainelPreso ancora={ancoraDaPraca} aberto={pracaAberta} aoFechar={() => setPracaAberta(false)} rotulo={t("cardapio.casa.canais.trazer.praca.rotulo")}>
                  {trazer.pracasLigadas.map((praca) => (
                    <ItemDoPainel
                      key={praca.id}
                      escolhido={praca.id === trazer.praca}
                      aoEscolher={() => {
                        trazer.setPraca(praca.id);
                        setPracaAberta(false);
                      }}
                    >
                      {praca.name}
                    </ItemDoPainel>
                  ))}
                </PainelPreso>
              </div>
            ) : (previa?.plan.preview.itemsToCreate ?? 0) > 0 && !trazer.pracasLigadas.length ? (
              <LinhaDeAviso texto={t("cardapio.casa.canais.trazer.praca.nenhuma")} />
            ) : null}
            <CampoLocal
              rotulo={t("cardapio.casa.canais.trazer.motivo")}
              valor={trazer.motivo}
              aoMudar={trazer.setMotivo}
              max={IMPORT_REASON_MAX}
              linhas={3}
              ajuda={t("cardapio.casa.canais.ritual.motivoAjuda", { min: IMPORT_REASON_MIN, max: IMPORT_REASON_MAX })}
              campo={CAMPO_DO_MOTIVO}
            />
            <CodigoParaColar
              rotulo={t("cardapio.casa.canais.ritual.codigo")}
              codigo={conexao.publicId}
              valor={trazer.confirmacao}
              aoMudar={trazer.setConfirmacao}
              ajuda={t("cardapio.casa.canais.trazer.codigoAjuda")}
              naoConfere={t("cardapio.casa.canais.ritual.naoConfere")}
              copiar={t("cardapio.casa.canais.ritual.copiar")}
              copiado={t("cardapio.casa.canais.ritual.copiado")}
              rotuloDoCampo={t("cardapio.casa.canais.ritual.colar")}
              campo={CAMPO_DO_CODIGO}
            />
            {conflito === "confirmar" ? <LinhaDeAviso texto={t("cardapio.casa.canais.trazer.confirmeQueEVoce")} papel="alert" /> : null}
            <LinhaDaRecusa texto={recusa} />
            <div className="cda-can-acoes">
              <Button
                variant={dourado ? "primary" : "secondary"}
                iconLeft={<CloudDownload size={16} aria-hidden="true" />}
                state={trazer.trazendo ? "loading" : "idle"}
                aria-disabled={!ritual.podeTrazer || undefined}
                data-inv="11.trazer V7.trazer"
                onClick={() => {
                  if (ritual.podeTrazer) void trazer.trazer();
                  else irAoQueFalta();
                }}
              >
                {t("cardapio.casa.canais.trazer.botao", { conexao: nome })}
              </Button>
              {trazer.trazendo ? (
                <span className="cda-can-nota" role="status">
                  {t("cardapio.casa.canais.trazer.trazendo")}
                </span>
              ) : null}
            </div>
            {ritual.faltas.length && !trazer.trazendo ? (
              <p className="cda-can-falta">
                {t("cardapio.casa.canais.trazer.falta.frase", { lista: joinList(i18n.language, ritual.faltas.map((falta) => t(FALTA[falta]))) })}
              </p>
            ) : null}
          </div>
        )}
      </Passo>

      {trazer.resultado ? (
        <ResultadoDaImportacao trazer={trazer} conexao={conexao} aoVerProdutos={() => ir({ area: "produtos", ordem: "novos" })} />
      ) : null}
    </div>
  );
}

function ResultadoDaImportacao({ trazer, conexao, aoVerProdutos }: { trazer: EstadoDeTrazer; conexao: ConexaoDaCasa; aoVerProdutos: () => void }) {
  const { t } = useTranslation();
  const resultado = trazer.resultado;
  if (!resultado) return null;
  const resumo = resumoDaImportacao(resultado);
  const separador = ` ${t("cardapio.casa.comum.separador")} `;
  return (
    <section className="cda-can-resultado" aria-labelledby={`cda-can-trouxe-${conexao.publicId}`}>
      <h4 className="cda-can-resultado__titulo" id={`cda-can-trouxe-${conexao.publicId}`} tabIndex={-1}>
        {t("cardapio.casa.canais.trazer.resultado.titulo")}
      </h4>
      <p className="cda-can-resultado__resumo" role="status">
        {resumo.textos.length ? resumo.textos.map((texto) => t(texto.key, texto.params)).join(separador) : t("cardapio.casa.canais.trazer.resultado.nada")}
      </p>
      {resumo.pulados ? <Nota>{t("cardapio.casa.canais.trazer.resultado.pulados", { count: resumo.pulados })}</Nota> : null}
      {resumo.reivindicar ? <LinhaDeAviso texto={t("cardapio.casa.canais.trazer.resultado.publicar", { count: resumo.reivindicar })} /> : null}
      <ul className="cda-can-resultado__lista" data-simetria="livre">
        {resultado.items.map((item) => (
          <li key={item.partnerItemId} className="cda-can-resultado__item" data-tom={item.outcome === "SKIPPED" ? "aviso" : item.outcome === "UNCHANGED" ? "neutro" : "ok"}>
            <span className="cda-can-resultado__nome">{item.name}</span>
            <span className="cda-can-resultado__palavra">{t(palavraDaImportacao(item))}</span>
          </li>
        ))}
      </ul>
      {resumo.tocados ? <IrPara rotulo={t("cardapio.casa.canais.trazer.resultado.verProdutos")} aoIr={aoVerProdutos} /> : null}
    </section>
  );
}
