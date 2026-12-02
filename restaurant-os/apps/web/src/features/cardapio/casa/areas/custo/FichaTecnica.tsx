import { Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { CircleAlert, ListChecks, Plus, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { ensureLocalePart } from "../../../../../i18n";
import type { Ingredient, Product, ProductRecipe } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { retryableLazyComponent } from "../../../../../lib/retryable-lazy";
import { Button } from "../../../../../ui/components/Button";
import { formatQuantity, getActiveFormatting } from "../../../../../ui/formatters";
import { portionDisplay, smallUnitOf } from "../../../../../components/inventory/inventory-quantity";
import { formatMoney } from "../../../model/dinheiro";
import { CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import {
  canaisDoProduto,
  chaveDaFicha,
  corpoDaFicha,
  custoDaFicha,
  custoDaLinha,
  fichaDoServidor,
  fichaMudou,
  guardarFicha,
  insumoServe,
  lerFichaGuardada,
  lerLinha,
  porInsumo,
  problemasDaFicha,
  ROTULO_DA_UNIDADE,
  textoDaQuantidade,
  trocarUnidade,
  unidadeDaLinha,
  versaoDaFicha,
  type LinhaDaFicha,
  type ProblemaDaFicha,
  type RascunhoDaFicha,
} from "./regras-do-custo";
import { FalhaNoLugar } from "./pecas-do-custo";
import {
  podeRepetir,
  useDaMesmaFilial,
  useFraseDoErro,
  useGravadorDaFicha,
  useInsumos,
  useNomeDaFilial,
  useReceita,
  type Resposta,
} from "./use-custo";

/*
 * A FICHA TECNICA DO PRODUTO (conceito 5.2; INVENTARIO 9, E3 e E4), na
 * largura do bloco. Tela nova sobre as rotas de sempre (a decisao de pele do
 * risco R5: o painel de antes trazia a letra de 8 a 10 px, os textos dele, o
 * botao desligado enquanto grava e a lista de insumos num seletor nativo).
 *   - Sem acesso ao estoque: a ficha sai ("A ficha tecnica aparece com acesso
 *     ao estoque."). O custo do bloco segue o do servidor (CodigoECusto diz
 *     por que, e o que falta decidir na linha da 4.11).
 *   - Com acesso so de leitura: a ficha como texto ("... muda com acesso ao
 *     estoque.").
 *   - Para quem muda: cada linha com o insumo, a quantidade (kg e g, L e ml),
 *     o custo da linha e "Tirar"; "Por insumo" abre a busca de 50 em 50, com
 *     "Carregar mais insumos" (numa marca, so os dela e os da operacao);
 *     "Instrucoes internas". A ficha NAO grava sozinha: enquanto ha rascunho,
 *     o resumo diz "Alteracao nao salva", a parte diz "nao salvo" e sair
 *     pergunta. O rascunho mora na casa, nao aqui: mudar a largura remonta o
 *     bloco e ele volta (regras-do-custo.ts). "Salvar ficha" confere antes se
 *     a ficha mudou no servidor (o conflito pede para ver a de agora) e diz o
 *     que o servidor guardou; o trabalho inteiro passa pela casa.
 *   - Sem ficha: "Sem ficha tecnica: vender nao baixa estoque.", "Montar a
 *     ficha" e o cadastro guiado de hoje, sob demanda.
 * Comentario sem acento (catraca de i18n).
 */

const PassoAPasso = retryableLazyComponent(() => Promise.all([import("./PassoAPasso"), ensureLocalePart("inventory")]).then(([modulo]) => modulo));

const INSTRUCOES_MAX = 1000;

/** A virgula ou o ponto da filial (o texto da quantidade segue o mesmo formatador do resto da tela). */
function separadorDecimal(): string {
  try {
    return new Intl.NumberFormat(getActiveFormatting().locale).formatToParts(1.5).find((parte) => parte.type === "decimal")?.value ?? ",";
  } catch {
    return ",";
  }
}

export function FichaTecnica({ produto, aVista }: { produto: Product; aVista: boolean }) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const id = useId();
  const mesmaFilial = useDaMesmaFilial(produto);
  const temEscolhas = (produto.modifierGroups ?? []).length > 0;
  return (
    /* Ficha e codigos sao partes de alturas proprias: a regua nao compara uma com a outra (o de dentro segue conferido). */
    <section className="cda-cus-parte" aria-labelledby={`${id}-titulo`} data-simetria="propria" data-inv="9.ficha E3 V7.ficha R3 R3.ver">
      <div className="cda-cus-parte__cabeca">
        <h4 id={`${id}-titulo`} className="cda-cus-olho">
          {t("cardapio.casa.custo.ficha.titulo")}
        </h4>
        {pode.verEstoque ? (
          <span className="cda-cus-parte__ir" data-inv="E4">
            <LinkParaFora id="cardapioEstoque" rotulo={t("cardapio.casa.custo.ficha.cardapioEstoque")} />
          </span>
        ) : null}
      </div>
      {!pode.verEstoque ? (
        <p className="cda-cus-nota" data-inv="R3.ver">
          {t("cardapio.casa.estado.semEstoque")}
        </p>
      ) : !mesmaFilial ? (
        <FichaDeOutraFilial produto={produto} />
      ) : (
        <FichaComAcesso produto={produto} aVista={aVista} />
      )}
      {temEscolhas ? (
        <SegundaOnda rotulo={t("cardapio.casa.custo.ficha.porSabor")} frase={t("cardapio.casa.custo.ficha.porSaborFrase")} selo={t("cardapio.casa.comum.segundaOnda")} />
      ) : null}
    </section>
  );
}

/** O produto de outra filial: a ficha e o estoque sao da filial dele (o servidor nem le daqui). */
function FichaDeOutraFilial({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const nome = useNomeDaFilial(produto.branchId, pode.marcas);
  return (
    <p className="cda-cus-nota" data-inv="S1">
      {nome ? t("cardapio.casa.custo.ficha.outraFilial", { filial: nome }) : t("cardapio.casa.custo.ficha.outraFilialSemNome")}
    </p>
  );
}

function FichaComAcesso({ produto, aVista }: { produto: Product; aVista: boolean }) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const receita = useReceita(produto.id, aVista);
  if (!receita.data) {
    if (receita.isError) return <FalhaNoLugar texto={t("cardapio.casa.custo.ficha.falhou")} aoTentar={() => void receita.refetch()} />;
    return (
      <div className="cda-cus-espera" aria-busy="true">
        <LugarGuardado forma="linhas" quantos={2} />
      </div>
    );
  }
  return pode.editarEstoque ? <EditorDaFicha produto={produto} servidor={receita.data} /> : <FichaLida servidor={receita.data} />;
}

/** Com acesso ao estoque so para ver: a ficha como texto (a porcao miuda em g ou ml, como no editor). */
function FichaLida({ servidor }: { servidor: ProductRecipe }) {
  const { t } = useTranslation();
  const itens = servidor.recipe?.items ?? [];
  const instrucoes = servidor.recipe?.instructions?.trim() ?? "";
  return (
    <div className="cda-cus-ficha" data-inv="R3.mudar">
      {itens.length ? (
        <ul className="cda-cus-linhas">
          {itens.map((item) => {
            const porcao = portionDisplay(item.quantity, item.ingredient.unit);
            return (
              <li key={item.id} className="cda-cus-linha cda-cus-linha--lida">
                <span className="cda-cus-linha__nome">{item.ingredient.name}</span>{" "}
                <span className="cda-cus-linha__lida">
                  {t("cardapio.casa.custo.ficha.quantidadeLida", { valor: formatQuantity(porcao.value), unidade: t(ROTULO_DA_UNIDADE[porcao.unit]) })}
                </span>{" "}
                <span className="cda-cus-linha__custo">{formatMoney(item.lineCostCents)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cda-cus-nota" data-inv="E3.sem-ficha">
          {t("cardapio.casa.custo.ficha.semFicha")}
        </p>
      )}
      {instrucoes ? <p className="cda-cus-texto">{instrucoes}</p> : null}
      {itens.length ? <p className="cda-cus-total">{t("cardapio.casa.custo.ficha.total", { valor: formatMoney(servidor.recipeCostCents) })}</p> : null}
      <p className="cda-cus-nota">{t("cardapio.casa.estado.estoqueSoLeitura")}</p>
    </div>
  );
}

/** A chave de rascunho e de foco da quantidade de uma linha. */
const campoDaLinha = (insumoId: string) => `custo.ficha:${insumoId}`;

function seletorDoCampo(insumoId: string): string {
  const chave = campoDaLinha(insumoId);
  const escapada = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(chave) : chave.replace(/["\\]/g, "\\$&");
  return `[data-campo="${escapada}"]`;
}

function EditorDaFicha({ produto, servidor }: { produto: Product; servidor: ProductRecipe }) {
  const { t } = useTranslation();
  const { rascunhos, lojaDaLente, data, conexoes, campos, coluna, gravacao } = useCasa();
  const { token } = useAuth();
  const fraseDoErro = useFraseDoErro();
  const { lerAgora, gravar } = useGravadorDaFicha(produto.id);
  const [decimal] = useState(separadorDecimal);
  const base = useMemo(() => fichaDoServidor(servidor, decimal), [servidor, decimal]);
  const chave = chaveDaFicha(produto.id);
  const { visita } = coluna;
  /* O rascunho desta visita volta da casa quando o bloco remonta (a largura que troca a arvore do produto). */
  const [guardado, setRascunho] = useState<RascunhoDaFicha | null>(() => lerFichaGuardada(campos.lerRascunho(chave), visita));
  /* O rascunho que manda o mesmo que a ficha de agora, de outra versao, ja nao e rascunho: o salvar que
     terminou com o bloco remontado, ou outra tela que gravou o mesmo. Sem isto, mexer de novo daria conflito. */
  const rascunho = guardado !== null && (guardado.versao === base.versao || fichaMudou(guardado, base)) ? guardado : null;
  useEffect(() => {
    campos.guardarRascunho(chave, rascunho ? guardarFicha(visita, rascunho) : undefined);
  }, [campos, chave, visita, rascunho]);
  /* Desmontou (saiu do produto, ou a largura trocou a arvore): o salvar que estava no meio nao grava mais daqui. */
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  const vista = rascunho ?? base;
  const sujo = rascunho !== null && fichaMudou(rascunho, base);
  /* A ficha mudou no servidor depois que o rascunho comecou (outra tela, outra pessoa, o passo a passo). */
  const conflito = sujo && rascunho !== null && rascunho.versao !== versaoDaFicha(servidor);
  const [buscando, setBuscando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [problemas, setProblemas] = useState<readonly ProblemaDaFicha[]>([]);
  const [recusa, setRecusa] = useState<{ frase: string; repete: boolean } | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  const [passo, setPasso] = useState<"fechado" | "aberto" | "montado">("fechado");
  const recusar = (erro: unknown) => setRecusa({ frase: fraseDoErro(erro), repete: podeRepetir(erro) });
  const raiz = useRef<HTMLDivElement | null>(null);
  const focoPendente = useRef<string | null>(null);

  /* O rascunho entra no resumo ("Alteracao nao salva") e na guarda de saida. */
  const { registrar } = rascunhos;
  useEffect(() => {
    if (!sujo) return;
    return registrar(chave, { key: "cardapio.casa.custo.ficha.rascunho", params: { nome: produto.name } });
  }, [sujo, registrar, chave, produto.name]);

  /* O insumo que acabou de entrar recebe o foco na quantidade. */
  useEffect(() => {
    const alvo = focoPendente.current;
    if (!alvo) return;
    focoPendente.current = null;
    raiz.current?.querySelector<HTMLInputElement>(seletorDoCampo(alvo))?.focus();
  });

  const comeco = (): RascunhoDaFicha => rascunho ?? base;
  const mudar = (proximo: RascunhoDaFicha) => {
    setRascunho(proximo);
    setResultado(null);
    setRecusa(null);
  };
  const mudarLinha = (insumoId: string, muda: (linha: LinhaDaFicha) => LinhaDaFicha) => {
    const atual = comeco();
    mudar({ ...atual, linhas: atual.linhas.map((linha) => (linha.insumoId === insumoId ? muda(linha) : linha)) });
    if (problemas.length) setProblemas(problemas.filter((problema) => problema.insumoId !== insumoId));
  };
  const tirar = (insumoId: string) => {
    const atual = comeco();
    mudar({ ...atual, linhas: atual.linhas.filter((linha) => linha.insumoId !== insumoId) });
    setProblemas(problemas.filter((problema) => problema.insumoId !== insumoId));
  };
  const escolher = (insumo: Ingredient) => {
    const { rascunho: proximo, repetido } = porInsumo(comeco(), insumo);
    focoPendente.current = insumo.id;
    if (repetido) {
      focoPendente.current = null;
      raiz.current?.querySelector<HTMLInputElement>(seletorDoCampo(insumo.id))?.focus();
      return;
    }
    mudar(proximo);
  };
  const descartar = () => {
    setRascunho(null);
    setProblemas([]);
    setRecusa(null);
    setBuscando(false);
  };
  const salvar = async () => {
    if (salvando || !rascunho) return;
    const enviado = rascunho;
    const achados = problemasDaFicha(enviado);
    setProblemas(achados);
    if (achados.length) return;
    setSalvando(true);
    setRecusa(null);
    /* O trabalho inteiro passa pela casa (a leitura de agora, a conferencia da versao e o PUT), nao so o PUT:
       o selo diz "Salvando..." do comeco ao fim e a saida espera. Quem saiu do produto no meio da leitura
       (o "Descartar" da pergunta de saida) nao grava. */
    const resposta = await gravacao.acompanhar(async (): Promise<Resposta<ProductRecipe> | null> => {
      /* Antes de gravar, a ficha de agora: se mudou desde o rascunho, e conflito (o PUT trocaria a lista inteira). */
      const agora = await lerAgora();
      if (!agora.ok) return agora;
      if (versaoDaFicha(agora.valor) !== enviado.versao || !vivo.current) return null;
      return gravar(corpoDaFicha(enviado));
    });
    if (!vivo.current) return;
    setSalvando(false);
    if (!resposta) return;
    if (!resposta.ok) {
      recusar(resposta.erro);
      return;
    }
    const itens = resposta.valor.recipe?.items.length ?? 0;
    setResultado(
      itens > 0
        ? t("cardapio.casa.custo.ficha.salva", { count: itens, valor: formatMoney(resposta.valor.recipeCostCents) })
        : t("cardapio.casa.custo.ficha.salvaVazia"),
    );
    setRascunho(null);
    setBuscando(false);
  };

  const temLinhas = vista.linhas.length > 0;
  const semFicha = !temLinhas && !buscando;
  /* Numa marca (nem a principal, nem "Todas as marcas") a busca so oferece os insumos dela e os da operacao. */
  const marcaAtiva = data.lens.activeBrandId;
  const naMarca = marcaAtiva !== null && marcaAtiva !== MAIN_STORE_ID;
  const problemaDe = (insumoId: string) => problemas.find((problema) => problema.insumoId === insumoId) ?? null;

  return (
    <div ref={raiz} className="cda-cus-ficha" data-inv="R3.mudar E3.salvar-ficha">
      {semFicha ? null : <p className="cda-cus-so-vale">{t("cardapio.casa.custo.ficha.soVale")}</p>}
      {naMarca ? (
        <p className="cda-cus-nota" data-inv="E3.insumos-da-marca">
          {t("cardapio.casa.custo.ficha.daMarca", { marca: lojaDaLente.nome })}
        </p>
      ) : null}
      {semFicha ? (
        <div className="cda-cus-vazia" data-inv="E3.sem-ficha E4">
          <p className="cda-cus-nota">{t("cardapio.casa.custo.ficha.semFicha")}</p>
          <div className="cda-cus-acoes">
            <Button variant="secondary" iconLeft={<Plus size={16} aria-hidden="true" />} onClick={() => setBuscando(true)}>
              {t("cardapio.casa.custo.ficha.montar")}
            </Button>
            <Button variant="ghost" className="cda-cus-passo" iconLeft={<ListChecks size={16} aria-hidden="true" />} onClick={() => setPasso("aberto")}>
              {t("cardapio.casa.custo.ficha.passoAPasso")}
            </Button>
          </div>
        </div>
      ) : null}
      {temLinhas ? (
        <ul className="cda-cus-linhas">
          {vista.linhas.map((linha) => (
            <LinhaEditavel
              key={linha.insumoId}
              linha={linha}
              decimal={decimal}
              problema={problemaDe(linha.insumoId)}
              aoMudar={(proxima) => mudarLinha(linha.insumoId, () => proxima)}
              aoTirar={() => tirar(linha.insumoId)}
            />
          ))}
        </ul>
      ) : null}
      {buscando ? (
        <BuscaDeInsumo presentes={vista.linhas.map((linha) => linha.insumoId)} aoEscolher={escolher} aoFechar={() => setBuscando(false)} />
      ) : temLinhas ? (
        <div className="cda-cus-acoes">
          <Button variant="ghost" iconLeft={<Plus size={16} aria-hidden="true" />} onClick={() => setBuscando(true)}>
            {t("cardapio.casa.custo.ficha.porInsumo")}
          </Button>
        </div>
      ) : null}
      {semFicha ? null : <Instrucoes campo={`custo.instrucoes:${produto.id}`} valor={vista.instrucoes} aoMudar={(instrucoes) => mudar({ ...comeco(), instrucoes })} />}
      {temLinhas ? (
        <p className="cda-cus-total">
          {/* Sem rascunho, o custo e o do servidor (a autoridade); com rascunho, a previa na mesma conta. */}
          {t("cardapio.casa.custo.ficha.total", { valor: formatMoney(rascunho ? custoDaFicha(vista) : servidor.recipeCostCents) })}
        </p>
      ) : null}
      {!rascunho && servidor.costPartial ? <p className="cda-cus-nota">{t("cardapio.casa.custo.ficha.parcial")}</p> : null}
      {conflito ? (
        <p className="cdf-field__error cda-cus-erro" role="alert" data-inv="E3.conflito">
          <CircleAlert size={16} aria-hidden="true" />
          <span>{t("cardapio.casa.custo.ficha.conflito")}</span>
        </p>
      ) : null}
      {sujo ? (
        <div className="cda-cus-acoes">
          {conflito ? null : (
            <Button variant="secondary" state={salvando ? "loading" : "idle"} onClick={() => void salvar()}>
              {t("cardapio.casa.custo.ficha.salvar")}
            </Button>
          )}
          <Button variant="ghost" onClick={descartar}>
            {t("cardapio.casa.custo.ficha.descartar")}
          </Button>
        </div>
      ) : null}
      {recusa ? (
        <FalhaNoLugar texto={t("cardapio.casa.custo.ficha.naoSalva", { motivo: recusa.frase })} aoTentar={recusa.repete && !conflito ? () => void salvar() : null} />
      ) : null}
      {resultado ? (
        <p className="cda-cus-resultado" role="status">
          {resultado}
        </p>
      ) : null}
      {passo !== "fechado" ? (
        <Suspense fallback={null}>
          <PassoAPasso
            aberto={passo === "aberto"}
            token={token}
            produto={{ id: produto.id, name: produto.name }}
            canais={canaisDoProduto(produto, conexoes)}
            aoFechar={() => {
              setPasso("montado");
              /* O foco volta ao lugar de onde o passo a passo abriu (ou a ficha, se ela ja tem linhas). */
              window.setTimeout(() => raiz.current?.querySelector<HTMLElement>(".cda-cus-passo, .cda-cus-acoes button")?.focus(), 0);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

function LinhaEditavel({
  linha,
  decimal,
  problema,
  aoMudar,
  aoTirar,
}: {
  linha: LinhaDaFicha;
  decimal: string;
  problema: ProblemaDaFicha | null;
  aoMudar: (linha: LinhaDaFicha) => void;
  aoTirar: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const lido = lerLinha(linha);
  const custo = custoDaLinha(linha);
  const miuda = smallUnitOf(linha.insumo.unit);
  const nome = linha.insumo.isActive ? linha.insumo.name : t("cardapio.casa.custo.ficha.desligado", { nome: linha.insumo.name });
  const erro =
    problema?.tipo === "quantidade"
      ? t("cardapio.casa.custo.ficha.quantidadeInvalida")
      : problema?.tipo === "desligado"
        ? t("cardapio.casa.custo.ficha.insumoDesligado")
        : problema?.tipo === "repetido"
          ? t("cardapio.casa.custo.ficha.repetido")
          : null;
  return (
    <li className={erro ? "cda-cus-linha is-error" : "cda-cus-linha"} data-insumo={linha.insumoId}>
      <span className="cda-cus-linha__nome">{nome}</span>
      <span className="cdf-ctl cdf-ctl--mono cda-cus-linha__qtd" data-inv="E3.quantidade E3.tres-casas">
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={linha.texto}
          data-campo={campoDaLinha(linha.insumoId)}
          aria-label={t("cardapio.casa.custo.ficha.quantidade", { nome: linha.insumo.name })}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro || lido.arredondada ? `${id}-nota` : undefined}
          onChange={(evento) => aoMudar({ ...linha, texto: evento.target.value })}
        />
      </span>
      {miuda ? (
        <span className="cda-cus-linha__unidade">
          <CasaSegmentado<"grande" | "miuda">
            rotulo={t("cardapio.casa.custo.ficha.unidade", { nome: linha.insumo.name })}
            opcoes={[
              { valor: "grande", rotulo: t(ROTULO_DA_UNIDADE[linha.insumo.unit]) },
              { valor: "miuda", rotulo: t(ROTULO_DA_UNIDADE[miuda]) },
            ]}
            valor={linha.miuda ? "miuda" : "grande"}
            onEscolher={(valor) => aoMudar(trocarUnidade(linha, valor === "miuda", decimal))}
          />
        </span>
      ) : (
        <span className="cda-cus-linha__unidade cda-cus-linha__unidade--fixa">{t(ROTULO_DA_UNIDADE[unidadeDaLinha(linha)])}</span>
      )}
      <span className="cda-cus-linha__custo">{custo === null ? null : formatMoney(custo)}</span>
      <Button variant="ghost" className="cda-cus-linha__tirar" aria-label={t("cardapio.casa.custo.ficha.tirarDe", { nome: linha.insumo.name })} onClick={aoTirar}>
        {t("cardapio.casa.custo.ficha.tirar")}
      </Button>
      {erro ? (
        <p className="cdf-field__error cda-cus-linha__nota" role="alert" id={`${id}-nota`}>
          <CircleAlert size={16} aria-hidden="true" />
          <span>{erro}</span>
        </p>
      ) : lido.arredondada ? (
        <p className="cdf-field__hint cda-cus-linha__nota" id={`${id}-nota`}>
          {t("cardapio.casa.custo.ficha.tresCasas", {
            quantidade: t("cardapio.casa.custo.ficha.quantidadeLida", { valor: textoDaQuantidade(lido.base, decimal), unidade: t(ROTULO_DA_UNIDADE[linha.insumo.unit]) }),
          })}
        </p>
      ) : null}
    </li>
  );
}

/** A busca de insumo: de 50 em 50, sem os que ja estao na ficha; numa marca, so os dela e os da operacao. */
function BuscaDeInsumo({ presentes, aoEscolher, aoFechar }: { presentes: readonly string[]; aoEscolher: (insumo: Ingredient) => void; aoFechar: () => void }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const [termo, setTermo] = useState("");
  const insumos = useInsumos(termo, true);
  const marca = data.lens.activeBrandId;
  const lista = (insumos.data?.pages ?? []).flatMap((pagina) => pagina.data).filter((insumo) => insumoServe(insumo, marca) && !presentes.includes(insumo.id));
  const campo = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    campo.current?.focus();
  }, []);
  /* A pagina seguinte que nao veio e dita no lugar do "Carregar mais", com "Tentar de novo" (durante a nova busca, volta o botao em espera). */
  const maisFalhou = insumos.isFetchNextPageError && !insumos.isFetchingNextPage;
  /* "Nenhum insumo" so quando nao ha mais paginas: a primeira pode vir inteira de outra marca ou ja na ficha. */
  let vazio: string | null = null;
  if (!lista.length && insumos.data && !insumos.hasNextPage)
    vazio = termo.trim() ? t("cardapio.casa.custo.ficha.nadaAchado", { termo: termo.trim() }) : t("cardapio.casa.custo.ficha.nenhumInsumo");
  return (
    <div className="cda-cus-busca" data-inv="E3.paginas-de-50 E3.repetido">
      <span className="cdf-ctl cda-cus-busca__campo">
        <Search className="cda-cus-busca__lupa" size={16} aria-hidden="true" />
        <input
          ref={campo}
          type="search"
          value={termo}
          autoComplete="off"
          placeholder={t("cardapio.casa.custo.ficha.buscar")}
          aria-label={t("cardapio.casa.custo.ficha.buscar")}
          onChange={(evento) => setTermo(evento.target.value)}
          onKeyDown={(evento) => {
            if (evento.key === "Escape") {
              evento.preventDefault();
              aoFechar();
            }
          }}
        />
      </span>
      {insumos.isError && !insumos.data ? <FalhaNoLugar texto={t("cardapio.casa.custo.ficha.insumosFalharam")} aoTentar={() => void insumos.refetch()} /> : null}
      {lista.length ? (
        <ul className="cda-cus-insumos" aria-label={t("cardapio.casa.custo.ficha.insumos")}>
          {lista.map((insumo) => (
            <li key={insumo.id}>
              <button type="button" className="cda-cus-insumo" onClick={() => aoEscolher(insumo)}>
                <span className="cda-cus-insumo__nome">
                  {insumo.brand ? t("cardapio.casa.custo.ficha.insumoDaMarca", { nome: insumo.name, marca: insumo.brand.name }) : insumo.name}
                </span>
                <span className="cda-cus-insumo__preco">
                  {t("cardapio.casa.custo.ficha.precoPorUnidade", { valor: formatMoney(insumo.averageCostCents), unidade: t(ROTULO_DA_UNIDADE[insumo.unit]) })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : vazio ? (
        <p className="cda-cus-nota" role="status">
          {vazio}
        </p>
      ) : insumos.isPending ? (
        <LugarGuardado forma="linhas" quantos={2} />
      ) : null}
      {maisFalhou ? <FalhaNoLugar texto={t("cardapio.casa.custo.ficha.insumosFalharam")} aoTentar={() => void insumos.fetchNextPage()} /> : null}
      <div className="cda-cus-acoes">
        {insumos.hasNextPage && !maisFalhou ? (
          <Button variant="ghost" state={insumos.isFetchingNextPage ? "loading" : "idle"} onClick={() => void insumos.fetchNextPage()}>
            {t("cardapio.casa.custo.ficha.carregarMais")}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={aoFechar}>
          {t("cardapio.casa.comum.fechar")}
        </Button>
      </div>
    </div>
  );
}

function Instrucoes({ campo, valor, aoMudar }: { campo: string; valor: string; aoMudar: (valor: string) => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="cdf-field cda-cus-instrucoes">
      <div className="cdf-field__top">
        <label className="cdf-field__label" htmlFor={id}>
          {t("cardapio.casa.custo.ficha.instrucoes")}
        </label>
        <span className="cdf-field__count" aria-hidden="true">
          {valor.length}/{INSTRUCOES_MAX}
        </span>
      </div>
      <span className="cdf-ctl">
        <textarea id={id} rows={2} maxLength={INSTRUCOES_MAX} value={valor} data-campo={campo} onChange={(evento) => aoMudar(evento.target.value)} />
      </span>
    </div>
  );
}
