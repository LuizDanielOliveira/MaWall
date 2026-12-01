import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Modifier, ModifierGroup } from "../../../../../lib/api";
import { CasaPasso, type CasaTentarDeNovo } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { Button } from "../../../../../ui/components/Button";
import { moneyParts, parseMoneyTyped } from "../../../model/dinheiro";
import { useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import { CelulaCalculada, CelulaDePreco } from "./CelulaDePreco";
import { CelulaDoSabor } from "./CelulaDoSabor";
import { ChaveDoSabor } from "./ChaveDoSabor";
import { multiplicadorDoCampo, type PrecoDigitado } from "./conta-da-pizza";
import { faixasDaLista, type FaixaDoSabor } from "./faixas";
import { depoisDeDesenhar } from "./foco";
import { celulaDaFoto, idDaLinha, linhaTemAOpcao, vendaDaLinha, type ColunaDaGrade, type LinhaDaGrade } from "./grade";
import { LinhaAbertaDoSabor } from "./LinhaAbertaDoSabor";
import { NovoSabor } from "./NovoSabor";
import { useAcoesDosSabores } from "./use-sabores";
import { checkedScaleCentsByBps } from "@restaurant-os/money-core";
import "./sabores.css";

/*
 * A GRADE (conceito 4.4, lacuna 3): uma tabela de verdade dentro de uma
 * moldura que rola nos dois eixos (raio 16). O cabecalho (sem altura fixa: a
 * da celula mais alta) gruda em cima (z 2), a coluna SABOR gruda a esquerda
 * (z 1) e o canto fica por cima dos dois (z 3).
 * TODA LINHA DA GRADE TEM A MESMA ALTURA, a de 72, em toda largura, com e
 * sem "Selecionar" e com busca (observacao 8 do diretor, decisao A): a
 * celula SABOR guarda, em CSS, o lugar do nome em 2 linhas e da 2a linha de
 * 24, onde mora SEMPRE o selo da faixa (ou a fase do envio no lugar dele).
 * Nenhum "Por foto" escrito: no computador a miniatura e o botao. O recheio
 * sai da linha da grade (fica na linha aberta, no celular e na busca). Nada
 * corta; so um nome que passe de 2 linhas deixa a sua linha mais alta.
 *   - SABOR (280; 200 na faixa estreita, 240 com "Selecionar"), cada lista
 *     (140) e A VENDA (136);
 *   - o cabecalho da lista: o rotulo sem o prefixo comum ("GRANDE"), o "R$" e
 *     "Regras" (abre a lista em Complementos);
 *   - na casa que vende por tamanho, uma coluna por tamanho com o preco
 *     calculado (suave, em leitura) e o multiplicador no cabecalho ("x 0,60",
 *     o mesmo valor da opcao do grupo Tamanho em Complementos);
 *   - no topo, a linha de criacao (Novo sabor); embaixo de cada linha, a
 *     recusa de uma celula, da chave ou da foto do sabor (na largura da
 *     grade: na celula de 140 a frase passaria de 2 linhas) e a linha que
 *     abre no lugar;
 *   - a linha e guardada pelo id de uma opcao dela (`idDaLinha`), nao pelo
 *     nome: renomear o sabor com a linha aberta nao a fecha nem a remonta.
 * A lista inteira rola dentro da grade: nada de pagina nem "mostrar mais".
 * A moldura avisa o foco (o celular segue a celula), o que se digita (a
 * pizza do cliente e a faixa acompanham ao vivo) e a rolagem (a faixa da
 * pizza encolhe a 1366).
 * Comentario sem acento (catraca de i18n).
 */

export type TamanhoDaGrade = { grupo: ModifierGroup; opcoes: readonly Modifier[] };

export type GradeDeSaboresProps = {
  id: string;
  colunas: readonly ColunaDaGrade[];
  /** Todas as listas da familia (a linha aberta muda o sabor em todas em que ele esta). */
  colunasDaFamilia: readonly ColunaDaGrade[];
  linhas: readonly LinhaDaGrade[];
  busca: string;
  editar: boolean;
  /** A linha aberta, pelo id de uma opcao dela (o nome pode mudar com ela aberta). */
  aberta: string | null;
  aoAbrir: (opcao: string | null) => void;
  marcacao: { marcadas: ReadonlySet<string>; aoMarcar: (chave: string, marcado: boolean) => void } | null;
  /** A celula (opcao) e a coluna que a chegada marca com o anel neutro. */
  celulaMarcada: string | null;
  colunaMarcada: string | null;
  tamanho: TamanhoDaGrade | null;
  /** As opcoes que o reajuste acabou de mudar, com a posicao na fila (acendem). */
  acesas: ReadonlyMap<string, number>;
  digitado: PrecoDigitado;
  aoFocar: (coluna: string | null, opcao: string | null) => void;
  aoDigitar: (digitado: PrecoDigitado) => void;
  aoRolar: (rolou: boolean) => void;
  aoIrAte: (nome: string) => void;
  /** O nome que chegou de "Criar como sabor" (Produtos): a linha de criacao nasce com ele, uma vez so. */
  nomeDoNovo?: string | null;
  /** A linha de criacao ja pegou o nome que chegou. */
  aoUsarNomeDoNovo?: () => void;
};

const BPS_NEUTRO = 10_000;

function escalado(centavos: number, bps: number): number | null {
  try {
    return bps === BPS_NEUTRO ? centavos : checkedScaleCentsByBps(centavos, bps);
  } catch {
    return null;
  }
}

/**
 * O multiplicador de uma opcao de tamanho, no cabecalho da coluna. A recusa
 * nao cabe na cabeca: vai para a linha de cima da grade (`aoErro`).
 */
function CabecaDoTamanho({
  grupo,
  opcao,
  editar,
  aoErro,
}: {
  grupo: ModifierGroup;
  opcao: Modifier;
  editar: boolean;
  aoErro: (mensagem: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const acoes = useAcoesDosSabores();
  const { naoSalvo } = useTextosDoCampo();
  const bps = opcao.priceMultiplierBps ?? BPS_NEUTRO;
  const { gravacao, gravar } = useGravacaoDoCampo(acoes.errorOf("modifier", opcao.id, "multiplier"), `catalogo:modifier:${opcao.id}:multiplier`);
  const avisar = useRef(aoErro);
  avisar.current = aoErro;
  const mensagem = gravacao?.estado === "erro" ? (gravacao.mensagem ?? naoSalvo) : null;
  useEffect(() => {
    avisar.current(mensagem);
  }, [mensagem]);
  useEffect(() => () => avisar.current(null), []);
  return (
    <th scope="col" className="cda-sab-cab cda-sab-cab--tamanho" data-grupo={grupo.id} data-opcao={opcao.id}>
      {/* O sinal fica na linha do nome: o passo compacto (132) ocupa a largura inteira da coluna. */}
      <span className="cda-sab-cab__topo">
        <span className="cda-sab-cab__rotulo">{opcao.name}</span>
        <span className="cda-sab-cab__sinal" aria-hidden="true">
          {t("cardapio.casa.sabores.multiplicador.vezes")}
        </span>
      </span>
      <span className="cda-sab-cab__vezes" aria-busy={gravacao?.estado === "gravando" || undefined} data-inv="5.multiplicador F4">
        {editar ? (
          <CasaPasso
            rotulo={t("cardapio.casa.sabores.multiplicador.rotulo", { lista: opcao.name })}
            valor={bps / BPS_NEUTRO}
            min={0.25}
            max={10}
            passo={0.05}
            casas={4}
            digitavel
            compacto
            chave={`sabores.multiplicador:${opcao.id}`}
            mostrar={(valor) => multiplicadorDoCampo(Math.round(valor * BPS_NEUTRO), i18n.language)}
            menos={t("cardapio.casa.comum.passo.diminuir")}
            mais={t("cardapio.casa.comum.passo.aumentar")}
            onMudar={(valor) => {
              const novo = Math.round(valor * BPS_NEUTRO);
              void gravar(
                () => acoes.mudarMultiplicador(grupo.id, opcao, novo),
                () => !acoes.isPending(opcao.id),
              );
            }}
          />
        ) : (
          <span className="cda-sab-cab__leitura">{multiplicadorDoCampo(bps, i18n.language)}</span>
        )}
      </span>
    </th>
  );
}

export function GradeDeSabores(props: GradeDeSaboresProps) {
  const { id, colunas, colunasDaFamilia, linhas, busca, editar, aberta, aoAbrir, marcacao, celulaMarcada, colunaMarcada, tamanho, acesas, digitado } = props;
  const { t } = useTranslation();
  const { ir } = useCasa();
  const simbolo = moneyParts(0).symbol;
  const largura = 2 + colunas.length + (tamanho?.opcoes.length ?? 0);

  /* A faixa da loja de cada sabor, pela lista em que ele aparece primeiro (a da pizza principal). */
  const faixas = useMemo(() => {
    const porColuna = new Map<string, Map<string, FaixaDoSabor>>();
    for (const coluna of colunas) porColuna.set(coluna.id, faixasDaLista(coluna.grupo, digitado));
    return porColuna;
  }, [colunas, digitado]);
  const faixaDa = (linha: LinhaDaGrade): FaixaDoSabor | null => {
    const celula = celulaDaFoto(linha, colunas);
    return celula ? (faixas.get(celula.coluna.id)?.get(celula.opcao.id) ?? null) : null;
  };

  const aoFocar = (evento: FocusEvent<HTMLDivElement>) => {
    const alvo = evento.target instanceof HTMLElement ? evento.target.closest<HTMLElement>("td[data-grupo], th[data-grupo]") : null;
    props.aoFocar(alvo?.dataset.grupo ?? null, alvo?.dataset.opcao ?? null);
  };
  const aoSair = (evento: FocusEvent<HTMLDivElement>) => {
    const destino = evento.relatedTarget;
    if (destino instanceof Node && evento.currentTarget.contains(destino)) return;
    props.aoDigitar(null);
  };
  const aoDigitar = (evento: FormEvent<HTMLDivElement>) => {
    const alvo = evento.target;
    if (!(alvo instanceof HTMLInputElement)) return;
    const campo = alvo.dataset.campo ?? "";
    if (!campo.startsWith("sabores.preco:")) return;
    const lido = parseMoneyTyped(alvo.value);
    props.aoDigitar(lido.ok && lido.cents > 0 ? { opcao: campo.slice("sabores.preco:".length), centavos: lido.cents } : null);
  };

  const estilo = { ["--cda-sab-listas" as string]: String(colunas.length + (tamanho?.opcoes.length ?? 0)) } as CSSProperties;
  const listaDoTamanho = tamanho ? colunas[0] : null;

  /* As recusas das celulas e da chave, por linha ("ID|coluna"): a frase nao
     cabe em 2 linhas nos 140 da celula, entao a linha de baixo a escreve na
     largura da grade inteira. */
  const [erros, setErros] = useState<Readonly<Record<string, string>>>({});
  const avisarErro = useCallback((chave: string, mensagem: string | null) => {
    setErros((antes) => {
      if ((antes[chave] ?? null) === mensagem) return antes;
      const proximos = { ...antes };
      if (mensagem) proximos[chave] = mensagem;
      else delete proximos[chave];
      return proximos;
    });
  }, []);
  /* Na recusa do servidor de uma celula de preco, como tentar de novo (o
     "Tentar de novo" ao lado da frase); o formato errado nao se repete. */
  const [tentativas, setTentativas] = useState<Readonly<Record<string, CasaTentarDeNovo>>>({});
  const avisarTentar = useCallback((chave: string, deNovo: CasaTentarDeNovo | null) => {
    setTentativas((antes) => {
      if ((antes[chave] ?? null) === deNovo) return antes;
      const proximas = { ...antes };
      if (deNovo) proximas[chave] = deNovo;
      else delete proximas[chave];
      return proximas;
    });
  }, []);
  const textosDoCampo = useTextosDoCampo();
  const rotuloDaVenda = t("cardapio.casa.sabores.grade.aVenda");
  const rotuloDaFoto = t("cardapio.casa.sabores.linha.foto");
  const errosDaCabeca = (tamanho?.opcoes ?? []).flatMap((opcao) => {
    const mensagem = erros[`cabeca|${opcao.id}`];
    return mensagem ? [{ chave: opcao.id, lista: t("cardapio.casa.sabores.multiplicador.rotulo", { lista: opcao.name }), mensagem }] : [];
  });

  return (
    <div
      className="cda-sab-quadro"
      onFocus={aoFocar}
      onBlur={aoSair}
      onInput={aoDigitar}
      onScroll={(evento) => props.aoRolar(evento.currentTarget.scrollTop > 8)}
      data-inv="5.grade I1 I2 I3 R6.grade-de-sabores"
    >
      <table className={marcacao ? "cda-sab-tabela cda-sab-tabela--marcando" : "cda-sab-tabela"} id={id} aria-label={t("cardapio.casa.sabores.grade.rotulo")} style={estilo}>
        <colgroup>
          <col className="cda-sab-col-sabor" />
          {colunas.map((coluna) => (
            <col key={coluna.id} className="cda-sab-col-lista" />
          ))}
          {tamanho?.opcoes.map((opcao) => <col key={opcao.id} className="cda-sab-col-tamanho" />)}
          <col className="cda-sab-col-venda" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="cda-sab-cab cda-sab-cab--canto">
              <span className="cda-sab-cab__rotulo">{t("cardapio.casa.sabores.grade.sabor")}</span>
            </th>
            {colunas.map((coluna) => (
              <th
                key={coluna.id}
                scope="col"
                className={colunaMarcada === coluna.id ? "cda-sab-cab cda-sab-cab--marcada" : "cda-sab-cab"}
                data-grupo={coluna.id}
              >
                <span className="cda-sab-cab__topo">
                  <span className="cda-sab-cab__rotulo">{coluna.rotulo}</span>
                  <span className="cda-sab-cab__moeda">{simbolo}</span>
                </span>
                <Button
                  variant="ghost"
                  className="cda-sab-cab__regras"
                  aria-label={t("cardapio.casa.sabores.grade.regrasDe", { lista: coluna.rotulo })}
                  data-inv="5.regra"
                  onClick={() => ir({ area: "complementos", grupo: coluna.id })}
                >
                  {t("cardapio.casa.sabores.grade.regras")}
                </Button>
              </th>
            ))}
            {tamanho?.opcoes.map((opcao) => (
              <CabecaDoTamanho key={opcao.id} grupo={tamanho.grupo} opcao={opcao} editar={editar} aoErro={(mensagem) => avisarErro(`cabeca|${opcao.id}`, mensagem)} />
            ))}
            <th scope="col" className="cda-sab-cab cda-sab-cab--venda">
              <span className="cda-sab-cab__rotulo">{t("cardapio.casa.sabores.grade.aVenda")}</span>
            </th>
          </tr>
        </thead>
        <tbody data-simetria="livre">
          {errosDaCabeca.length ? (
            <tr className="cda-sab-erro">
              <td colSpan={largura} className="cda-sab-erro__celula">
                {errosDaCabeca.map((erro) => (
                  <p key={erro.chave} className="cda-sab-erro__frase" role="alert">
                    {t("cardapio.casa.sabores.grade.erroNaLista", { lista: erro.lista, erro: erro.mensagem })}
                  </p>
                ))}
              </td>
            </tr>
          ) : null}
          {editar && !marcacao ? (
            <NovoSabor
              colunas={colunas}
              vazias={tamanho?.opcoes.length ?? 0}
              largura={largura}
              aoIrAte={props.aoIrAte}
              nomeInicial={props.nomeDoNovo}
              aoUsarNome={props.aoUsarNomeDoNovo}
            />
          ) : null}
          {linhas.length === 0 ? (
            <tr>
              <td colSpan={largura} className="cda-sab-vazio" data-inv="I9 I9.nada-achado" role="status">
                {busca.trim() ? t("cardapio.casa.sabores.grade.nadaAchado", { termo: busca.trim() }) : t("cardapio.casa.sabores.grade.nenhumNaFamilia")}
              </td>
            </tr>
          ) : null}
          {linhas.map((linha, indice) => {
            const idDoNome = `${id}-sabor-${indice}`;
            const pausada = vendaDaLinha(linha, colunas).estado === "pausado";
            const aberto = linhaTemAOpcao(linha, aberta);
            const identidade = idDaLinha(linha, colunas);
            const baseDoTamanho = listaDoTamanho ? (linha.cells[listaDoTamanho.id] ?? null) : null;
            const errosDaLinha: { chave: string; lista: string; mensagem: string; tentar: CasaTentarDeNovo | null }[] = [
              ...colunas.flatMap((coluna) => {
                const mensagem = erros[`${identidade}|${coluna.id}`];
                return mensagem ? [{ chave: coluna.id, lista: coluna.rotulo, mensagem, tentar: tentativas[`${identidade}|${coluna.id}`] ?? null }] : [];
              }),
              ...(erros[`${identidade}|venda`] ? [{ chave: "venda", lista: rotuloDaVenda, mensagem: erros[`${identidade}|venda`], tentar: null }] : []),
              ...(erros[`${identidade}|foto`] ? [{ chave: "foto", lista: rotuloDaFoto, mensagem: erros[`${identidade}|foto`], tentar: null }] : []),
            ];
            return (
              <Fragment key={identidade}>
                <tr
                  className={["cda-sab-linha", pausada ? "cda-sab-linha--pausada" : "", aberto || errosDaLinha.length ? "cda-sab-linha--aberta" : ""].filter(Boolean).join(" ")}
                  data-sabor={linha.key}
                >
                  <CelulaDoSabor
                    linha={linha}
                    colunas={colunas}
                    familia={colunasDaFamilia}
                    editar={editar}
                    aberta={aberto}
                    aoAbrir={() => aoAbrir(aberto ? null : identidade)}
                    faixa={faixaDa(linha)}
                    idDoNome={idDoNome}
                    marcar={
                      marcacao
                        ? { marcado: marcacao.marcadas.has(linha.key), aoMarcar: (marcado) => marcacao.aoMarcar(linha.key, marcado) }
                        : null
                    }
                    aoErroDaFoto={(frase) => avisarErro(`${identidade}|foto`, frase)}
                  />
                  {colunas.map((coluna) => {
                    const opcao = linha.cells[coluna.id] ?? null;
                    return (
                      <CelulaDePreco
                        key={coluna.id}
                        coluna={coluna}
                        linha={linha}
                        nome={linha.name}
                        opcao={opcao}
                        editar={editar}
                        marcada={Boolean(opcao && celulaMarcada === opcao.id)}
                        ordemAcesa={opcao ? (acesas.get(opcao.id) ?? null) : null}
                        aoErro={(mensagem) => avisarErro(`${identidade}|${coluna.id}`, mensagem)}
                        aoTentar={(deNovo) => avisarTentar(`${identidade}|${coluna.id}`, deNovo)}
                      />
                    );
                  })}
                  {tamanho?.opcoes.map((opcao) => {
                    const preco = baseDoTamanho ? (digitado && digitado.opcao === baseDoTamanho.id ? digitado.centavos : baseDoTamanho.priceCents) : null;
                    const centavos = preco === null ? null : escalado(preco, opcao.priceMultiplierBps ?? BPS_NEUTRO);
                    return (
                      <CelulaCalculada
                        key={opcao.id}
                        centavos={centavos}
                        rotulo={t("cardapio.casa.sabores.grade.calculado", {
                          sabor: linha.name,
                          lista: opcao.name,
                          preco: centavos === null ? "" : moneyParts(centavos).amount,
                        })}
                      />
                    );
                  })}
                  <ChaveDoSabor linha={linha} colunas={colunas} editar={editar} aoErro={(mensagem) => avisarErro(`${identidade}|venda`, mensagem)} />
                </tr>
                {errosDaLinha.length ? (
                  <tr className="cda-sab-erro">
                    <td colSpan={largura} className="cda-sab-erro__celula">
                      {errosDaLinha.map((erro) => (
                        <p key={erro.chave} className="cda-sab-erro__frase" role="alert">
                          <span>{t("cardapio.casa.sabores.grade.erroNaLista", { lista: erro.lista, erro: erro.mensagem })}</span>
                          {erro.tentar ? (
                            <button type="button" className="cdf-field__retry cda-sab-tentar" onClick={() => erro.tentar?.tentar()}>
                              <RefreshCw size={16} aria-hidden="true" />
                              {textosDoCampo.tentar}
                            </button>
                          ) : null}
                        </p>
                      ))}
                    </td>
                  </tr>
                ) : null}
                {aberto ? (
                  <LinhaAbertaDoSabor
                    linha={linha}
                    id={identidade}
                    colunas={colunasDaFamilia}
                    editar={editar}
                    largura={largura}
                    idDoNome={idDoNome}
                    aoFechar={() => {
                      aoAbrir(null);
                      depoisDeDesenhar(() => document.getElementById(idDoNome)?.focus({ preventScroll: true }));
                    }}
                  />
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
