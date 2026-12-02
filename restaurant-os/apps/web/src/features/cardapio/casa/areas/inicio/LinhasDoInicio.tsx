import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, ChefHat, CircleAlert, ListPlus, RefreshCw, Rows3, TriangleAlert, UtensilsCrossed } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { PRODUCT_PHOTO_ACCEPT } from "../../../../../lib/product-media-upload";
import { Button } from "../../../../../ui/components/Button";
import { formatTime } from "../../../../../ui/formatters";
import type { Pendencia } from "../../../model/completude";
import { joinList } from "../../../model/texto";
import { CasaCampoDinheiro, CasaPasso, type CasaTentarDeNovo } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { chaveDoErroDoDinheiro } from "../../casa-dinheiro";
import { usePavio } from "../../movimento/pavio";
import { ChaveDeVenda } from "../../pecas/ChaveDeVenda";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { FotoMini } from "../../pecas/FotoMini";
import { IrPara } from "../../pecas/IrPara";
import { LinhaDaCasa } from "../../pecas/LinhaDaCasa";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useFotoDoProduto, useGravacao, useTextoDaFase, useTextosDaChave, useTextosDoCampo, useTextosDoDesfazer } from "../../use-gravacao";
import { LinhaDoProduto } from "../produtos/publico";
import { itemDaCelula, itemLigado, nomesDasListas, nomesDosGrupos, produtoBloqueado, type ItemDoAcabou } from "./acabou";
import { acaoDaPendencia, desenhoDaLinha, PORTA_DO_CONSERTO, regraDe, tituloDaLinha, type AcaoDaFalta, type DesenhoDaLinha } from "./falta";
import { useCatalogoDeUm, useLoteDeUm, type Consertos } from "./use-falta";

/*
 * AS LINHAS DO INICIO (conceito 4.1): "O que acabou?" e "O que falta" tem a
 * MESMA linha, a de Produtos encurtada (72: a foto de 56, o nome com a seta e
 * a 2a linha, e UMA acao a direita). O produto usa a propria linha de
 * Produtos (`LinhaDoProduto` encurtada, pelo publico.ts); o sabor, a opcao, a
 * categoria, a praca e o grupo usam a mesma peca (`LinhaDaCasa`), com a foto
 * da opcao ou a caixa de icone de 32 no lugar da foto.
 *
 * "O QUE ACABOU?": a acao e a chave de venda (a do sabor e da opcao pausa em
 * todas as listas e grupos da linha: um lote de catalogo). O retorno mora na
 * linha, como na do produto: "Salvo as 19:41 - Desfazer" na 2a linha enquanto
 * o pavio vive (a entrada mais nova que mexeu nas opcoes da linha, se for a da
 * chave). O nome abre o produto (o sabor abre Sabores na linha dele; a opcao,
 * o grupo em Complementos) sem mexer na chave. Bloqueado: "Nao vende" no
 * lugar da chave e o motivo na 2a linha (a peca de Produtos desenha; o
 * bloqueio e a conta de use-acabou, a mesma de Produtos).
 *
 * "O QUE FALTA": a 2a linha e a frase da prontidao (o aviso com o triangulo so
 * no que impede vender); no produto pausado ela comeca pela palavra do estado
 * ("Pausado - Sem descricao": o risco no nome nunca fica sem a palavra, e
 * numa lista do que falta o risco sozinho leria "feito"). A acao e o conserto
 * no lugar (`acaoDaPendencia`). A recusa vence a frase, na largura da linha,
 * com "Tentar de novo" (alvo de 44 que nao cresce a linha).
 * Comentario sem acento (catraca de i18n).
 */

/* ---------- pecas pequenas ---------- */

/** O nome que abre (o texto e desenho; o botao cobre a coluna do nome, com o alvo de 44 sem crescer a linha). */
function NomeQueAbre({ nome, aoAbrir }: { nome: string; aoAbrir: (() => void) | null }) {
  const { t } = useTranslation();
  if (!aoAbrir) return <span className="cda-ini-nome__texto">{nome}</span>;
  const texto = t("cardapio.casa.inicio.linha.nomeComSeta", { nome });
  return (
    <>
      <span className="cda-ini-nome__texto" aria-hidden="true">
        {texto}
      </span>
      <button type="button" className="cda-ini-nome__abrir" aria-label={texto} onClick={aoAbrir} />
    </>
  );
}

/** A recusa no lugar da 2a linha: o circulo, a frase e, quando ha o que repetir, "Tentar de novo". */
export function RecusaNaLinha({ texto, tentar }: { texto: string; tentar: (() => void) | null }) {
  const { t } = useTranslation();
  return (
    <span className="cdf-field__error cda-ini-recusa" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{texto}</span>
      {tentar ? (
        <button type="button" className="cdf-field__retry cda-ini-tentar" onClick={tentar}>
          <RefreshCw size={16} aria-hidden="true" />
          {t("cardapio.casa.comum.tentarDeNovo")}
        </button>
      ) : null}
    </span>
  );
}

const ICONE_DO_DESENHO: Readonly<Record<Exclude<DesenhoDaLinha, "produto" | "sabor">, typeof Rows3>> = {
  categoria: Rows3,
  praca: ChefHat,
  grupo: ListPlus,
  produtos: UtensilsCrossed,
};

/** A foto do sabor ou da opcao: so desenho (o nome ja diz quem e; nao envia daqui). */
function FotoDeEnfeite({ url, nome }: { url: string | null; nome: string }) {
  return (
    <span className="cda-ini-foto" aria-hidden="true">
      <FotoMini tamanho={56} url={url} nome={nome} rotulo={nome} />
    </span>
  );
}

/** A caixa de icone de 32 no lugar da foto (categoria, praca, grupo, a linha que junta varios produtos). */
function CaixaDeIcone({ desenho }: { desenho: Exclude<DesenhoDaLinha, "produto" | "sabor"> }) {
  const Icone = ICONE_DO_DESENHO[desenho];
  return (
    <span className="cda-ini-icone" aria-hidden="true">
      <Icone size={16} />
    </span>
  );
}

/* ---------- "O que acabou?" ---------- */

/** O retorno da chave do produto no lugar: "Salvo as 19:41 - Desfazer" enquanto vive; depois, a categoria. */
function SegundaDoProduto({ produto }: { produto: Product }) {
  const { historico } = useCasa();
  const textos = useTextosDoDesfazer(produto.name);
  const recente = historico.entries.find((entrada) => entrada.productId === produto.id) ?? null;
  const daVenda = recente && recente.kind === "availability" ? recente : null;
  const { vivo } = usePavio(daVenda?.id ?? null, daVenda?.at);
  if (daVenda && vivo && (daVenda.status === "open" || daVenda.status === "refused")) {
    return <DesfazerNoLugar entrada={daVenda} hora={formatTime(daVenda.at)} textos={textos} />;
  }
  return <>{produto.category?.name ?? ""}</>;
}

/** A 2a linha do sabor e da opcao: as listas (ou grupos) onde ele esta; nos pausados, onde esta pausado. */
function SegundaDoItem({ item, modo }: { item: Exclude<ItemDoAcabou, { tipo: "produto" }>; modo: "pausados" | "achados" }) {
  const { t, i18n } = useTranslation();
  const { data } = useCasa();
  if (item.tipo === "opcao") return <>{t("cardapio.casa.inicio.acabou.opcaoEm", { grupos: joinList(i18n.language, nomesDosGrupos(item)) })}</>;
  const listas = nomesDasListas(item, data.products, data.groupsById);
  if (modo === "pausados") {
    const pausadas = nomesDasListas({ ...item, celulas: item.celulas.filter((celula) => !celula.opcao.isActive) }, data.products, data.groupsById);
    const mostradas = pausadas.length ? pausadas : listas;
    return <>{t("cardapio.casa.inicio.acabou.saborEmListas", { count: mostradas.length, lista: mostradas[0] ?? "" })}</>;
  }
  return <>{t("cardapio.casa.inicio.acabou.saborNasListas", { count: listas.length, listas: joinList(i18n.language, listas) })}</>;
}

const ROTULO_DA_VENDA_DA_OPCAO = {
  sabor: { pausou: "cardapio.casa.inicio.acabou.historico.saborPausou", voltou: "cardapio.casa.inicio.acabou.historico.saborVoltou" },
  opcao: { pausou: "cardapio.casa.inicio.acabou.historico.opcaoPausou", voltou: "cardapio.casa.inicio.acabou.historico.opcaoVoltou" },
} as const;

/** As frases que so a chave da linha grava (o lote "Pausar os 5" tem a dele e o Desfazer dele mora no pe). */
const ROTULOS_DA_CHAVE: ReadonlySet<string> = new Set([
  ROTULO_DA_VENDA_DA_OPCAO.sabor.pausou,
  ROTULO_DA_VENDA_DA_OPCAO.sabor.voltou,
  ROTULO_DA_VENDA_DA_OPCAO.opcao.pausou,
  ROTULO_DA_VENDA_DA_OPCAO.opcao.voltou,
]);

/**
 * O retorno da chave do sabor e da opcao no lugar: "Salvo as 19:41 -
 * Desfazer" enquanto o pavio vive, quando a entrada mais nova que mexeu nas
 * opcoes desta linha e a da chave (a do "Pausar os 5" nao: o Desfazer dela e o
 * do resultado, no pe). Depois, as listas ou os grupos.
 */
function SegundaDaOpcao({ item, modo }: { item: Exclude<ItemDoAcabou, { tipo: "produto" }>; modo: "pausados" | "achados" }) {
  const { historico } = useCasa();
  const textos = useTextosDoDesfazer(item.nome);
  const ids = new Set(item.celulas.map((celula) => celula.opcao.id));
  const recente = historico.entries.find((entrada) => entrada.kind === "catalog" && Boolean(entrada.catalog?.items.some((alvo) => ids.has(alvo.id)))) ?? null;
  const daChave = recente && recente.catalog && ROTULOS_DA_CHAVE.has(recente.catalog.label.key) ? recente : null;
  const { vivo } = usePavio(daChave?.id ?? null, daChave?.at);
  if (daChave && vivo && (daChave.status === "open" || daChave.status === "refused")) {
    return <DesfazerNoLugar entrada={daChave} hora={formatTime(daChave.at)} textos={textos} />;
  }
  return <SegundaDoItem item={item} modo={modo} />;
}

/**
 * A chave do sabor e da opcao: pausa (ou volta) em todos os grupos da linha.
 * Um grupo so vai pelo `catalog.patch` (a recusa no campo "active", que esta
 * linha registra pela chave da casa); varios vao num lote de catalogo, que a
 * casa registra ("entidade:ID:lote"). A recusa fica na linha.
 */
function LinhaDaOpcaoNoInicio({ item, modo, seco }: { item: Exclude<ItemDoAcabou, { tipo: "produto" }>; modo: "pausados" | "achados"; seco: boolean }) {
  const ctx = useCasa();
  const { catalog, pode, ir } = ctx;
  const textosDaChave = useTextosDaChave(item.nome);
  const textos = useTextosDoCampo();
  const uma = item.celulas.length === 1 ? item.celulas[0] : null;
  const recusaDoCatalogo =
    item.celulas.map((celula) => catalog.errorOf("modifier", celula.opcao.id, uma ? "active" : "lote")).find((texto): texto is string => Boolean(texto)) ?? null;
  const venda = useGravacao(recusaDoCatalogo, uma ? `catalogo:modifier:${uma.opcao.id}:active` : null);
  const agora = useRef(item);
  agora.current = item;
  const ligado = itemLigado(item);
  const gravando = venda.gravacao?.estado === "gravando";
  const trocar = (ativo: boolean) => {
    if (gravando) return;
    const atual = agora.current;
    const celulas = atual.celulas.filter((celula) => celula.opcao.isActive !== ativo);
    if (!celulas.length) return;
    const rotulo = ROTULO_DA_VENDA_DA_OPCAO[atual.tipo][ativo ? "voltou" : "pausou"];
    if (celulas.length === 1 && atual.celulas.length === 1) {
      const [celula] = celulas;
      void venda.gravar(
        () =>
          ctx.catalog.patch(
            { entity: "modifier", id: celula.opcao.id, groupId: celula.grupo.id, name: celula.opcao.name },
            { isActive: celula.opcao.isActive },
            { isActive: ativo },
            "active",
            { key: rotulo, params: { name: atual.nome } },
          ),
        () => !ctx.catalog.isPending(celula.opcao.id),
      );
      return;
    }
    void venda.gravar(async () => {
      const saida = await ctx.catalog.patchMany(
        celulas.map((celula) => itemDaCelula(celula, ativo)),
        { key: rotulo, params: { name: atual.nome } },
      );
      return Boolean(saida && !saida.failed.length);
    });
  };
  const primeira = item.celulas[0];
  const abrir = primeira
    ? item.tipo === "sabor"
      ? () => ir({ area: "sabores", lista: primeira.grupo.id }, { chegada: { veioDe: "inicio", foco: `sabores.preco:${primeira.opcao.id}` } })
      : () => ir({ area: "complementos", grupo: primeira.grupo.id }, { chegada: { veioDe: "inicio", foco: `complementos.opcao:${primeira.opcao.id}` } })
    : null;
  const recusa = venda.gravacao?.estado === "erro" ? (venda.gravacao.mensagem ?? textos.naoSalvo) : recusaDoCatalogo;
  const chave = pode.editar ? (
    <span className="cda-ini-chave" data-inv="T3">
      <ChaveDeVenda nome={item.nome} ligado={ligado} modo="lista" gravacao={venda.gravacao} rotulos={textosDaChave} aoTrocar={trocar} />
    </span>
  ) : (
    <span className={`cdk-sale cdk-sale--lista${ligado ? " is-on" : " is-off"}`}>
      <span className="cdk-sale__palavra">{ligado ? textosDaChave.vendendo : textosDaChave.pausado}</span>
    </span>
  );
  return (
    <LinhaDaCasa
      foto={<FotoDeEnfeite url={item.foto} nome={item.nome} />}
      nome={<NomeQueAbre nome={item.nome} aoAbrir={abrir} />}
      segunda={recusa ? <RecusaNaLinha texto={recusa} tentar={venda.gravacao?.estado === "erro" ? () => void venda.tentar() : null} /> : <SegundaDaOpcao item={item} modo={modo} />}
      acoes={chave}
      estado={ligado ? "normal" : "pausado"}
      classe={`cda-ini-linha cda-ini-linha--${item.tipo}`}
      trocaSeca={seco}
    />
  );
}

/** Uma linha de "O que acabou?": o produto pela linha de Produtos encurtada; o sabor e a opcao, a mesma peca. */
export function LinhaDoAcabou({ item, modo, seco }: { item: ItemDoAcabou; modo: "pausados" | "achados"; seco: boolean }) {
  if (item.tipo !== "produto") return <LinhaDaOpcaoNoInicio item={item} modo={modo} seco={seco} />;
  /* Bloqueado (a conta de use-acabou): a peca de Produtos diz o motivo e o conserto na 2a linha (o bloqueio vence a pausa). */
  return <LinhaDoProduto produto={item.produto} encurtada segunda={item.bloqueado ? undefined : <SegundaDoProduto produto={item.produto} />} trocaSeca={seco} />;
}

/* ---------- "O que falta" ---------- */

type RecusaDaFalta = { texto: string; tentar: (() => void) | null } | null;

/** A frase da linha: o aviso com triangulo no que impede vender; o resto, a meta da linha. */
function FraseDaFalta({ pendencia }: { pendencia: Pendencia }) {
  const { t } = useTranslation();
  const frase = t(pendencia.texto.key, pendencia.texto.params);
  if (pendencia.nivel !== "naoVende") return <>{frase}</>;
  return (
    <span className="cda-ini-aviso">
      <TriangleAlert size={16} aria-hidden="true" />
      <span>{frase}</span>
    </span>
  );
}

/** Avisa a linha da recusa do conserto (a 2a linha a mostra no lugar da frase). */
function useAvisarRecusa(recusa: string | null, podeTentar: boolean, tentar: () => void, aoRecusa: (recusa: RecusaDaFalta) => void) {
  const avisar = useRef(aoRecusa);
  avisar.current = aoRecusa;
  const repetir = useRef(tentar);
  repetir.current = tentar;
  useEffect(() => {
    avisar.current(recusa ? { texto: recusa, tentar: podeTentar ? () => repetir.current() : null } : null);
  }, [recusa, podeTentar]);
}

type PropsDaAcao = { pendencia: Pendencia; consertos: Consertos; aoRecusa: (recusa: RecusaDaFalta) => void };

/** O preco que falta, no campo compacto da linha (o lote de um produto: nao otimista). */
function AcaoPreco({ produto, pendencia, consertos, aoRecusa }: PropsDaAcao & { produto: Product }) {
  const { t } = useTranslation();
  const textos = useTextosDoCampo();
  const lote = useLoteDeUm("price", produto);
  const [erroDoCampo, setErroDoCampo] = useState<string | null>(null);
  const [deNovo, setDeNovo] = useState<CasaTentarDeNovo | null>(null);
  const recusa = erroDoCampo ?? lote.recusa;
  const tentar = deNovo ? deNovo.tentar : lote.tentar;
  useAvisarRecusa(recusa, Boolean(deNovo) || lote.podeTentar, tentar, aoRecusa);
  return (
    <span className="cda-ini-acao" {...PORTA_DO_CONSERTO["no-price"]}>
      <CasaCampoDinheiro
        variante="compacto"
        rotuloAcessivel={t("cardapio.casa.comum.dinheiro.precoDe", { nome: produto.name })}
        centavos={produto.priceCents > 0 ? produto.priceCents : null}
        zero="recusa"
        chave={`inicio.preco:${produto.id}`}
        gravacao={lote.gravacao}
        textos={textos}
        erroDe={(codigo) => t(chaveDoErroDoDinheiro(codigo))}
        aoErro={setErroDoCampo}
        aoTentar={setDeNovo}
        onGravar={(centavos) => {
          if (centavos === null) return;
          consertos.marcar(pendencia.id);
          void lote.gravar(centavos);
        }}
      />
    </span>
  );
}

/** O preco do sabor que falta numa lista (o lote de catalogo de um item: nao otimista). */
function AcaoPrecoDoSabor({ grupoId, opcaoId, pendencia, consertos, aoRecusa }: PropsDaAcao & { grupoId: string; opcaoId: string }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const textos = useTextosDoCampo();
  const grupo = data.groupsById.get(grupoId) ?? null;
  const opcao = grupo?.modifiers.find((item) => item.id === opcaoId) ?? null;
  const lote = useCatalogoDeUm("modifier", opcaoId);
  const [erroDoCampo, setErroDoCampo] = useState<string | null>(null);
  const [deNovo, setDeNovo] = useState<CasaTentarDeNovo | null>(null);
  const recusa = erroDoCampo ?? lote.recusa;
  useAvisarRecusa(recusa, Boolean(deNovo) || lote.podeTentar, deNovo ? deNovo.tentar : lote.tentar, aoRecusa);
  if (!grupo || !opcao) return null;
  const lista = String(pendencia.texto.params?.lista ?? grupo.name);
  return (
    <span className="cda-ini-acao" {...PORTA_DO_CONSERTO["flavor-no-price"]}>
      <CasaCampoDinheiro
        variante="compacto"
        rotuloAcessivel={t("cardapio.casa.inicio.falta.precoDoSabor", { nome: opcao.name, lista })}
        centavos={opcao.priceCents > 0 ? opcao.priceCents : null}
        zero="recusa"
        chave={`inicio.precoDoSabor:${opcao.id}`}
        gravacao={lote.gravacao}
        textos={textos}
        erroDe={(codigo) => t(chaveDoErroDoDinheiro(codigo))}
        aoErro={setErroDoCampo}
        aoTentar={setDeNovo}
        onGravar={(centavos) => {
          if (centavos === null) return;
          consertos.marcar(pendencia.id);
          void lote.gravar(
            { entity: "modifier", id: opcao.id, groupId: grupo.id, name: opcao.name, before: { priceCents: opcao.priceCents }, after: { priceCents: centavos } },
            { key: "cardapio.casa.inicio.falta.historico.precoDoSabor", params: { name: opcao.name, lista } },
          );
        }}
      />
    </span>
  );
}

const TEMPO_MIN = 1;
const TEMPO_MAX = 240;
const TEMPO_PASSO = 5;

/** O tempo de preparo que falta, no passo da linha (o lote de tempo de um produto: nao otimista). */
function AcaoTempo({ produto, pendencia, consertos, aoRecusa }: PropsDaAcao & { produto: Product }) {
  const { t } = useTranslation();
  const lote = useLoteDeUm("prep", produto);
  useAvisarRecusa(lote.recusa, lote.podeTentar, lote.tentar, aoRecusa);
  return (
    <span className="cda-ini-acao" aria-busy={lote.gravacao?.estado === "gravando" || undefined} {...PORTA_DO_CONSERTO["no-prep-time"]}>
      <CasaPasso
        rotulo={t("cardapio.casa.inicio.falta.tempoDe", { nome: produto.name })}
        valor={produto.preparationTimeMinutes ?? 0}
        min={TEMPO_MIN}
        max={TEMPO_MAX}
        passo={TEMPO_PASSO}
        digitavel
        compacto
        sufixo={t("cardapio.casa.comum.passo.minutos")}
        menos={t("cardapio.casa.inicio.falta.menos")}
        mais={t("cardapio.casa.inicio.falta.mais")}
        mostrar={(valor) => (valor > 0 ? String(valor) : t("cardapio.casa.inicio.falta.tempoVazio"))}
        chave={`inicio.tempo:${produto.id}`}
        onMudar={(valor) => {
          consertos.marcar(pendencia.id);
          void lote.gravar(valor, String(valor));
        }}
      />
    </span>
  );
}

/** "Por foto": envia ali (o envio da casa, preso ao produto: a fase aparece no botao e na foto da linha). */
function AcaoFoto({ produto, pendencia, consertos }: PropsDaAcao & { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const rotulo = useMemo(() => ({ key: "cardapio.casa.inicio.falta.historico.foto", params: { name: produto.name } }), [produto.name]);
  const foto = useFotoDoProduto(produto, actions, rotulo);
  const fase = useTextoDaFase();
  const entrada = useRef<HTMLInputElement | null>(null);
  const envio = foto.envio;
  return (
    <span className="cda-ini-acao" {...PORTA_DO_CONSERTO["no-image"]}>
      <Button
        variant="ghost"
        aria-label={t("cardapio.casa.comum.foto.porEm", { nome: produto.name })}
        aria-busy={envio ? true : undefined}
        iconLeft={<Camera size={16} aria-hidden="true" />}
        onClick={() => {
          if (!envio) entrada.current?.click();
        }}
      >
        {envio ? fase(envio) : t("cardapio.casa.comum.foto.por")}
      </Button>
      <input
        ref={entrada}
        className="cda-ini-arquivo"
        type="file"
        accept={PRODUCT_PHOTO_ACCEPT}
        tabIndex={-1}
        hidden
        onChange={(evento) => {
          const arquivo = evento.target.files?.[0];
          evento.target.value = "";
          if (!arquivo || envio) return;
          consertos.marcar(pendencia.id);
          void foto.enviar(arquivo);
        }}
      />
    </span>
  );
}

const ROTULO_DO_LIGAR = {
  categoria: "cardapio.casa.inicio.falta.historico.ligouCategoria",
  praca: "cardapio.casa.inicio.falta.historico.ligouPraca",
} as const;

/** "Ligar" e "Ligar o Bar": liga ali, pelo lote de catalogo de um item (a linha so sai quando o servidor aceitou). */
function AcaoLigar({ acao, pendencia, consertos, aoRecusa }: PropsDaAcao & { acao: Extract<AcaoDaFalta, { tipo: "ligar" }> }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const entidade = acao.entidade === "categoria" ? "category" : "station";
  const lote = useCatalogoDeUm(entidade, acao.id);
  useAvisarRecusa(lote.recusa, lote.podeTentar, lote.tentar, aoRecusa);
  const alvo = acao.entidade === "categoria" ? data.allCategories.find((categoria) => categoria.id === acao.id) : data.stations.find((praca) => praca.id === acao.id);
  const regra = regraDe(pendencia);
  const gravando = lote.gravacao?.estado === "gravando";
  if (!alvo) return null;
  return (
    <span className="cda-ini-acao" {...(regra ? PORTA_DO_CONSERTO[regra] : {})}>
      <Button
        variant="ghost"
        aria-busy={gravando || undefined}
        onClick={() => {
          if (gravando) return;
          consertos.marcar(pendencia.id);
          void lote.gravar(
            { entity: entidade, id: alvo.id, name: alvo.name, before: { isActive: false }, after: { isActive: true } },
            { key: ROTULO_DO_LIGAR[acao.entidade], params: { name: alvo.name } },
          );
        }}
      >
        {t(acao.rotulo.key, acao.rotulo.params)}
      </Button>
    </span>
  );
}

/** "Por numa categoria": o painel preso com as categorias da loja da lente (o lote de categoria: nao otimista). */
function AcaoCategoria({ produto, acao, pendencia, consertos, aoRecusa }: PropsDaAcao & { produto: Product; acao: Extract<AcaoDaFalta, { tipo: "categoria" }> }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const lote = useLoteDeUm("category", produto);
  useAvisarRecusa(lote.recusa, lote.podeTentar, lote.tentar, aoRecusa);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const gravando = lote.gravacao?.estado === "gravando";
  return (
    <span className="cda-ini-acao" data-campo={`inicio.categoria:${produto.id}`} {...PORTA_DO_CONSERTO["no-category"]}>
      <Button
        variant="ghost"
        aria-haspopup="menu"
        aria-expanded={ancora !== null}
        aria-busy={gravando || undefined}
        onClick={(evento) => {
          if (!gravando) setAncora(ancora ? null : evento.currentTarget);
        }}
      >
        {t(acao.rotulo.key, acao.rotulo.params)}
      </Button>
      <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={() => setAncora(null)} rotulo={t("cardapio.casa.inicio.falta.escolherCategoria", { nome: produto.name })}>
        {data.categories.map((categoria) => (
          <ItemDoPainel
            key={categoria.id}
            escolhido={produto.categoryId === categoria.id}
            aoEscolher={() => {
              setAncora(null);
              consertos.marcar(pendencia.id);
              void lote.gravar(categoria.id, categoria.name);
            }}
          >
            {categoria.name}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </span>
  );
}

/** O conserto que leva a outro lugar do Cardapio (o "ir" da casa, com a seta). */
function AcaoIr({ pendencia, rotulo, aoIr }: { pendencia: Pendencia; rotulo: string; aoIr: () => void }) {
  const regra = regraDe(pendencia);
  return (
    <span className="cda-ini-acao" {...(regra ? PORTA_DO_CONSERTO[regra] : {})}>
      <IrPara rotulo={rotulo} aoIr={aoIr} />
    </span>
  );
}

/** A acao de uma linha de "O que falta" (null sem permissao de editar, salvo o que so leva a outro lugar). */
function AcaoDaLinha({ acao, produto, ...props }: PropsDaAcao & { acao: AcaoDaFalta; produto: Product | null }) {
  const { t } = useTranslation();
  const { pode, ir, abrirProduto } = useCasa();
  if (acao.tipo === "ir") {
    const destino = acao.destino;
    return <AcaoIr pendencia={props.pendencia} rotulo={t(acao.rotulo.key, acao.rotulo.params)} aoIr={() => ir(destino, { chegada: { veioDe: "inicio" } })} />;
  }
  if (!pode.editar) return null;
  switch (acao.tipo) {
    case "preco":
      return produto ? <AcaoPreco produto={produto} {...props} /> : null;
    case "precoDoSabor":
      return <AcaoPrecoDoSabor grupoId={acao.grupo} opcaoId={acao.opcao} {...props} />;
    case "tempo":
      return produto ? <AcaoTempo produto={produto} {...props} /> : null;
    case "foto":
      return produto ? <AcaoFoto produto={produto} {...props} /> : null;
    case "ligar":
      return <AcaoLigar acao={acao} {...props} />;
    case "categoria":
      return produto ? <AcaoCategoria produto={produto} acao={acao} {...props} /> : null;
    case "abrir": {
      const id = acao.produto;
      const campo = acao.campo === "descricao" ? `produto.descricao:${id}` : `produto.nome:${id}`;
      return <AcaoIr pendencia={props.pendencia} rotulo={t(acao.rotulo.key, acao.rotulo.params)} aoIr={() => abrirProduto(id, { bloco: "nome", foco: campo })} />;
    }
    default:
      return null;
  }
}

/** Uma linha de "O que falta". O produto usa a linha de Produtos encurtada; o resto, a mesma peca. */
export function LinhaDaFalta({ pendencia, consertos }: { pendencia: Pendencia; consertos: Consertos }) {
  const { t } = useTranslation();
  const { data, prontidao } = useCasa();
  const [recusa, setRecusa] = useState<RecusaDaFalta>(null);
  const acao = acaoDaPendencia(pendencia);
  const desenho = desenhoDaLinha(pendencia);
  const produto = desenho === "produto" ? (data.allProducts.find((item) => item.id === pendencia.alvo.id) ?? null) : null;
  const textosDaChave = useTextosDaChave(produto?.name ?? "");
  const acaoNaLinha = acao ? <AcaoDaLinha acao={acao} produto={produto} pendencia={pendencia} consertos={consertos} aoRecusa={setRecusa} /> : null;
  /* O produto pausado (no cardapio, chave desligada, sem bloqueio: o mesmo que a linha risca) diz a palavra antes da frase. */
  const pausado =
    produto !== null && produto.isActive && !produto.isAvailable && !produtoBloqueado(produto.id, { porProduto: prontidao.porProduto, views: data.views });
  const frase = pausado ? (
    <>
      {textosDaChave.pausado} {t("cardapio.casa.comum.separador")} <FraseDaFalta pendencia={pendencia} />
    </>
  ) : (
    <FraseDaFalta pendencia={pendencia} />
  );
  const segunda: ReactNode = recusa ? <RecusaNaLinha texto={recusa.texto} tentar={recusa.tentar} /> : frase;
  if (produto) return <LinhaDoProduto produto={produto} encurtada segunda={segunda} acao={acaoNaLinha} />;

  const titulo = tituloDaLinha(pendencia);
  const nome = "nome" in titulo ? titulo.nome : t(titulo.texto.key, titulo.texto.params);
  const soTitulo = "soTitulo" in titulo && titulo.soTitulo;
  const grupo = pendencia.alvo.tipo === "sabor" && pendencia.alvo.grupo ? data.groupsById.get(pendencia.alvo.grupo) : undefined;
  const opcao = grupo?.modifiers.find((item) => item.id === pendencia.alvo.id);
  const foto =
    desenho === "sabor" || desenho === "produto" ? <FotoDeEnfeite url={opcao?.imageUrl ?? null} nome={nome} /> : <CaixaDeIcone desenho={desenho} />;
  return (
    <LinhaDaCasa
      foto={foto}
      nome={
        soTitulo && pendencia.nivel === "naoVende" ? (
          <span className="cda-ini-aviso cda-ini-aviso--titulo">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{nome}</span>
          </span>
        ) : (
          <span className="cda-ini-nome__texto">{nome}</span>
        )
      }
      segunda={soTitulo && !recusa ? undefined : segunda}
      acoes={acaoNaLinha ?? undefined}
      estado={pendencia.nivel === "naoVende" ? "naoVende" : "normal"}
      classe={`cda-ini-linha cda-ini-linha--${desenho}`}
    />
  );
}

/**
 * A linha que esta saindo (cena 7): o desenho dela, parado e sem controle, a
 * apagar em 140 enquanto as de baixo esperam para subir. Sem `data-flip-id`
 * (a peca so o poe com produto): a linha que fica nunca e medida pelo lugar
 * da que sai.
 */
export function LinhaQueSai({ pendencia }: { pendencia: Pendencia }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const desenho = desenhoDaLinha(pendencia);
  const produto = desenho === "produto" ? data.allProducts.find((item) => item.id === pendencia.alvo.id) : undefined;
  const titulo = tituloDaLinha(pendencia);
  const nome = produto ? produto.name : "nome" in titulo ? titulo.nome : t(titulo.texto.key, titulo.texto.params);
  const grupo = pendencia.alvo.tipo === "sabor" && pendencia.alvo.grupo ? data.groupsById.get(pendencia.alvo.grupo) : undefined;
  const url = produto?.imageUrl ?? grupo?.modifiers.find((item) => item.id === pendencia.alvo.id)?.imageUrl ?? null;
  const foto = desenho === "produto" || desenho === "sabor" ? <FotoDeEnfeite url={url} nome={nome} /> : <CaixaDeIcone desenho={desenho} />;
  return (
    <LinhaDaCasa
      foto={foto}
      nome={<span className="cda-ini-nome__texto">{nome}</span>}
      segunda={<FraseDaFalta pendencia={pendencia} />}
      estado="normal"
      classe="cda-ini-linha cda-ini-linha--saindo"
      trocaSeca
    />
  );
}
