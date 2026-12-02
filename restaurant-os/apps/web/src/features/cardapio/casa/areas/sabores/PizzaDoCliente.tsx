import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Pizza } from "lucide-react";
import { useTranslation } from "react-i18next";
import { rosMotion } from "../../../../../design-system/v2/motion-config";
import type { Modifier, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { fold } from "../../../../novo-pedido/model/board-layout";
import { formatMoney } from "../../../model/dinheiro";
import { halvesCheck, linkedIds } from "../../../model/grupos";
import { joinList } from "../../../model/texto";
import { CasaLinhaChave, CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { CLASSE_DO_VOO, semMovimento, voar } from "../../movimento/voo";
import { IrPara } from "../../pecas/IrPara";
import { PainelPreso } from "../../pecas/PainelPreso";
import { useGravacaoDoCampo } from "../../use-gravacao";
import { contaDaPizza, escolhaPadrao, fraseDaLinha, type PrecoDigitado } from "./conta-da-pizza";
import { DiscoDaPizza, type MetadeNova } from "./DiscoDaPizza";
import { devolverFoco } from "./foco";
import { faixaDaBorda, grupoDeBorda, grupoDeTamanho, opcoesEmOrdem, pizzaDaLista, pizzasAVista, pizzasMeioAMeio, type ColunaDaGrade } from "./grade";
import { ValorQueTroca } from "./ValorQueTroca";
import "./sabores.css";

/*
 * O CARTAO "A PIZZA DO CLIENTE" (conceito 4.4; cena 6 da conceito 11). Torna
 * concreta a regra que mais confunde: 1 ou 2 sabores, vale o mais caro, o
 * tamanho multiplica.
 *   - o segmentado de qual pizza: as listas da familia ([Grande | Pequena |
 *     Calzone]), ou as opcoes do grupo Tamanho na casa que vende por tamanho;
 *   - o disco de 160 com a foto de cada metade; a metade vazia e tracejada;
 *   - a regra vem da lista: com maximo 2, "1a metade [Abobrinha]" e "2a
 *     metade [Atum II]" (o mais barato e o mais caro a venda, para mostrar a
 *     faixa); com maximo 1, o disco inteiro, "Sabor [Calabresa]" e "Esta lista
 *     vende 1 sabor por pizza.";
 *   - "O cliente paga" (X, Space Grotesk tabular xl/700), que acompanha ao vivo o preco
 *     digitado na grade; so o trecho que mudou troca (`ValorQueTroca`, sem
 *     passar pelos valores do meio);
 *   - com tamanho e multiplicador, a conta em tres linhas ("Pizza R$ 69,90",
 *     "Grande + R$ 50,00", "Camarao R$ 18,00 x 1,6 = R$ 28,80");
 *   - "Vende meio a meio em: ... - Mudar" (a chave "Inteira ou meio a meio"
 *     de cada pizza, presa ao link) e "Borda: 7 opcoes ... - Mudar Bordas"
 *     (abre o produto da pizza na parte Complementos, com a borda aberta);
 *   - "Limpar a pizza".
 * A conta e a do servidor (`contaDaPizza`). Na faixa estreita (1366) o cartao
 * vira uma faixa (disco de 112, as metades e o valor) que encolhe para a
 * linha de 52 quando a grade rola (e com o reajuste ou o lote abertos); no
 * celular, uma faixa que abre o disco de 160. O disco tem so as duas medidas
 * da regua (112 e 160).
 * CENA 6, em fila: a foto do sabor escolhido voa ate a metade; so quando
 * pousa a metade troca (preenche de .92 a 1) e "O cliente paga" troca o
 * trecho que mudou. O botao da metade diz o sabor novo na hora (e o
 * controle). No maximo 2 elementos com transform ao mesmo tempo: o voo, ou a
 * metade (so a do lado escolhido) e o trecho do valor.
 * Comentario sem acento (catraca de i18n).
 */

export type ModoDaPizza = "cartao" | "faixa" | "celular";

export type PizzaDoClienteProps = {
  colunas: readonly ColunaDaGrade[];
  /** A lista escolhida no segmentado (a coluna em foco na grade puxa a escolha). */
  lista: string | null;
  aoEscolherLista: (lista: string) => void;
  /** As pizzas da loja (para "Vende meio a meio em"). */
  produtos: readonly Product[];
  digitado: PrecoDigitado;
  modo: ModoDaPizza;
  /** A faixa encolheu (a grade rolou). */
  compacta?: boolean;
};

type EscolhaGuardada = { sabores: (string | null)[]; tamanho: string | null };

/** A metade cujo sabor novo esta voando: ate pousar, o disco e a conta mostram o de antes. */
type SaborEmVoo = { coluna: string; indice: number; antes: string | null };

/*
 * O VOO DA FOTO DO SABOR ATE A METADE (cena 6): o voo da casa (`voar`, 520) e,
 * quando ele termina (o fim da animacao do ponto), `pousar`. Sem movimento,
 * sem o ponto ou com a aba escondida, pousa na hora. A reserva (o voo mais a
 * saida rapida, pelos tokens) cobre o relogio das animacoes parado com o
 * painel do navegador escondido. Devolve como parar sem pousar (outra escolha
 * antes do pouso, ou a tela saiu).
 */
function voarAteAMetade(de: HTMLElement | null, para: HTMLElement | null, pousar: () => void): () => void {
  const nada = () => undefined;
  if (semMovimento() || typeof document === "undefined" || document.hidden || !de || !para) {
    pousar();
    return nada;
  }
  voar(de, para);
  const ponto = document.body.lastElementChild;
  const animacao = ponto instanceof HTMLElement && ponto.classList.contains(CLASSE_DO_VOO) && typeof ponto.getAnimations === "function" ? ponto.getAnimations()[0] : undefined;
  if (!animacao) {
    pousar();
    return nada;
  }
  let vale = true;
  const uma = () => {
    if (!vale) return;
    vale = false;
    window.clearTimeout(reserva);
    pousar();
  };
  const reserva = window.setTimeout(uma, Math.round((rosMotion.duration.fly + rosMotion.duration.fast) * 1000));
  animacao.finished.then(uma, uma);
  return () => {
    vale = false;
    window.clearTimeout(reserva);
  };
}

/** O painel preso ao botao da metade: a busca e os sabores a venda da lista. */
function EscolhaDoSabor({
  rotulo,
  sabor,
  opcoes,
  aoEscolher,
}: {
  rotulo: string;
  sabor: Modifier | null;
  opcoes: readonly Modifier[];
  aoEscolher: (opcao: Modifier, origem: HTMLElement | null) => void;
}) {
  const { t } = useTranslation();
  const caixa = useRef<HTMLSpanElement | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const [busca, setBusca] = useState("");
  const aberto = ancora !== null;
  const termo = fold(busca).trim();
  const achadas = termo ? opcoes.filter((opcao) => fold(opcao.name).includes(termo)) : opcoes;
  const fechar = () => {
    setAncora(null);
    setBusca("");
    devolverFoco(caixa.current);
  };
  return (
    <span className="cda-sab-pizza__metade">
      <span className="cda-sab-pizza__parte" aria-hidden="true">
        {rotulo}
      </span>
      <span ref={caixa} className="cda-sab-pizza__escolher">
        <Button
          variant="secondary"
          aria-haspopup="dialog"
          aria-expanded={aberto}
          aria-label={t("cardapio.casa.sabores.pizza.trocar", { parte: rotulo })}
          iconRight={<ChevronDown size={16} aria-hidden="true" />}
          onClick={() => (aberto ? fechar() : setAncora(caixa.current))}
        >
          {sabor ? sabor.name : t("cardapio.casa.sabores.pizza.escolha")}
        </Button>
      </span>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={fechar} variante="cartao" rotulo={rotulo}>
        <label className="cda-sab-escolha__busca">
          <span className="ros-sr-only">{t("cardapio.casa.sabores.pizza.buscar")}</span>
          <span className="cdf-ctl">
            <input
              type="search"
              value={busca}
              placeholder={t("cardapio.casa.sabores.pizza.buscar")}
              autoComplete="off"
              onChange={(evento) => setBusca(evento.target.value)}
            />
          </span>
        </label>
        <ul className="cda-sab-escolha__lista">
          {achadas.map((opcao) => (
            <li key={opcao.id}>
              <button
                type="button"
                className={sabor?.id === opcao.id ? "cda-sab-escolha__item is-on" : "cda-sab-escolha__item"}
                aria-pressed={sabor?.id === opcao.id}
                onClick={(evento) => {
                  aoEscolher(opcao, evento.currentTarget);
                  fechar();
                }}
              >
                <span className="cda-sab-escolha__nome">{opcao.name}</span>
                <span className="cda-sab-escolha__preco">{formatMoney(opcao.priceCents)}</span>
              </button>
            </li>
          ))}
          {!achadas.length ? (
            <li className="cda-sab-escolha__nada" role="status">
              {t("cardapio.casa.sabores.pizza.nadaAchado", { termo: busca.trim() })}
            </li>
          ) : null}
        </ul>
      </PainelPreso>
    </span>
  );
}

/** "Vende meio a meio em: ... - Mudar": a chave de cada pizza da loja, presa ao link. */
function MeioAMeio({ produtos }: { produtos: readonly Product[] }) {
  const { t, i18n } = useTranslation();
  const { data, actions, abrirProduto, pode } = useCasa();
  const link = useRef<HTMLSpanElement | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const aberto = ancora !== null;
  const fechar = () => {
    setAncora(null);
    devolverFoco(link.current);
  };
  const pizzas = useMemo(
    () =>
      produtos.filter((produto) =>
        (produto.modifierGroups ?? []).some((vinculo) => data.groupsById.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId)?.builderRole === "HALVES"),
      ),
    [produtos, data.groupsById],
  );
  const meio = pizzasMeioAMeio(produtos);
  /* No maximo duas pelo nome e "e mais 3": a frase cabe em 2 linhas no cartao (o painel lista todas). */
  const { aVista, resto } = pizzasAVista(meio.map((item) => item.nome));
  const lista =
    resto > 0
      ? t("cardapio.casa.sabores.pizza.pizzasEMais", {
          pizzas: aVista.length > 1 ? t("cardapio.casa.sabores.pizza.duasPizzas", { a: aVista[0], b: aVista[1] }) : (aVista[0] ?? ""),
          count: resto,
        })
      : joinList(i18n.language, aVista);
  const texto = meio.length ? t("cardapio.casa.sabores.pizza.meioAMeio", { pizzas: lista }) : t("cardapio.casa.sabores.pizza.nenhumaMeioAMeio");
  return (
    <p className="cda-sab-pizza__linha" data-inv="5.regra" data-simetria="livre">
      <span>{texto}</span>
      {pode.editar && pizzas.length ? (
        <span ref={link} className="cda-sab-pizza__ir">
          <IrPara
            rotulo={t("cardapio.casa.sabores.pizza.mudar")}
            descricao={t("cardapio.casa.sabores.pizza.mudarMeioAMeio")}
            aoIr={() => (aberto ? fechar() : setAncora(link.current))}
          />
        </span>
      ) : null}
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={fechar} variante="cartao" rotulo={t("cardapio.casa.sabores.pizza.mudarMeioAMeio")}>
        {pizzas.map((produto) => (
          <ChaveDoMeioAMeio
            key={produto.id}
            produto={produto}
            aoTravar={() => {
              setAncora(null);
              abrirProduto(produto.id, { bloco: "complementos" });
            }}
            ligar={(kind) => actions.setBuilderKind(produto, kind)}
            pronta={(() => {
              const ligados = linkedIds((produto.modifierGroups ?? []).map((vinculo, indice) => ({ modifierGroupId: vinculo.modifierGroup?.id ?? vinculo.modifierGroupId, sortOrder: vinculo.sortOrder ?? indice })))
                .flatMap((id) => data.groupsById.get(id) ?? []);
              return halvesCheck(ligados, "HALF_AND_HALF", produto.builderKind ?? "NONE", ligados.length).canSave;
            })()}
          />
        ))}
      </PainelPreso>
    </p>
  );
}

function ChaveDoMeioAMeio({
  produto,
  pronta,
  ligar,
  aoTravar,
}: {
  produto: Product;
  pronta: boolean;
  ligar: (kind: "NONE" | "HALF_AND_HALF") => Promise<boolean>;
  aoTravar: () => void;
}) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const { gravacao, gravar } = useGravacaoDoCampo(actions.errorOf(produto.id, "builder"), `produto:${produto.id}:builder`);
  const ligado = produto.builderKind === "HALF_AND_HALF";
  return (
    <CasaLinhaChave
      titulo={nomeCurto(produto.name)}
      frase={t("cardapio.casa.sabores.pizza.inteiraOuMeio")}
      ligado={ligado}
      estadoLigado={t("cardapio.casa.sabores.pizza.meioAMeioLigado")}
      estadoDesligado={t("cardapio.casa.sabores.pizza.soInteira")}
      gravacao={gravacao}
      onTrocar={(novo) => {
        if (novo && !pronta) {
          aoTravar();
          return;
        }
        void gravar(
          () => ligar(novo ? "HALF_AND_HALF" : "NONE"),
          () => !actions.isPending(produto.id),
        );
      }}
    />
  );
}

export function PizzaDoCliente({ colunas, lista, aoEscolherLista, produtos, digitado, modo, compacta = false }: PizzaDoClienteProps) {
  const { t, i18n } = useTranslation();
  const { data, ir } = useCasa();
  const id = useId();
  const disco = useRef<HTMLSpanElement | null>(null);
  const [aberta, setAberta] = useState(false);
  const [escolhas, setEscolhas] = useState<Readonly<Record<string, EscolhaGuardada>>>({});
  /* A metade que acabou de ganhar sabor, na lista dela (so ela entra na mola: cena 6). */
  const [nova, setNova] = useState<(MetadeNova & { coluna: string }) | null>(null);
  /* O sabor em voo: ate pousar, a metade dele e a conta mostram o de antes (cena 6). */
  const [voando, setVoando] = useState<SaborEmVoo | null>(null);
  const pararVoo = useRef<(() => void) | null>(null);
  useEffect(() => () => pararVoo.current?.(), []);
  const coluna = colunas.find((item) => item.id === lista) ?? colunas[0] ?? null;
  const pizza = coluna ? pizzaDaLista(coluna) : null;
  const tamanho = grupoDeTamanho(pizza, data.groupsById);
  const borda = grupoDeBorda(pizza, data.groupsById);
  if (!coluna) return null;

  const grupo = coluna.grupo;
  const padrao = escolhaPadrao(grupo, tamanho);
  const guardada = escolhas[coluna.id];
  const porId = (alvo: string | null, de: readonly Modifier[]) => (alvo ? (de.find((opcao) => opcao.id === alvo && opcao.isActive) ?? null) : null);
  /* `sabores` e a escolha (os botoes das metades dizem na hora); `noDisco` e o que pousou (o disco e a conta). */
  const sabores = guardada ? guardada.sabores.map((alvo) => porId(alvo, grupo.modifiers)) : [...padrao.sabores];
  const noDisco = voando && voando.coluna === coluna.id ? sabores.map((opcao, indice) => (indice === voando.indice ? porId(voando.antes, grupo.modifiers) : opcao)) : sabores;
  const tamanhoEscolhido = tamanho ? (guardada ? porId(guardada.tamanho, tamanho.modifiers) : null) ?? padrao.tamanho : null;
  const conta = contaDaPizza({
    produto: pizza ?? { name: coluna.rotulo, priceCents: 0, builderKind: "NONE" },
    lista: grupo,
    tamanho,
    escolha: { sabores: noDisco, tamanho: tamanhoEscolhido },
    digitado,
    nomeDaBase: pizza ? nomeCurto(pizza.name) : coluna.rotulo,
  });
  const aVenda = opcoesEmOrdem(grupo)
    .filter((opcao) => opcao.isActive)
    .sort((a, b) => a.name.localeCompare(b.name, i18n.language));
  const guardar = (proxima: EscolhaGuardada) => setEscolhas((antes) => ({ ...antes, [coluna.id]: proxima }));
  const idsDosSabores = sabores.map((opcao) => opcao?.id ?? null);
  /*
   * CENA 6, em ordem: a foto do sabor voa ate a metade; quando pousa, a
   * metade preenche de .92 a 1 e "O cliente paga" troca so o trecho que
   * mudou. Em fila, nunca juntos: no maximo o voo, ou a metade e o trecho.
   * A metade nova vai pelo lado (com o mesmo sabor nas duas, so a escolhida
   * entra) e pela lista (trocar de lista no segmentado nao anima nada).
   * Sem movimento, troca seca.
   */
  const escolher = (indice: number, opcao: Modifier, origem: HTMLElement | null) => {
    const lado = conta.maximo >= 2 ? (indice === 0 ? "esq" : "dir") : "esq";
    const alvo = disco.current?.querySelector<HTMLElement>(`[data-lado="${lado}"]`) ?? disco.current;
    const proximos = [...idsDosSabores];
    proximos[indice] = opcao.id;
    const antes = noDisco[indice]?.id ?? null;
    pararVoo.current?.();
    guardar({ sabores: proximos, tamanho: tamanhoEscolhido?.id ?? null });
    setNova(null);
    setVoando({ coluna: coluna.id, indice, antes });
    pararVoo.current = voarAteAMetade(origem, alvo, () => {
      pararVoo.current = null;
      setVoando(null);
      setNova({ coluna: coluna.id, lado, id: opcao.id });
    });
  };
  const metades = noDisco.slice(0, conta.maximo).map((opcao) => (opcao ? { id: opcao.id, nome: opcao.name, fotoUrl: opcao.imageUrl ?? null } : null));
  const nomesNoDisco = noDisco.filter((opcao): opcao is Modifier => Boolean(opcao)).map((opcao) => opcao.name);
  const rotuloDoDisco = nomesNoDisco.length
    ? t("cardapio.casa.sabores.pizza.disco", { sabores: joinList(i18n.language, nomesNoDisco) })
    : t("cardapio.casa.sabores.pizza.discoVazio");
  const valor = formatMoney(conta.total);
  const faixaDeBorda = borda ? faixaDaBorda(borda) : null;
  const tamanhos = tamanho ? opcoesEmOrdem(tamanho).filter((opcao) => opcao.isActive) : [];
  const segmentado = tamanho ? (
    <CasaSegmentado
      rotulo={t("cardapio.casa.sabores.pizza.tamanhos")}
      opcoes={tamanhos.map((opcao) => ({ valor: opcao.id, rotulo: opcao.name }))}
      valor={tamanhoEscolhido?.id ?? ""}
      onEscolher={(valorEscolhido) => guardar({ sabores: idsDosSabores, tamanho: valorEscolhido })}
    />
  ) : colunas.length > 1 ? (
    <CasaSegmentado
      rotulo={t("cardapio.casa.sabores.pizza.qual")}
      opcoes={colunas.map((item) => ({ valor: item.id, rotulo: item.rotulo }))}
      valor={coluna.id}
      onEscolher={aoEscolherLista}
    />
  ) : null;
  const metadesDaPizza =
    conta.maximo >= 2 ? (
      <>
        <EscolhaDoSabor rotulo={t("cardapio.casa.sabores.pizza.metade1")} sabor={sabores[0] ?? null} opcoes={aVenda} aoEscolher={(opcao, origem) => escolher(0, opcao, origem)} />
        <EscolhaDoSabor rotulo={t("cardapio.casa.sabores.pizza.metade2")} sabor={sabores[1] ?? null} opcoes={aVenda} aoEscolher={(opcao, origem) => escolher(1, opcao, origem)} />
      </>
    ) : (
      <EscolhaDoSabor rotulo={t("cardapio.casa.sabores.pizza.sabor")} sabor={sabores[0] ?? null} opcoes={aVenda} aoEscolher={(opcao, origem) => escolher(0, opcao, origem)} />
    );
  const paga = (
    <div className="cda-sab-pizza__paga" aria-live="polite">
      <span className="cda-sab-pizza__olho-paga">{t("cardapio.casa.sabores.pizza.paga")}</span>
      <ValorQueTroca className="cda-sab-pizza__valor" valor={valor} />
    </div>
  );

  if (modo === "faixa" && compacta) {
    const partes = noDisco
      .slice(0, conta.maximo)
      .filter((opcao): opcao is Modifier => Boolean(opcao))
      .map((opcao) => (conta.maximo >= 2 ? t("cardapio.casa.sabores.pizza.metade", { sabor: opcao.name }) : opcao.name));
    const metadesTexto = partes.length === 2 ? t("cardapio.casa.sabores.pizza.juntar", { a: partes[0], b: partes[1] }) : (partes[0] ?? "");
    return (
      <section className="cda-sab-pizza cda-sab-pizza--compacta" aria-labelledby={`${id}-olho`}>
        <h3 className="ros-sr-only cda-sab-oculto" id={`${id}-olho`}>
          {t("cardapio.casa.sabores.pizza.olho")}
        </h3>
        <Pizza className="cda-sab-pizza__icone" size={16} aria-hidden="true" />
        <p className="cda-sab-pizza__resumo">{t("cardapio.casa.sabores.pizza.faixa", { metades: metadesTexto, preco: valor })}</p>
      </section>
    );
  }

  if (modo === "celular" && !aberta) {
    return (
      <section className="cda-sab-pizza cda-sab-pizza--fechada" aria-labelledby={`${id}-olho`}>
        <button type="button" className="cda-sab-pizza__abrir" aria-expanded={false} onClick={() => setAberta(true)}>
          <Pizza size={16} aria-hidden="true" />
          <span className="cda-sab-pizza__olho" id={`${id}-olho`}>
            {t("cardapio.casa.sabores.pizza.olho")}
          </span>
          <span className="cda-sab-pizza__mini">{valor}</span>
        </button>
      </section>
    );
  }

  const tamanhoDoDisco = modo === "faixa" ? 112 : 160;
  return (
    <section className={`cda-sab-pizza cda-sab-pizza--${modo}`} aria-labelledby={`${id}-olho`} data-inv="5.regra">
      {modo === "celular" ? (
        <button type="button" className="cda-sab-pizza__abrir" aria-expanded onClick={() => setAberta(false)}>
          <Pizza size={16} aria-hidden="true" />
          <span className="cda-sab-pizza__olho" id={`${id}-olho`}>
            {t("cardapio.casa.sabores.pizza.olho")}
          </span>
        </button>
      ) : (
        <h3 className={modo === "faixa" ? "ros-sr-only cda-sab-oculto" : "cda-sab-pizza__olho"} id={`${id}-olho`}>
          {t("cardapio.casa.sabores.pizza.olho")}
        </h3>
      )}
      {modo !== "faixa" ? segmentado : null}
      <div className="cda-sab-pizza__miolo">
        <DiscoDaPizza
          ref={disco}
          metades={metades}
          tamanho={tamanhoDoDisco}
          rotulo={rotuloDoDisco}
          vazia={t("cardapio.casa.sabores.pizza.escolha")}
          nova={nova && nova.coluna === coluna.id ? { lado: nova.lado, id: nova.id } : null}
        />
        <div className="cda-sab-pizza__metades">
          {modo === "faixa" ? segmentado : null}
          {metadesDaPizza}
          {modo === "faixa" ? paga : null}
        </div>
      </div>
      {modo !== "faixa" ? (
        <>
          {conta.maximo < 2 ? <p className="cda-sab-pizza__regra">{t("cardapio.casa.sabores.pizza.umSabor")}</p> : null}
          {conta.linhas.length ? (
            <ul className="cda-sab-pizza__conta">
              {conta.linhas.map((linha) => {
                const frase = fraseDaLinha(linha, formatMoney, i18n.language);
                return <li key={linha.tipo}>{t(frase.key, frase.params)}</li>;
              })}
            </ul>
          ) : null}
          {paga}
          {conta.regra === "tamanho" ? (
            <>
              {/* A regra da conceito em duas frases: numa so, ela passaria de 2 linhas no cartao de 300. */}
              <p className="cda-sab-pizza__regra">{t("cardapio.casa.sabores.pizza.regraTamanho")}</p>
              <p className="cda-sab-pizza__regra">{t("cardapio.casa.sabores.pizza.regraSomam")}</p>
            </>
          ) : conta.regra === "maisCaro" ? (
            <p className="cda-sab-pizza__regra">{t("cardapio.casa.sabores.pizza.regraMaisCaro", { count: conta.maximo })}</p>
          ) : null}
          {modo === "cartao" ? (
            <>
              <MeioAMeio produtos={produtos} />
              {borda && faixaDeBorda && pizza ? (
                <p className="cda-sab-pizza__linha" data-simetria="livre">
                  <span>
                    {faixaDeBorda.menor === faixaDeBorda.maior
                      ? t("cardapio.casa.sabores.pizza.bordaUma", {
                          preco: faixaDeBorda.menor === 0 ? t("cardapio.casa.sabores.pizza.incluso") : t("cardapio.casa.sabores.pizza.mais", { preco: formatMoney(faixaDeBorda.menor) }),
                        })
                      : t("cardapio.casa.sabores.pizza.borda", {
                          count: faixaDeBorda.opcoes,
                          de: faixaDeBorda.menor === 0 ? t("cardapio.casa.sabores.pizza.incluso") : t("cardapio.casa.sabores.pizza.mais", { preco: formatMoney(faixaDeBorda.menor) }),
                          ate: t("cardapio.casa.sabores.pizza.mais", { preco: formatMoney(faixaDeBorda.maior) }),
                        })}
                  </span>
                  <span className="cda-sab-pizza__ir">
                    <IrPara
                      rotulo={t("cardapio.casa.sabores.pizza.mudarBordas", { grupo: borda.name })}
                      aoIr={() => ir({ pagina: "produto", produto: pizza.id, bloco: "complementos", grupo: borda.id }, { modo: "push" })}
                    />
                  </span>
                </p>
              ) : null}
            </>
          ) : null}
          <Button
            variant="ghost"
            className="cda-sab-pizza__limpar"
            onClick={() => {
              pararVoo.current?.();
              pararVoo.current = null;
              setVoando(null);
              guardar({ sabores: sabores.map(() => null), tamanho: tamanhoEscolhido?.id ?? null });
            }}
          >
            {t("cardapio.casa.sabores.pizza.limpar")}
          </Button>
        </>
      ) : null}
    </section>
  );
}
