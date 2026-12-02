import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { Toggle } from "../../../../../ui/components/Toggle";
import { formatTime } from "../../../../../ui/formatters";
import { joinList } from "../../../model/texto";
import { CasaCampoTexto } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacao, useTextosDoCampo, useTextosDoDesfazer } from "../../use-gravacao";
import { FotoDoSabor } from "./CelulaDoSabor";
import { mostrarALinha } from "./foco";
import { celulaDaFoto, recheioDaLinha, type ColunaDaGrade, type LinhaDaGrade } from "./grade";
import { celulasNaFamilia, useAcoesDosSabores } from "./use-sabores";
import "./sabores.css";

/*
 * A LINHA QUE ABRE NO LUGAR (conceito 4.4, ~260, uma por vez), embaixo da
 * linha do sabor:
 *   - o escopo antes dos campos ("Nome, recheio e foto mudam nas 3 listas em
 *     que o sabor Abobrinha esta."): a gravacao vai as opcoes de todas as
 *     listas da familia em que o sabor esta, num lote so, com um Desfazer so
 *     ("Salvo as 19:41 - Desfazer" no proprio campo);
 *   - a foto de lista do sabor (56, raio 12) com "Trocar foto" escrito (a
 *     foto nova vale nas listas todas);
 *   - "Nome do sabor" e "Recheio" lado a lado (o que a loja mostra e a busca
 *     acha);
 *   - "Pausado em:", uma chave por lista, e "Fechar" no fim da mesma linha;
 *   - o lugar de 2a onda "Excluir o sabor" (so na bancada).
 * A linha e guardada pelo id de uma opcao dela (`id`), nao pelo nome: o nome
 * novo muda o lugar da linha na ordem do nome, e ela continua a mesma montagem
 * (o selo, o Desfazer e o rascunho ficam) e volta a vista.
 * Os retornos no lugar (o historico e a recusa do Desfazer) dizem o nome
 * curto (`nomeCurto`).
 * Comentario sem acento (catraca de i18n).
 */

export type LinhaAbertaDoSaborProps = {
  linha: LinhaDaGrade;
  /** A identidade da linha que nao muda com o nome (o id da opcao da primeira lista). */
  id: string;
  /** Todas as listas da familia (as escondidas inclusive): o sabor muda em todas em que esta. */
  colunas: readonly ColunaDaGrade[];
  editar: boolean;
  /** Quantas colunas a linha aberta cobre. */
  largura: number;
  /** O id do nome do sabor (a linha aberta e nomeada por ele). */
  idDoNome: string;
  aoFechar: () => void;
};

/**
 * O Desfazer no lugar do lote que um campo gravou: a entrada do historico com
 * a chave do rotulo, mais nova que a marca de quando o campo gravou.
 */
function useDesfazerDoLote(chave: string, nome: string) {
  const { historico } = useCasa();
  const textos = useTextosDoDesfazer(nome);
  const [desde, setDesde] = useState<number | null>(null);
  const entrada = desde === null ? null : (historico.entries.find((item) => item.id > desde && item.catalog?.label.key === chave) ?? null);
  const marcar = () => setDesde(historico.entries[0]?.id ?? 0);
  const aposSalvo = entrada ? <DesfazerNoLugar entrada={entrada} hora={formatTime(new Date(entrada.at))} textos={textos} /> : undefined;
  return { marcar, aposSalvo };
}

const CHAVE_DO_NOME = "cardapio.casa.sabores.historico.nome";
const CHAVE_DO_RECHEIO = "cardapio.casa.sabores.historico.recheio";

export function LinhaAbertaDoSabor({ linha, id, colunas, editar, largura, idDoNome, aoFechar }: LinhaAbertaDoSaborProps) {
  const { t, i18n } = useTranslation();
  const acoes = useAcoesDosSabores();
  const textos = useTextosDoCampo();
  const celulas = celulasNaFamilia(linha, colunas);
  const pausadas = celulas.filter(({ opcao }) => !opcao.isActive);
  const celula = celulaDaFoto(linha, colunas);
  const recheio = recheioDaLinha(linha, colunas) ?? "";
  const aqui = useRef<HTMLTableRowElement | null>(null);
  const foto = useRef<HTMLSpanElement | null>(null);
  const [recusaDoNome, setRecusaDoNome] = useState<string | null>(null);
  const nomeGravacao = useGravacao(recusaDoNome);
  const curto = nomeCurto(linha.name);
  const nomeDesfazer = useDesfazerDoLote(CHAVE_DO_NOME, curto);
  const [recusaDoRecheio, setRecusaDoRecheio] = useState<string | null>(null);
  const recheioGravacao = useGravacao(recusaDoRecheio);
  const recheioDesfazer = useDesfazerDoLote(CHAVE_DO_RECHEIO, curto);
  const [recusaDaPausa, setRecusaDaPausa] = useState<string | null>(null);
  const pausaGravacao = useGravacao(recusaDaPausa);
  const temFoto = Boolean(celula?.opcao.imageUrl);

  /* O nome novo leva a linha a outro lugar da ordem: ela volta a vista. */
  const renomeou = useRef(false);
  useLayoutEffect(() => {
    if (!renomeou.current) return;
    renomeou.current = false;
    let doSabor = aqui.current?.previousElementSibling ?? null;
    while (doSabor && !doSabor.classList.contains("cda-sab-linha")) doSabor = doSabor.previousElementSibling;
    mostrarALinha(doSabor instanceof HTMLElement ? doSabor : null);
  }, [linha.key]);

  return (
    <tr ref={aqui} className="cda-sab-aberta">
      <td colSpan={largura} className="cda-sab-aberta__celula">
        <div className="cda-sab-aberta__miolo" role="group" aria-labelledby={idDoNome}>
          <p className="cda-sab-aberta__escopo">{t("cardapio.casa.sabores.linha.escopo", { count: celulas.length, sabor: curto })}</p>
          <div className="cda-sab-aberta__campos">
            {celula ? (
              <div className="cda-sab-aberta__foto">
                <span ref={foto} className="cda-sab-aberta__moldura" data-inv="5.renomear">
                  <FotoDoSabor celula={celula} linha={linha} familia={colunas} nome={linha.name} editar={editar} tamanho={56} />
                </span>
                {editar ? (
                  <Button variant="secondary" onClick={() => foto.current?.querySelector<HTMLButtonElement>(".cdk-ph__botao")?.click()}>
                    {temFoto ? t("cardapio.casa.comum.foto.trocar") : t("cardapio.casa.comum.foto.por")}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {editar ? (
              <div className="cda-sab-aberta__textos" data-inv="5.renomear" data-simetria="livre">
                <CasaCampoTexto
                  rotulo={t("cardapio.casa.sabores.linha.nome")}
                  valor={linha.name}
                  max={120}
                  chave={`sabores.nome:${id}`}
                  gravacao={nomeGravacao.gravacao}
                  textos={textos}
                  aposSalvo={nomeDesfazer.aposSalvo}
                  onGravar={(nome) => {
                    if (nome.trim().length < 2) {
                      setRecusaDoNome(t("cardapio.casa.sabores.linha.nomeVazio"));
                      void nomeGravacao.gravar(async () => false);
                      return;
                    }
                    nomeDesfazer.marcar();
                    void nomeGravacao.gravar(async () => {
                      const saida = await acoes.mudarNaLinha(celulas, { name: nome }, { key: CHAVE_DO_NOME, params: { name: nomeCurto(nome) } });
                      setRecusaDoNome(saida.motivo);
                      if (saida.ok) renomeou.current = true;
                      return saida.ok;
                    });
                  }}
                />
                <CasaCampoTexto
                  rotulo={t("cardapio.casa.sabores.linha.recheio")}
                  valor={recheio}
                  max={500}
                  linhas={3}
                  ajuda={t("cardapio.casa.sabores.linha.recheioAjuda")}
                  chave={`sabores.recheio:${id}`}
                  gravacao={recheioGravacao.gravacao}
                  textos={textos}
                  aposSalvo={recheioDesfazer.aposSalvo}
                  onGravar={(texto) => {
                    recheioDesfazer.marcar();
                    void recheioGravacao.gravar(async () => {
                      const saida = await acoes.mudarNaLinha(
                        celulas,
                        { description: texto.trim() ? texto : null },
                        { key: CHAVE_DO_RECHEIO, params: { name: curto } },
                      );
                      setRecusaDoRecheio(saida.motivo);
                      return saida.ok;
                    });
                  }}
                />
              </div>
            ) : (
              <div className="cda-sab-aberta__textos">
                <p className="cda-sab-aberta__leitura">{recheio}</p>
              </div>
            )}
          </div>
          <div className="cda-sab-aberta__pausas" role="group" aria-label={t("cardapio.casa.sabores.linha.pausadoEm")} aria-busy={pausaGravacao.gravacao?.estado === "gravando" || undefined}>
            <span className="cda-sab-aberta__rotulo" aria-hidden="true">
              {t("cardapio.casa.sabores.linha.pausadoEm")}
            </span>
            {editar ? (
              celulas.map(({ coluna, opcao }) => (
                <span key={opcao.id} className="cda-sab-aberta__pausa" data-inv="5.pausar">
                  <Toggle
                    checked={!opcao.isActive}
                    label={coluna.rotulo}
                    ariaLabel={t("cardapio.casa.sabores.linha.pausadoEmLista", { lista: coluna.rotulo })}
                    onChange={(pausado) => {
                      void pausaGravacao.gravar(async () => {
                        const saida = await acoes.mudarVenda([{ coluna, opcao }], linha.name, !pausado);
                        setRecusaDaPausa(saida && saida.recusados ? saida.motivo : null);
                        return !saida || saida.recusados === 0;
                      });
                    }}
                  />
                </span>
              ))
            ) : (
              <span className="cda-sab-aberta__leitura">
                {pausadas.length ? joinList(i18n.language, pausadas.map(({ coluna }) => coluna.rotulo)) : t("cardapio.casa.sabores.linha.pausadoNenhuma")}
              </span>
            )}
            <span className="cda-sab-aberta__fechar">
              <Button variant="ghost" onClick={aoFechar}>
                {t("cardapio.casa.comum.fechar")}
              </Button>
            </span>
            {pausaGravacao.gravacao?.estado === "erro" ? (
              <span className="cda-sab-aberta__erro" role="alert">
                {pausaGravacao.gravacao.mensagem ?? textos.naoSalvo}
              </span>
            ) : null}
          </div>
          <SegundaOnda rotulo={t("cardapio.casa.sabores.linha.excluir")} selo={t("cardapio.casa.comum.segundaOnda")} />
        </div>
      </td>
    </tr>
  );
}
