import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Pizza, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { EmptyState } from "../../../../../ui/components/EmptyState";
import { formatTime } from "../../../../../ui/formatters";
import { useCasa } from "../../casa-contexto";
import { CasaPalco } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { nomeCurto } from "../../coluna/alcance";
import { VEREDITO_MS } from "../../movimento/veredito";
import { BarraDoLote } from "../../pecas/BarraDoLote";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { IrPara } from "../../pecas/IrPara";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useTextosDoDesfazer } from "../../use-gravacao";
import { BarraDeSabores } from "./BarraDeSabores";
import type { PrecoDigitado } from "./conta-da-pizza";
import { familiaDaLista } from "./familias";
import { CAMPO_DO_NOME_NOVO, FOCO_DO_NOVO, campoDoPrecoNovo, depoisDeDesenhar, devolverFoco, mostrarALinha } from "./foco";
import {
  buscarNaGrade,
  contagemDaFamilia,
  grupoDeTamanho,
  idDaLinha,
  linhaDoSabor,
  linhasDaGrade,
  opcoesEmOrdem,
  pizzaDaLista,
  saboresDoLote,
  type LinhaDaGrade,
} from "./grade";
import { GradeDeSabores } from "./GradeDeSabores";
import { PizzaDoCliente } from "./PizzaDoCliente";
import { ReajustarPrecos } from "./ReajustarPrecos";
import { celulasDaLinha, colunasVisiveis, familiasVisiveis, listasEscondidas, useAcoesDosSabores, useSaboresDaLoja } from "./use-sabores";
import "./sabores.css";

/*
 * SABORES (conceito 4.4 e 6): "Quanto custa cada sabor, em cada tamanho?".
 * O palco de 1152 a 1920: a barra (familias, busca, contagem, "Reajustar
 * precos" e "Selecionar"), as notas que so aparecem quando ha (listas
 * escondidas, a chegada vinda do produto, o multiplicador) e, embaixo, o
 * cartao "A PIZZA DO CLIENTE" (300) ao lado da grade (836, que rola nos dois
 * eixos). A 1366 (e abaixo de 1120) o cartao vira a faixa de 132 no topo, que
 * encolhe para 56 quando a grade rola (e enquanto o reajuste ou o lote estao
 * abertos: a grade precisa do lugar), e a barra quebra em duas faixas.
 *   - Em "Todas as marcas", "Loja: Caserita" escolhe de qual loja sao as
 *     listas (so aqui; a lente nao muda).
 *   - O lider dourado e "Novo sabor" (leva o foco a linha de criacao); com a
 *     regua do reajuste ou o lote abertos, o dourado passa a eles.
 *   - Chegar com uma lista (o produto montado, o toque no celular, o conserto
 *     da prontidao) escolhe a familia dela, marca o cabecalho com o anel
 *     neutro e diz de qual pizza ela e, mesmo com Sabores ja aberto (a lista
 *     nova no endereco vale como chegada); chegar com a celula
 *     ("sabores.preco:OPCAO") abre a linha do sabor e marca a celula.
 *   - O "Voltar a Pizza Tradicional Grande" so aparece para quem veio do
 *     produto (`chegada.doProduto`), e volta a ele: quem chegou pelo "a
 *     partir de" de Produtos, por "Criar como sabor", pelo celular ou por
 *     Complementos nao estava num produto.
 *   - O celular segue a celula em foco (o trilho de sabores da pizza da
 *     lista) e mostra o preco digitado como previa.
 * Vazio: "Nenhuma pizza com sabores ainda." Falha so dos grupos: "Nao deu
 * para carregar os sabores." com "Tentar de novo".
 * Comentario sem acento (catraca de i18n).
 */

const PREFIXO_DA_CELULA = "sabores.preco:";
const TETO_DA_FILA = 8;
/* Nenhuma linha marcada: a mesma lista vazia em todo desenho (o reajuste depende dela). */
const SEM_LINHAS: readonly LinhaDaGrade[] = [];

export default function PalcoSabores() {
  const { t, i18n } = useTranslation();
  const casa = useCasa();
  const { data, pode, lugar, chegada, coluna, ir, largura, campos, abrirProduto, historico } = casa;
  const area = areaDe("sabores");
  const acoes = useAcoesDosSabores();
  const textosDoDesfazer = useTextosDoDesfazer();

  const [lojaEscolhida, setLojaEscolhida] = useState<string | null>(null);
  const pedidas = useMemo(() => (lugar.lista ? [lugar.lista] : []), [lugar.lista]);
  const sabores = useSaboresDaLoja(lojaEscolhida, pedidas);
  const [mostrar, setMostrar] = useState(false);
  const familias = useMemo(() => familiasVisiveis(sabores.familias, mostrar, pedidas), [sabores.familias, mostrar, pedidas]);
  const [familiaId, setFamiliaId] = useState<string | null>(null);
  const familia = familias.find((item) => item.id === familiaId) ?? familiaDaLista(familias, lugar.lista) ?? familias[0] ?? null;
  const colunas = useMemo(() => colunasVisiveis(familia, mostrar, pedidas), [familia, mostrar, pedidas]);
  const colunasDaFamilia = useMemo(() => colunasVisiveis(familia, true, pedidas), [familia, pedidas]);
  const linhas = useMemo(() => linhasDaGrade(colunas), [colunas]);
  const [busca, setBusca] = useState("");
  const filtradas = useMemo(() => buscarNaGrade(linhas, colunas, busca), [linhas, colunas, busca]);
  const contagem = useMemo(() => contagemDaFamilia(linhas, colunas), [linhas, colunas]);
  const escondidas = listasEscondidas(sabores.listas, pedidas);

  const [aberta, setAberta] = useState<string | null>(null);
  const [foco, setFoco] = useState<{ coluna: string | null; opcao: string | null }>({ coluna: null, opcao: null });
  const [listaDaPizza, setListaDaPizza] = useState<string | null>(null);
  const [digitado, setDigitado] = useState<PrecoDigitado>(null);
  const [reajuste, setReajuste] = useState(false);
  const [marcadas, setMarcadas] = useState<ReadonlySet<string> | null>(null);
  const [acesas, setAcesas] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [rolou, setRolou] = useState(false);
  const [marcada, setMarcada] = useState<{ celula: string | null; coluna: string | null }>({ celula: null, coluna: null });
  const [lote, setLote] = useState<{ desde: number; chave: string } | null>(null);
  const caixaDaLoja = useRef<HTMLSpanElement | null>(null);
  const [ancoraDaLoja, setAncoraDaLoja] = useState<HTMLElement | null>(null);
  /* As linhas marcadas, a mesma lista enquanto a marcacao e as linhas nao mudam:
     o reajuste refaz o plano (e a previa no celular) quando ela muda, e uma
     lista nova a cada desenho o faria sem fim. Antes de qualquer retorno (a
     ordem dos ganchos). */
  const linhasMarcadas = useMemo(() => (marcadas ? linhas.filter((linha) => marcadas.has(linha.key)) : SEM_LINHAS), [marcadas, linhas]);

  /* A CHEGADA: a lista pedida escolhe a familia e marca o cabecalho; a celula
     pedida abre a linha do sabor. So na chegada (a visita, o foco pedido e a
     lista do endereco, que o toque no preco de outra pizza no celular e o
     conserto da prontidao trocam com Sabores aberto): mexer na grade depois
     nao repete. "Criar como sabor" (Produtos) chega com
     FOCO_DO_NOVO: a linha de criacao, na familia da lista, com o nome que a
     pessoa digitou la (o foco vai ao preco da lista pedida) ou vazia (ao nome). */
  const visita = coluna.visita;
  const [nomeDoNovo, setNomeDoNovo] = useState<string | null>(() => (chegada.foco === FOCO_DO_NOVO ? chegada.termo : null));
  const esquecerNomeDoNovo = useCallback(() => setNomeDoNovo(null), []);
  const daChegada = useRef({ lista: lugar.lista, foco: chegada.foco, termo: chegada.termo, familias: sabores.familias, campos });
  daChegada.current = { lista: lugar.lista, foco: chegada.foco, termo: chegada.termo, familias: sabores.familias, campos };
  useEffect(() => {
    const agora = daChegada.current;
    const pedida = agora.lista;
    const celula = agora.foco?.startsWith(PREFIXO_DA_CELULA) ? agora.foco.slice(PREFIXO_DA_CELULA.length) : null;
    const novo = agora.foco === FOCO_DO_NOVO;
    if (!pedida && !celula && !novo) return;
    setBusca("");
    setMarcadas(null);
    const daLista = familiaDaLista(agora.familias, pedida);
    if (daLista) setFamiliaId(daLista.id);
    if (pedida) setListaDaPizza(pedida);
    setMarcada({ celula, coluna: pedida });
    /* A linha aberta e guardada pelo id de uma opcao dela: a da celula pedida. */
    if (celula) setAberta(celula);
    if (novo) {
      const campo = agora.termo && pedida ? campoDoPrecoNovo(pedida) : CAMPO_DO_NOME_NOVO;
      depoisDeDesenhar(() => agora.campos.focar(campo));
    }
  }, [visita, chegada.foco, lugar.lista]);

  /* O celular segue a celula em foco: o trilho de sabores da pizza da lista, com a marca no sabor. */
  const { marcar, setPrevia } = coluna;
  const colunaDoFoco = colunas.find((item) => item.id === foco.coluna) ?? colunas.find((item) => item.id === listaDaPizza) ?? colunas[0] ?? null;
  const pizzaDoFoco = colunaDoFoco ? pizzaDaLista(colunaDoFoco) : null;
  useEffect(() => {
    if (!colunaDoFoco || !pizzaDoFoco) return;
    marcar({ tipo: "trilho", produto: pizzaDoFoco.id, grupo: colunaDoFoco.id, ...(foco.opcao ? { opcao: foco.opcao } : {}) });
  }, [colunaDoFoco, pizzaDoFoco, foco.opcao, marcar]);

  /* O preco digitado aparece no celular como previa (o reajuste aberto cuida da previa dele). */
  useEffect(() => {
    if (reajuste) return;
    setPrevia(digitado ? { origem: "reajuste", opcoes: new Map([[digitado.opcao, digitado.centavos]]) } : null);
  }, [digitado, reajuste, setPrevia]);

  /* As celulas do reajuste aplicado acendem e apagam (o veredito mais a fila). */
  useEffect(() => {
    if (!acesas.size) return;
    const prazo = window.setTimeout(() => setAcesas(new Map()), VEREDITO_MS + TETO_DA_FILA * 36);
    return () => window.clearTimeout(prazo);
  }, [acesas]);

  const falhaDosGrupos = data.sources.find((fonte) => fonte.surface === "cardapio-modifier-groups");
  const lojaAtual = sabores.lojas.find((item) => item.id === sabores.loja) ?? null;
  const tarefaAberta = reajuste || (marcadas !== null && marcadas.size > 0);
  const novoSabor = () => {
    setMarcadas(null);
    setReajuste(false);
    depoisDeDesenhar(() => campos.focar("sabores.novoNome"));
  };
  const fecharLoja = () => {
    setAncoraDaLoja(null);
    devolverFoco(caixaDaLoja.current);
  };

  const direita = (
    <>
      {sabores.todas && lojaAtual ? (
        <span ref={caixaDaLoja} className="cda-sab-loja">
          <Button
            variant="secondary"
            aria-haspopup="menu"
            aria-expanded={ancoraDaLoja !== null}
            iconRight={<ChevronDown size={16} aria-hidden="true" />}
            onClick={() => (ancoraDaLoja ? fecharLoja() : setAncoraDaLoja(caixaDaLoja.current))}
          >
            {t("cardapio.casa.sabores.loja.botao", { loja: lojaAtual.nome })}
          </Button>
          <PainelPreso ancora={ancoraDaLoja} aberto={ancoraDaLoja !== null} aoFechar={fecharLoja} rotulo={t("cardapio.casa.sabores.loja.painel")}>
            {sabores.lojas.map((item) => (
              <ItemDoPainel
                key={item.id}
                escolhido={item.id === sabores.loja}
                aoEscolher={() => {
                  setLojaEscolhida(item.id);
                  setFamiliaId(null);
                  setAberta(null);
                  fecharLoja();
                }}
              >
                {item.nome}
              </ItemDoPainel>
            ))}
          </PainelPreso>
        </span>
      ) : null}
      {pode.editar && familia ? (
        <Button variant={tarefaAberta ? "secondary" : "primary"} iconLeft={<Plus size={16} aria-hidden="true" />} data-inv="5.novo I7" onClick={novoSabor}>
          {t("cardapio.casa.sabores.novoSabor")}
        </Button>
      ) : null}
    </>
  );

  const palco = (conteudo: ReactNode) => (
    <CasaPalco
      id="cda-sab-titulo"
      area={area.id}
      tom={area.tom}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      direita={direita}
      verComoOClienteVe={{ rotulo: t("cardapio.casa.verComoOClienteVe"), aoAbrir: () => coluna.setRecolhida(false) }}
    >
      {conteudo}
    </CasaPalco>
  );

  if (falhaDosGrupos?.state === "failed" && !data.groupsById.size) {
    return palco(
      <div className="cda-sab-estado remote-data-state is-terminal is-failed" role="alert">
        <TriangleAlert size={24} aria-hidden="true" />
        <strong>{t("cardapio.casa.sabores.estado.falhou")}</strong>
        <Button variant="secondary" iconLeft={<RefreshCw size={16} aria-hidden="true" />} onClick={() => void falhaDosGrupos.onRetry?.()}>
          {t("cardapio.casa.estado.tentarDeNovo")}
        </Button>
      </div>,
    );
  }

  if (!familia) {
    return palco(
      <div className="cda-sab-estado" data-inv="I9 I9.nenhuma-lista">
        <EmptyState
          icon={<Pizza size={24} aria-hidden="true" />}
          title={t("cardapio.casa.sabores.estado.vazioTitulo")}
          description={t("cardapio.casa.sabores.estado.vazioTexto")}
          actions={<IrPara rotulo={t("cardapio.casa.sabores.estado.verProdutos")} aoIr={() => ir({ area: "produtos" })} />}
        />
      </div>,
    );
  }

  const listaChegada = lugar.lista ? colunasDaFamilia.find((item) => item.id === lugar.lista) : undefined;
  /* Quem veio do produto (o "Mudar nos sabores" e os sabores da pizza, no
     produto aberto) volta a ele; a frase da pizza fala dele quando ele usa a
     lista. Sem ele, a frase fala da pizza da lista e nao ha volta. */
  const produtoDaChegada = chegada.doProduto ? (data.allProducts.find((item) => item.id === chegada.doProduto) ?? null) : null;
  const pizzaChegada = listaChegada
    ? produtoDaChegada && listaChegada.produtos.some((item) => item.id === produtoDaChegada.id)
      ? produtoDaChegada
      : pizzaDaLista(listaChegada)
    : null;
  const cobraPeloSabor = listaChegada && pizzaChegada && pizzaChegada.priceCents === 0 ? { lista: listaChegada, pizza: pizzaChegada } : null;
  const pizzaDaFamilia = colunas[0] ? pizzaDaLista(colunas[0]) : null;
  const tamanho = grupoDeTamanho(pizzaDaFamilia, data.groupsById);
  const tamanhoDaGrade = tamanho ? { grupo: tamanho, opcoes: opcoesEmOrdem(tamanho).filter((opcao) => opcao.isActive) } : null;
  const entradaDoLote = lote ? (historico.entries.find((entrada) => entrada.id > lote.desde && entrada.catalog?.label.key === lote.chave) ?? null) : null;
  /* O resultado do lote conta sabores, e nao as celulas que ele gravou (uma por lista). */
  const saboresDaEntrada = entradaDoLote ? saboresDoLote(entradaDoLote.catalog?.items ?? []).length : 0;
  const modo = largura === "larga" ? "cartao" : "faixa";

  const aplicarLote = async (ativo: boolean) => {
    const celulas = linhasMarcadas.flatMap((linha) => celulasDaLinha(linha, colunas));
    const desde = historico.entries[0]?.id ?? 0;
    const saida = await acoes.mudarVendaEmLote(celulas, ativo);
    if (saida) setLote({ desde, chave: ativo ? "cardapio.casa.sabores.historico.loteVolta" : "cardapio.casa.sabores.historico.lotePausa" });
  };

  return palco(
    <div className={`cda-sab-palco cda-sab-palco--${modo}`} data-casa-sabores={familia.id}>
      <BarraDeSabores
        familias={familias}
        familia={familia.id}
        aoEscolherFamilia={(id) => {
          setFamiliaId(id);
          setAberta(null);
          setMarcada({ celula: null, coluna: null });
        }}
        busca={busca}
        aoBuscar={setBusca}
        contagem={contagem}
        editar={pode.editar}
        reajusteAberto={reajuste}
        aoReajustar={() => setReajuste((antes) => !antes)}
        selecionando={marcadas !== null}
        aoSelecionar={() => setMarcadas((antes) => (antes ? null : new Set()))}
      />
      {reajuste && pode.editar ? (
        <ReajustarPrecos
          colunas={colunas}
          linhas={linhasMarcadas.length ? linhasMarcadas : linhas}
          colunaEmFoco={foco.coluna}
          aoFechar={() => setReajuste(false)}
          aoAplicar={setAcesas}
        />
      ) : null}
      {marcadas !== null && pode.editar ? (
        <div className="cda-sab-lote">
          <BarraDoLote
            quantos={marcadas.size ? t("cardapio.casa.sabores.lote.marcados", { count: marcadas.size }) : t("cardapio.casa.sabores.lote.nenhum")}
            limpar={t("cardapio.casa.comum.limparSelecao")}
            aoLimpar={() => setMarcadas(new Set())}
            impacto={t("cardapio.casa.sabores.lote.impacto")}
            acoes={
              <>
                {/* Com a regua do reajuste aberta, o dourado e do "Aplicar" dela (um dourado por vista). */}
                <Button
                  variant={marcadas.size && !reajuste ? "primary" : "secondary"}
                  aria-disabled={marcadas.size ? undefined : true}
                  onClick={() => marcadas.size && void aplicarLote(false)}
                >
                  {marcadas.size ? t("cardapio.casa.sabores.lote.pausar", { count: marcadas.size }) : t("cardapio.casa.sabores.lote.pausarSo")}
                </Button>
                <Button variant="secondary" aria-disabled={marcadas.size ? undefined : true} onClick={() => marcadas.size && void aplicarLote(true)}>
                  {marcadas.size ? t("cardapio.casa.sabores.lote.voltar", { count: marcadas.size }) : t("cardapio.casa.sabores.lote.voltarSo")}
                </Button>
              </>
            }
          />
          {entradaDoLote ? (
            <DesfazerNoLugar
              entrada={entradaDoLote}
              hora={formatTime(new Date(entradaDoLote.at))}
              textos={{
                ...textosDoDesfazer,
                salvoAs: () =>
                  lote?.chave === "cardapio.casa.sabores.historico.loteVolta"
                    ? t("cardapio.casa.sabores.lote.voltou", { count: saboresDaEntrada })
                    : t("cardapio.casa.sabores.lote.pausou", { count: saboresDaEntrada }),
              }}
            />
          ) : null}
        </div>
      ) : null}
      {escondidas || (mostrar && sabores.listas.some((lista) => !lista.aVenda)) ? (
        <p className="cda-sab-nota" data-inv="I5">
          <span>
            {mostrar
              ? t("cardapio.casa.sabores.mostrando", { count: sabores.listas.filter((lista) => !lista.aVenda).length })
              : t("cardapio.casa.sabores.escondidas", { count: escondidas })}
          </span>
          <span className="cda-sab-nota__ponto" aria-hidden="true">
            {t("cardapio.casa.comum.separador")}
          </span>
          <IrPara rotulo={mostrar ? t("cardapio.casa.sabores.esconder") : t("cardapio.casa.sabores.mostrar")} aoIr={() => setMostrar((antes) => !antes)} />
        </p>
      ) : null}
      {cobraPeloSabor || produtoDaChegada ? (
        <p className="cda-sab-nota">
          {cobraPeloSabor ? (
            <span>
              {t("cardapio.casa.sabores.chegada.cobra", {
                produto: nomeCurto(cobraPeloSabor.pizza.name),
                lista: cobraPeloSabor.lista.rotulo.toLocaleUpperCase(i18n.language),
              })}
            </span>
          ) : null}
          {cobraPeloSabor && produtoDaChegada ? (
            <span className="cda-sab-nota__ponto" aria-hidden="true">
              {t("cardapio.casa.comum.separador")}
            </span>
          ) : null}
          {produtoDaChegada ? (
            <IrPara rotulo={t("cardapio.casa.sabores.chegada.voltar", { produto: nomeCurto(produtoDaChegada.name) })} aoIr={() => abrirProduto(produtoDaChegada.id)} />
          ) : null}
        </p>
      ) : null}
      {tamanhoDaGrade ? <p className="cda-sab-nota" data-inv="5.multiplicador F4">{t("cardapio.casa.sabores.multiplicador.nota")}</p> : null}
      <div className="cda-sab-corpo">
        <PizzaDoCliente
          colunas={colunas}
          lista={listaDaPizza}
          aoEscolherLista={setListaDaPizza}
          produtos={sabores.produtos}
          digitado={digitado}
          modo={modo}
          compacta={modo === "faixa" && (rolou || tarefaAberta)}
        />
        <GradeDeSabores
          id="cda-sab-grade"
          colunas={colunas}
          colunasDaFamilia={colunasDaFamilia}
          linhas={filtradas}
          busca={busca}
          editar={pode.editar}
          aberta={aberta}
          aoAbrir={setAberta}
          marcacao={
            marcadas
              ? {
                  marcadas,
                  aoMarcar: (chave, marcado) =>
                    setMarcadas((antes) => {
                      const proximas = new Set(antes ?? []);
                      if (marcado) proximas.add(chave);
                      else proximas.delete(chave);
                      return proximas;
                    }),
                }
              : null
          }
          celulaMarcada={marcada.celula}
          colunaMarcada={marcada.coluna}
          tamanho={tamanhoDaGrade}
          acesas={acesas}
          digitado={digitado}
          aoFocar={(colunaId, opcaoId) => {
            setFoco({ coluna: colunaId, opcao: opcaoId });
            if (colunaId && colunas.some((item) => item.id === colunaId)) setListaDaPizza(colunaId);
          }}
          aoDigitar={setDigitado}
          aoRolar={setRolou}
          nomeDoNovo={nomeDoNovo}
          aoUsarNomeDoNovo={esquecerNomeDoNovo}
          aoIrAte={(nome) => {
            const linha = linhaDoSabor(nome, linhas);
            if (!linha) return;
            const identidade = idDaLinha(linha, colunas);
            setBusca("");
            setAberta(identidade);
            /* "Ir ate ela" abre a linha dela: o foco vai ao nome do sabor, e a linha e a aberta entram a vista. */
            depoisDeDesenhar(() => {
              const campo = document.querySelector<HTMLElement>(`[data-campo="sabores.nome:${CSS.escape(identidade)}"]`);
              let doSabor = campo?.closest("tr")?.previousElementSibling ?? null;
              while (doSabor && !doSabor.classList.contains("cda-sab-linha")) doSabor = doSabor.previousElementSibling;
              mostrarALinha(doSabor instanceof HTMLElement ? doSabor : null);
              campo?.focus({ preventScroll: true });
            });
          }}
        />
      </div>
    </div>,
  );
}
