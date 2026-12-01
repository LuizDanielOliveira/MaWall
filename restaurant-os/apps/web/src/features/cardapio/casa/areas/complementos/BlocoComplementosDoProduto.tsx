import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Link2, Pizza, TriangleAlert } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type ModifierGroup, type Product } from "../../../../../lib/api";
import { useAuth } from "../../../../../auth/use-auth";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { Button } from "../../../../../ui/components/Button";
import { fold } from "../../../../novo-pedido/model/board-layout";
import { halvesCheck, linkedIds, linkGroups, moveGroup, unlinkGroup } from "../../../model/grupos";
import { CasaLinhaChave } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { semMovimento } from "../../movimento/voo";
import { FaltaIsto } from "../../pecas/FaltaIsto";
import { IrPara } from "../../pecas/IrPara";
import { PainelPreso } from "../../pecas/PainelPreso";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import { opcaoDoFoco } from "./chegada-da-opcao";
import { LinhaDaOpcao } from "./LinhaDaOpcao";
import { NovaOpcao } from "./NovaOpcao";
import { tipoDe, travasDoMeioAMeio } from "./regras-do-grupo";
import { SaboresDaPizzaNoProduto } from "./SaboresDaPizzaNoProduto";
import { ICONE_DO_TIPO, LETRAS_A_VISTA, LETRAS_NO_CELULAR, useTextosDoGrupo } from "./textos-do-grupo";
import { useAcoesDeComplementos, useGruposDaLoja } from "./use-complementos";
import "./complementos.css";

/*
 * O BLOCO COMPLEMENTOS DO PRODUTO ABERTO (conceito 5.2), so o corpo (a cabeca
 * que gruda e da pagina do produto):
 *   - "A ordem daqui e a ordem na loja e na comanda." e os grupos do produto
 *     em linhas de 52 que abrem no lugar, uma por vez: subir e descer, o nome,
 *     a regra ("Obrigatorio - escolha 1"), as opcoes pelo nome ("Borda
 *     Tradicional (incluso), Catupiry + R$ 15,00 e mais 5"), "tambem em 13
 *     produtos" e "Desligar daqui";
 *   - o grupo aberto: "Mudar aqui muda nos 14 produtos que usam Bordas." com
 *     "Mudar a regra em Complementos" (abre o detalhe com a volta a este
 *     produto) e as linhas de opcao de Complementos (a mesma peca, que abre
 *     no lugar como la: uma opcao aberta por vez); a lista de sabores abre os
 *     sabores da pizza inteiros, com a busca;
 *   - o toque no celular chega aqui pelo endereco (`?grupo=`) e pelo foco
 *     ("complementos.opcao:ID"): o grupo abre, e a opcao tambem. Com o
 *     produto ja aberto (o bloco nao remonta), o toque novo abre de novo e
 *     traz o grupo a vista;
 *   - "Ligar um grupo" (o painel com a busca; o desligado aparece apagado);
 *   - "Inteira ou meio a meio" (`setBuilderKind`), com as travas no lugar e
 *     "Falta: lista de sabores", que leva o foco a "Ligar um grupo";
 *   - no Combo, o lugar de 2a onda "Itens do combo".
 * A ordem dos grupos vem do servidor (a lista de produtos nao traz a ordem
 * dos vinculos); ligar, desligar e mover gravam a lista inteira.
 * Comentario sem acento (catraca de i18n).
 */

const CAMPO_DO_LIGAR = "complementos.ligar";

export default function BlocoComplementosDoProduto({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { data, pode, actions, ir, lugar, chegada, coluna, largura } = useCasa();
  /* No celular a segunda linha do grupo tem uns 200 de texto: so cabe o nome curto (ou a contagem). */
  const letrasDasOpcoes = largura === "celular" ? LETRAS_NO_CELULAR : LETRAS_A_VISTA;
  const { token } = useAuth();
  const acoes = useAcoesDeComplementos();
  const textos = useTextosDoGrupo();
  const textosDoCampo = useTextosDoCampo();
  const { grupos: gruposDaLoja, produtosDe } = useGruposDaLoja();
  const vinculos = useQuery({
    queryKey: ["product-modifier-groups", produto.id],
    queryFn: ({ signal }) => api.productModifierGroups(token as string, produto.id, { signal }),
    enabled: Boolean(token),
  });
  const ids = vinculos.data ? linkedIds(vinculos.data) : linkedIds(produto.modifierGroups ?? []);
  const ligados = ids.flatMap((id) => data.groupsById.get(id) ?? []);

  /* O grupo e a opcao que a chegada pede: o do endereco, ou o da opcao do foco. */
  const pedidoDaChegada = () => {
    const opcao = opcaoDoFoco(chegada.foco);
    const doFoco = opcao ? (ligados.find((grupo) => grupo.modifiers.some((item) => item.id === opcao))?.id ?? null) : null;
    return { grupo: lugar.grupo && ids.includes(lugar.grupo) ? lugar.grupo : doFoco, opcao };
  };
  const [aberto, setAberto] = useState<string | null>(() => pedidoDaChegada().grupo);
  const [opcaoAberta, setOpcaoAberta] = useState<string | null>(() => opcaoDoFoco(chegada.foco));
  const [movendo, setMovendo] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const [pediuMeio, setPediuMeio] = useState(false);
  const caixaDoLigar = useRef<HTMLSpanElement | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const [busca, setBusca] = useState("");
  const meio = useGravacaoDoCampo(actions.errorOf(produto.id, "builder"), `produto:${produto.id}:builder`);

  /* O celular da coluna segue o grupo aberto (a lista de sabores e o trilho). */
  const { marcar } = coluna;
  const grupoAberto = ligados.find((grupo) => grupo.id === aberto) ?? null;
  const saborAberto = grupoAberto ? isFlavorGroup(grupoAberto) : false;
  useEffect(() => {
    if (!aberto) return;
    marcar(saborAberto ? { tipo: "trilho", produto: produto.id, grupo: aberto } : { tipo: "grupo", produto: produto.id, grupo: aberto });
  }, [aberto, saborAberto, produto.id, marcar]);

  /* A chegada nova com o produto ja aberto (o toque no celular num grupo ou
     numa opcao: o bloco nao remonta, a chave e o produto) e a ordem dos
     grupos que chega do servidor depois de montar: o grupo e a opcao pedidos
     abrem. So no toque novo, sem campo a focar (o "g:"), o grupo vem a vista;
     com foco, o campo focado ja vem. */
  const raiz = useRef<HTMLDivElement | null>(null);
  const pedirAgora = useRef(pedidoDaChegada);
  pedirAgora.current = pedidoDaChegada;
  const carregou = Boolean(vinculos.data);
  const ultimaChegada = useRef({ grupo: lugar.grupo, chegada });
  useEffect(() => {
    const deNovo = ultimaChegada.current.grupo !== lugar.grupo || ultimaChegada.current.chegada !== chegada;
    ultimaChegada.current = { grupo: lugar.grupo, chegada };
    const pedido = pedirAgora.current();
    if (pedido.grupo) setAberto(pedido.grupo);
    if (pedido.opcao) setOpcaoAberta(pedido.opcao);
    const grupo = pedido.grupo;
    if (!deNovo || !grupo || pedido.opcao) return;
    const quadro = window.requestAnimationFrame(() => {
      raiz.current?.querySelector<HTMLElement>(`[data-grupo="${CSS.escape(grupo)}"]`)?.scrollIntoView({ block: "nearest", behavior: semMovimento() ? "auto" : "smooth" });
    });
    return () => window.cancelAnimationFrame(quadro);
  }, [lugar.grupo, chegada, carregou]);

  const trocar = async (
    grupo: Pick<ModifierGroup, "id" | "name">,
    mudar: (ids: string[]) => string[],
    rotulo: { key: string; params: Record<string, string | number> },
  ) => {
    if (movendo) return false;
    setMovendo(true);
    const saida = await acoes.trocarGrupos(produto, grupo, mudar, rotulo);
    setMovendo(false);
    setRecusa(saida.ok ? null : saida.erro ? t("cardapio.casa.complementos.bloco.falhou", { motivo: saida.erro }) : t("cardapio.casa.comum.gravacao.naoSalvo"));
    return saida.ok;
  };

  const fecharPainel = () => {
    setAncora(null);
    setBusca("");
    caixaDoLigar.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };

  /* "Inteira ou meio a meio": a mesma guarda do painel de antes. */
  const ehMeio = produto.builderKind === "HALF_AND_HALF";
  const guarda = halvesCheck(ligados, "HALF_AND_HALF", produto.builderKind, ids.length);
  const travas = travasDoMeioAMeio(ligados);
  const antigo = ehMeio && !guarda.explicit && guarda.canSave;
  const mostrarTravas = (ehMeio || pediuMeio) && !antigo && travas.length > 0;
  const mostraMeio = produto.type === "SIMPLE" || ehMeio;

  const termo = fold(busca).trim();
  const paraLigar = gruposDaLoja.filter((grupo) => !ids.includes(grupo.id) && (!termo || fold(grupo.name).includes(termo)));

  return (
    <div ref={raiz} className="cda-com-bloco" data-produto={produto.id} data-inv="E5">
      {ligados.length > 1 ? <p className="cda-com-nota">{t("cardapio.casa.complementos.bloco.ordem")}</p> : null}
      {ligados.length ? (
        <ul className="cda-com-bloco__grupos" aria-busy={movendo || undefined} data-simetria="livre">
          {ligados.map((grupo, indice) => {
            const Icone = ICONE_DO_TIPO[tipoDe(grupo)];
            const outros = produtosDe(grupo.id).filter((item) => item.id !== produto.id).length;
            const estaAberto = aberto === grupo.id;
            return (
              <li key={grupo.id} className={estaAberto ? "cda-com-grupo cda-com-grupo--aberto" : "cda-com-grupo"} data-grupo={grupo.id}>
                <div className="cda-com-grupo__linha">
                  {pode.editar ? (
                    <span className="cda-com-grupo__mover" data-inv="E5.ordem H14">
                      <Button
                        variant="ghost"
                        className="cda-com-grupo__seta"
                        aria-label={t("cardapio.casa.complementos.bloco.subir", { nome: grupo.name })}
                        aria-disabled={indice === 0 ? true : undefined}
                        onClick={() => {
                          if (indice > 0)
                            void trocar(grupo, (atuais) => moveGroup(atuais, atuais.indexOf(grupo.id), -1), {
                              key: "cardapio.casa.complementos.historico.ordemDosGrupos",
                              params: { name: nomeCurto(produto.name) },
                            });
                        }}
                      >
                        <ArrowUp size={20} aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        className="cda-com-grupo__seta"
                        aria-label={t("cardapio.casa.complementos.bloco.descer", { nome: grupo.name })}
                        aria-disabled={indice >= ligados.length - 1 ? true : undefined}
                        onClick={() => {
                          if (indice < ligados.length - 1)
                            void trocar(grupo, (atuais) => moveGroup(atuais, atuais.indexOf(grupo.id), 1), {
                              key: "cardapio.casa.complementos.historico.ordemDosGrupos",
                              params: { name: nomeCurto(produto.name) },
                            });
                        }}
                      >
                        <ArrowDown size={20} aria-hidden="true" />
                      </Button>
                    </span>
                  ) : null}
                  <span className="cda-com-mestre__icone" aria-hidden="true">
                    <Icone size={16} />
                  </span>
                  <span className="cda-com-grupo__texto">
                    <button
                      type="button"
                      className="cda-com-grupo__nome"
                      aria-expanded={estaAberto}
                      aria-label={estaAberto ? t("cardapio.casa.complementos.bloco.fechar", { nome: grupo.name }) : t("cardapio.casa.complementos.bloco.abrir", { nome: grupo.name })}
                      data-campo={`complementos.grupo:${grupo.id}`}
                      onClick={() => setAberto(estaAberto ? null : grupo.id)}
                    >
                      <span className="cda-com-grupo__nome-texto">{grupo.name}</span>
                      <span className="cda-com-grupo__regra">{textos.regra(grupo)}</span>
                      <ChevronRight className="cda-com-grupo__seta-nome" size={16} aria-hidden="true" />
                    </button>
                    {grupo.isActive ? (
                      <span className="cda-com-grupo__resumo">
                        {[textos.opcoes(grupo, letrasDasOpcoes), outros ? t("cardapio.casa.complementos.bloco.tambemEm", { count: outros }) : t("cardapio.casa.complementos.bloco.soNeste")].join(
                          textos.separador,
                        )}
                      </span>
                    ) : (
                      <span className="cda-com-grupo__resumo" data-inv="E5.desligado">
                        {t("cardapio.casa.complementos.bloco.desligadoLigue")}
                      </span>
                    )}
                  </span>
                  {pode.editar ? (
                    <Button
                      variant="ghost"
                      aria-label={t("cardapio.casa.complementos.bloco.desligarDe", { grupo: grupo.name })}
                      onClick={() => {
                        void trocar(grupo, (atuais) => unlinkGroup(atuais, grupo.id), {
                          key: "cardapio.casa.complementos.historico.desligou",
                          params: { grupo: grupo.name, name: nomeCurto(produto.name) },
                        }).then((ok) => {
                          if (ok && aberto === grupo.id) setAberto(null);
                        });
                      }}
                    >
                      {t("cardapio.casa.complementos.bloco.desligar")}
                    </Button>
                  ) : null}
                </div>
                {estaAberto ? (
                  <div className="cda-com-grupo__aberto">
                    {/* A frase a esquerda e o "ir" a direita; quando a frase quebra, o "ir" desce (a frase fica em 2 linhas). */}
                    <div className="cda-com-grupo__muda">
                      <p className="cda-com-grupo__muda-frase">
                        {t("cardapio.casa.complementos.opcoes.mudaEm", { count: Math.max(1, produtosDe(grupo.id).length), grupo: grupo.name })}
                      </p>
                      <IrPara
                        rotulo={t("cardapio.casa.complementos.opcoes.mudarRegra")}
                        aoIr={() => ir({ area: "complementos", grupo: grupo.id }, { chegada: { doProduto: produto.id } })}
                      />
                    </div>
                    {isFlavorGroup(grupo) ? (
                      <SaboresDaPizzaNoProduto grupo={grupo} produto={produto} gruposDaLoja={gruposDaLoja} />
                    ) : (
                      <div className="cda-com-opcoes__lista" data-inv="N.opcao-no-produto" data-simetria="livre">
                        {[...grupo.modifiers]
                          .sort((a, b) => a.sortOrder - b.sortOrder)
                          .map((opcao) => (
                            <LinhaDaOpcao
                              key={opcao.id}
                              grupo={grupo}
                              opcao={opcao}
                              gruposDaLoja={gruposDaLoja}
                              aberta={opcaoAberta === opcao.id}
                              aoAbrir={(abrir) => setOpcaoAberta(abrir ? opcao.id : null)}
                            />
                          ))}
                        {pode.editar ? <NovaOpcao grupo={grupo} rotulo={t("cardapio.casa.complementos.opcoes.nova")} /> : null}
                      </div>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cda-com-nota">{t("cardapio.casa.complementos.bloco.nenhumGrupo")}</p>
      )}
      {recusa ? (
        <p className="cda-com-erro" role="alert">
          {recusa}
        </p>
      ) : null}
      {pode.editar ? (
        <span ref={caixaDoLigar} className="cda-com-bloco__ligar" data-inv="4.ligar H13">
          <Button
            variant="secondary"
            aria-haspopup="dialog"
            aria-expanded={ancora !== null}
            data-campo={CAMPO_DO_LIGAR}
            iconLeft={<Link2 size={16} aria-hidden="true" />}
            onClick={() => (ancora ? fecharPainel() : setAncora(caixaDoLigar.current))}
          >
            {t("cardapio.casa.complementos.bloco.ligarUmGrupo")}
          </Button>
        </span>
      ) : null}
      <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={fecharPainel} variante="cartao" rotulo={t("cardapio.casa.complementos.bloco.ligarPainel")}>
        <span className="cdf-ctl">
          <input
            type="search"
            value={busca}
            autoComplete="off"
            placeholder={t("cardapio.casa.complementos.bloco.buscarGrupo")}
            aria-label={t("cardapio.casa.complementos.bloco.buscarGrupo")}
            onChange={(evento) => setBusca(evento.target.value)}
          />
        </span>
        <ul className="cda-com-escolha">
          {paraLigar.map((grupo) => {
            const Icone = ICONE_DO_TIPO[tipoDe(grupo)];
            return (
              <li key={grupo.id}>
                <button
                  type="button"
                  className={grupo.isActive ? "cda-com-escolha__grupo" : "cda-com-escolha__grupo cda-com-escolha__grupo--desligado"}
                  aria-disabled={grupo.isActive ? undefined : true}
                  onClick={() => {
                    if (!grupo.isActive) return;
                    fecharPainel();
                    void trocar(grupo, (atuais) => linkGroups(atuais, [grupo.id]), {
                      key: "cardapio.casa.complementos.historico.ligou",
                      params: { grupo: grupo.name, name: nomeCurto(produto.name) },
                    }).then((ok) => {
                      if (ok) setAberto(grupo.id);
                    });
                  }}
                >
                  <span className="cda-com-mestre__icone" aria-hidden="true">
                    <Icone size={16} />
                  </span>
                  <span className="cda-com-escolha__texto">
                    <span className="cda-com-escolha__nome">{grupo.name}</span>
                    {grupo.isActive ? (
                      <span className="cda-com-escolha__detalhe">{textos.regra(grupo)}</span>
                    ) : (
                      <span className="cda-com-escolha__detalhe" data-inv="E5.desligado">
                        {t("cardapio.casa.complementos.bloco.desligadoLigue")}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
          {!paraLigar.length ? (
            <li className="cda-com-escolha__nada" role="status">
              {t("cardapio.casa.complementos.bloco.nadaAchado", { termo: busca.trim() })}
            </li>
          ) : null}
        </ul>
      </PainelPreso>
      {mostraMeio ? (
        <div className="cda-com-bloco__meio" data-inv="1.montar E1.meio-a-meio E5.meio-a-meio.uma-lista E5.meio-a-meio.um-tamanho E5.meio-a-meio.obrigatorio-com-opcao T8">
          {pode.editar ? (
            <CasaLinhaChave
              icon={Pizza}
              titulo={t("cardapio.casa.complementos.bloco.inteiraOuMeio")}
              frase={t("cardapio.casa.complementos.bloco.inteiraOuMeioFrase")}
              ligado={ehMeio}
              estadoLigado={t("cardapio.casa.complementos.bloco.meioAMeio")}
              estadoDesligado={t("cardapio.casa.complementos.bloco.soInteira")}
              gravacao={meio.gravacao}
              textos={textosDoCampo}
              onTentar={meio.tentar}
              onTrocar={(ligar) => {
                if (!ligar) {
                  setPediuMeio(false);
                  void meio.gravar(() => actions.setBuilderKind(produto, "NONE"), () => !actions.isPending(produto.id));
                  return;
                }
                setPediuMeio(true);
                if (!guarda.ready) return;
                void meio.gravar(() => actions.setBuilderKind(produto, "HALF_AND_HALF"), () => !actions.isPending(produto.id));
              }}
            />
          ) : (
            <p className="cda-com-nota">
              {t("cardapio.casa.complementos.bloco.inteiraOuMeio")}
              {textos.separador}
              {ehMeio ? t("cardapio.casa.complementos.bloco.meioAMeio") : t("cardapio.casa.complementos.bloco.soInteira")}
            </p>
          )}
          {mostrarTravas ? (
            <ul className="cda-com-bloco__travas" aria-live="polite">
              {travas.map((trava) => (
                <li key={trava.tipo === "obrigatorioSemOpcao" ? `${trava.tipo}:${trava.nome}` : trava.tipo} className="cda-com-trava">
                  {trava.tipo === "faltaLista" && pode.editar ? (
                    <FaltaIsto rotulo={textos.trava(trava)} campo={CAMPO_DO_LIGAR} />
                  ) : (
                    <>
                      <TriangleAlert size={16} aria-hidden="true" />
                      <span>{textos.trava(trava)}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {produto.type === "COMBO" ? (
        <SegundaOnda
          rotulo={t("cardapio.casa.complementos.bloco.itensDoCombo")}
          frase={t("cardapio.casa.complementos.bloco.itensDoComboFrase")}
          selo={t("cardapio.casa.comum.segundaOnda")}
        />
      ) : null}
    </div>
  );
}
