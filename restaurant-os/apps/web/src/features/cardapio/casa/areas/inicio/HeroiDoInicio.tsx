import { useCallback, useMemo, useRef, useState } from "react";
import { Camera, Plus, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RING_RADIUS, ringDash } from "../../../../../components/settings/storefront/home/home-model";
import type { Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { PRODUCT_PHOTO_ACCEPT } from "../../../../../lib/product-media-upload";
import { Button } from "../../../../../ui/components/Button";
import { RollingNumber } from "../../../../../ui/components/RollingNumber";
import type { Prontidao } from "../../../model/completude";
import { joinList } from "../../../model/texto";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { anelQuandoOCampoChegar } from "../../movimento/veredito";
import { FotoMini } from "../../pecas/FotoMini";
import { IrPara } from "../../pecas/IrPara";
import { useFotoDoProduto, useTextoDaFase, useTextosDaFoto, useTextosDoCampo } from "../../use-gravacao";
import { focoDaConexao } from "../canais/publico";
import { FOCO_DA_CRIACAO } from "../produtos/publico";
import { heroiDoInicio, type LiderDoHeroi } from "./heroi";
import { RecusaNaLinha } from "./LinhasDoInicio";
import { useCatalogoDeUm, type Consertos } from "./use-falta";

/*
 * O HEROI DO INICIO (conceito 4.1, no molde do `gbr-overview` da Visao geral):
 * o olho "NO CARDAPIO AGORA", a manchete (papel T da regua), o apoio que diz
 * nomes, ate 3 miniaturas de 56 dos produtos que a frase cita (entre o texto e
 * o anel), o lider "Proximo: ..." e, a direita, o anel de progresso.
 * O anel mede progresso; quem diz "nao vende" e a frase e o contador do trilho.
 *
 * O ANEL: o arco e desenhado aqui, com a geometria do `Ring` da Loja publica
 * (`RING_RADIUS` e `ringDash`, puros) e as classes dele (`sfx-ring--brand`: o
 * arco na cor da conta, o trilho neutro), sem montar o componente: o texto do
 * `Ring` e do ramo da Loja publica, que nao carrega em /app/menu (plano 2.7),
 * e o DOM do Inicio nunca leva uma chave crua. O numero e "de 61" sao do
 * Inicio; o nome acessivel e a frase inteira.
 * O ANEL SO ANIMA POR UM CONSERTO FEITO AQUI (cena 7): o "58" rola e o arco
 * fecha um ponto quando a pendencia que saiu da conta foi consertada nesta
 * tela (`consertos`). A releitura de 30 s que traz mudanca de outro lugar e a
 * troca de loja trocam secas: o arco sem transicao e o numero remontado ja no
 * valor novo. Reduzido e modo leve: troca seca sempre (a folha).
 *
 * O LIDER E O DOURADO DA VISTA; com uma tarefa local aberta (a busca do "O que
 * acabou?" com texto) ele recua para tonal (conceito 4.0). Cada lider faz o
 * que diz: "Proximo: por preco" leva ao campo da linha em "O que falta" (com o
 * anel da falta) ou, sem "O que falta" na tela (a camada 1 do celular), ao
 * campo no produto aberto; "por foto" abre o arquivo e envia ali (a recusa do
 * envio ou da gravacao fica embaixo do botao, com "Tentar de novo" quando
 * mandar de novo pode dar certo); "ligar" liga ali (a recusa tambem fica
 * embaixo); "ver" vai ao destino.
 * O ROTULO DO LIDER NUNCA QUEBRA: no compacto (e no palco com um nome longo
 * demais) vai o rotulo curto, sem o nome; o nome acessivel e o rotulo inteiro.
 *
 * VAZIO (sem nenhum produto): "Seu cardapio ainda esta vazio." com "Criar o
 * primeiro produto" (o dourado; a chegada que abre a linha de criacao e a de
 * Produtos, `FOCO_DA_CRIACAO`), "Trazer cardapio" e, com conexao do iFood,
 * "Trazer do iFood". Tudo fora do cardapio: a frase e o caminho para os fora.
 * Comentario sem acento (catraca de i18n).
 */

export type HeroiDoInicioProps = {
  /** O palco (miniaturas e anel de 104 com a largura) ou o compacto (celular e camada 1: anel de 72, sem miniaturas). */
  variante: "palco" | "compacto";
  /** Uma tarefa local aberta (a busca do "O que acabou?" com texto): o lider recua para tonal. */
  tarefaLocal: boolean;
  /** "O que falta" esta na mesma tela (o lider de preco e de categoria leva ao campo da linha). */
  comFalta: boolean;
  /**
   * As linhas pausadas agora: o "PAUSADOS AGORA" do "O que acabou?" (produto,
   * sabor e opcao), a mesma conta da bandeja ao lado (o heroi completo diz).
   */
  pausados: number;
  consertos: Consertos;
};

type VarianteDoLider = "primary" | "secondary";

/** Ate quantos nomes o apoio diz antes do "e mais N": 2 no palco; 1 no compacto (a frase cabe em 2 linhas a 360). */
const NOMES_NO_PALCO = 2;
const NOMES_NO_COMPACTO = 1;

type AnimaDoAnel = { pendencias: Prontidao["pendencias"]; pronto: number; anima: boolean; geracao: number };

/**
 * O anel anima so quando a conta muda por um conserto feito aqui: decidido na
 * mesma render em que o numero muda (o estado da render anterior, o padrao do
 * React para "o que veio antes"), para a transicao do arco valer ou nao ja no
 * quadro da mudanca. `geracao` muda quando a troca e seca: o numero remonta no
 * valor novo, sem rolar.
 */
function useAnimaDoAnel(prontidao: Pick<Prontidao, "pronto" | "pendencias">, consertos: Consertos): AnimaDoAnel {
  const [visto, setVisto] = useState<AnimaDoAnel>(() => ({ pendencias: prontidao.pendencias, pronto: prontidao.pronto, anima: false, geracao: 0 }));
  if (visto.pendencias !== prontidao.pendencias) {
    const mudouPronto = visto.pronto !== prontidao.pronto;
    const agora = new Set(prontidao.pendencias.map((pendencia) => pendencia.id));
    const porConserto = mudouPronto && visto.pendencias.some((pendencia) => !agora.has(pendencia.id) && consertos.tem(pendencia.id));
    const proximo: AnimaDoAnel = {
      pendencias: prontidao.pendencias,
      pronto: prontidao.pronto,
      anima: mudouPronto ? porConserto : visto.anima,
      geracao: mudouPronto && !porConserto ? visto.geracao + 1 : visto.geracao,
    };
    setVisto(proximo);
    return proximo;
  }
  return visto;
}

/**
 * O anel: o arco (a geometria do `Ring`), o numero que rola e "de 61"; o nome
 * acessivel e a frase inteira. O tamanho (104 no palco, 72 no compacto e na
 * pagina de 1366) e da folha do Inicio, pela classe da casa.
 */
function AnelDoInicio({ pronto, total, anima, geracao }: { pronto: number; total: number; anima: boolean; geracao: number }) {
  const { t } = useTranslation();
  return (
    <span className="cda-ini-anel" role="img" aria-label={t("cardapio.casa.inicio.heroi.anel", { pronto, count: total })} data-anima={anima ? "" : undefined}>
      <span className="cda-ini-anel__desenho" aria-hidden="true">
        <span className="sfx-ring sfx-ring--brand">
          <svg viewBox="0 0 36 36" focusable="false">
            <circle className="sfx-ring__bg" cx="18" cy="18" r={RING_RADIUS} />
            <circle className="sfx-ring__fg" cx="18" cy="18" r={RING_RADIUS} style={{ strokeDasharray: ringDash(pronto, total) }} />
          </svg>
        </span>
      </span>
      <span className="cda-ini-anel__texto" aria-hidden="true">
        <b>
          <RollingNumber key={geracao} value={String(pronto)} />
        </b>
        <small>{t("cardapio.casa.inicio.heroi.deTotal", { total })}</small>
      </span>
    </span>
  );
}

const ROTULO_DA_FOTO = "cardapio.casa.inicio.falta.historico.foto";

/** O texto do lider (curto ou com o nome) e o nome acessivel (o rotulo inteiro, quando o curto esta a vista). */
type RotuloDoLider = { texto: string; nomeAcessivel: string | undefined };

/**
 * "Proximo: por foto em Calzone": abre o arquivo e envia ali (o envio da casa,
 * preso ao produto). A foto que nao sobe (rede, tamanho, tipo, megapixels) ou
 * que sobe e nao e gravada diz a recusa embaixo do botao, como o "ligar".
 */
function LiderDaFoto({ produto, rotulo, pendencia, variante, consertos }: { produto: Product; rotulo: RotuloDoLider; pendencia: string; variante: VarianteDoLider; consertos: Consertos }) {
  const { actions } = useCasa();
  const rotuloDaRemocao = useMemo(() => ({ key: ROTULO_DA_FOTO, params: { name: produto.name } }), [produto.name]);
  const foto = useFotoDoProduto(produto, actions, rotuloDaRemocao);
  const fase = useTextoDaFase();
  const textosDaFoto = useTextosDaFoto(nomeCurto(produto.name), false);
  const { naoSalvo } = useTextosDoCampo();
  const entrada = useRef<HTMLInputElement | null>(null);
  const envio = foto.envio;
  let recusa: { texto: string; tentar: (() => void) | null } | null = null;
  if (foto.erroDoEnvio) {
    const tentavel = foto.erroDoEnvio === "rede" || foto.erroDoEnvio === "muitos";
    recusa = { texto: textosDaFoto.erro(foto.erroDoEnvio), tentar: tentavel ? foto.tentar : null };
  } else if (foto.gravacao?.estado === "erro") {
    recusa = { texto: foto.gravacao.mensagem ?? naoSalvo, tentar: foto.tentar };
  }
  return (
    <>
      <Button
        variant={variante}
        className="cda-ini-heroi__lider"
        data-inv="12.faixa A1 T1.sem-foto"
        aria-label={envio ? undefined : rotulo.nomeAcessivel}
        aria-busy={envio ? true : undefined}
        iconLeft={<Camera size={16} aria-hidden="true" />}
        onClick={() => {
          if (!envio) entrada.current?.click();
        }}
      >
        {envio ? fase(envio) : rotulo.texto}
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
          consertos.marcar(pendencia);
          void foto.enviar(arquivo);
        }}
      />
      {recusa && !envio ? <RecusaNaLinha texto={recusa.texto} tentar={recusa.tentar} /> : null}
    </>
  );
}

const ROTULO_DO_LIGAR = {
  categoria: "cardapio.casa.inicio.falta.historico.ligouCategoria",
  praca: "cardapio.casa.inicio.falta.historico.ligouPraca",
} as const;

const PORTA_DO_LIGAR = {
  categoria: { "data-inv": "12.faixa A1 T1.categoria-desligada" },
  praca: { "data-inv": "12.faixa A1 T1.praca-desligada" },
} as const;

/** "Proximo: ligar a praca Bar": liga ali (nao otimista); a recusa fica embaixo do botao. */
function LiderDeLigar({ lider, rotulo, variante, consertos }: { lider: Extract<LiderDoHeroi, { tipo: "ligar" }>; rotulo: RotuloDoLider; variante: VarianteDoLider; consertos: Consertos }) {
  const entidade = lider.entidade === "categoria" ? "category" : "station";
  const lote = useCatalogoDeUm(entidade, lider.id);
  const gravando = lote.gravacao?.estado === "gravando";
  return (
    <>
      <Button
        variant={variante}
        className="cda-ini-heroi__lider"
        state={gravando ? "loading" : "idle"}
        aria-label={rotulo.nomeAcessivel}
        {...PORTA_DO_LIGAR[lider.entidade]}
        onClick={() => {
          consertos.marcar(lider.pendencia);
          void lote.gravar(
            { entity: entidade, id: lider.id, name: lider.nome, before: { isActive: false }, after: { isActive: true } },
            { key: ROTULO_DO_LIGAR[lider.entidade], params: { name: lider.nome } },
          );
        }}
      >
        {rotulo.texto}
      </Button>
      {lote.recusa ? <RecusaNaLinha texto={lote.recusa} tentar={lote.podeTentar ? lote.tentar : null} /> : null}
    </>
  );
}

/** O lider do heroi: o conserto do primeiro motivo, fazendo o que diz. */
function LiderDoHeroiNaTela({
  lider,
  tarefaLocal,
  comFalta,
  compacto,
  consertos,
}: {
  lider: LiderDoHeroi;
  tarefaLocal: boolean;
  comFalta: boolean;
  compacto: boolean;
  consertos: Consertos;
}) {
  const { t } = useTranslation();
  const { ir, abrirProduto, campos, data } = useCasa();
  const variante: VarianteDoLider = tarefaLocal ? "secondary" : "primary";
  /* O rotulo com o nome nao cabe numa linha so no compacto (nem com um nome longo no palco): o curto, e o inteiro para o leitor de tela. */
  const inteiro = t(lider.texto.key, lider.texto.params);
  const usarCurto = compacto || !lider.cabeNoPalco;
  const rotulo: RotuloDoLider = usarCurto ? { texto: t(lider.curto.key), nomeAcessivel: inteiro } : { texto: inteiro, nomeAcessivel: undefined };
  if (lider.tipo === "foto") {
    const produto = data.allProducts.find((item) => item.id === lider.produto) ?? null;
    return produto ? <LiderDaFoto produto={produto} rotulo={rotulo} pendencia={lider.pendencia} variante={variante} consertos={consertos} /> : null;
  }
  if (lider.tipo === "ligar") return <LiderDeLigar lider={lider} rotulo={rotulo} variante={variante} consertos={consertos} />;
  /* Levar ao campo da linha em "O que falta": o foco e o anel ambar da falta quando ele chegar. */
  const focarNaLinha = (campo: string) => {
    anelQuandoOCampoChegar(campo);
    campos.focar(campo);
  };
  const aoIr = () => {
    if (lider.tipo === "preco") {
      if (comFalta) focarNaLinha(`inicio.preco:${lider.produto}`);
      else abrirProduto(lider.produto, { bloco: "nome", foco: `produto.preco:${lider.produto}` });
    } else if (lider.tipo === "categoria") {
      if (comFalta) focarNaLinha(`inicio.categoria:${lider.produto}`);
      else abrirProduto(lider.produto, { bloco: "nome", foco: `produto.categoria:${lider.produto}` });
    } else if (lider.tipo === "descricao") {
      abrirProduto(lider.produto, { bloco: "nome", foco: `produto.descricao:${lider.produto}` });
    } else {
      ir(lider.destino, { chegada: { veioDe: "inicio" } });
    }
  };
  return (
    <Button variant={variante} className="cda-ini-heroi__lider" data-inv="12.faixa A1" aria-label={rotulo.nomeAcessivel} onClick={aoIr}>
      {rotulo.texto}
    </Button>
  );
}

/** Vazio ou tudo fora do cardapio: a frase e as entradas (sem anel: nao ha o que medir). */
function HeroiSemCardapio({ vazio, compacto }: { vazio: boolean; compacto: boolean }) {
  const { t } = useTranslation();
  const { pode, ir, conexoes, data } = useCasa();
  const lente = data.lens.activeBrandId;
  /* O iFood da loja da lente (em "Todas as marcas", qualquer um): um so abre a parte "Trazer" da pagina dele; mais de um, Canais. */
  const ifoods = conexoes.filter(
    (conexao) => conexao.provedor === "ifood" && conexao.papel !== "desconectada" && (lente === null || storeOfSaved(conexao.loja) === (lente ?? MAIN_STORE_ID)),
  );
  const trazerDoIfood = () => {
    const [unica] = ifoods;
    if (ifoods.length === 1 && unica) {
      ir({ area: "canais", pagina: "conexao", conexao: unica.publicId, produto: null }, { modo: "push", chegada: { veioDe: "inicio", foco: focoDaConexao("trazer", unica.publicId) } });
    } else {
      ir({ area: "canais" }, { chegada: { veioDe: "inicio" } });
    }
  };
  return (
    <section className={`cda-ini-heroi cda-ini-heroi--${compacto ? "compacto" : "palco"} cda-ini-heroi--vazio`} aria-labelledby="cda-ini-manchete" data-inv="12.faixa A1">
      <div className="cda-ini-heroi__texto">
        <p className="cda-ini-olho">{t(vazio ? "cardapio.casa.inicio.heroi.olhoVazio" : "cardapio.casa.inicio.heroi.olho")}</p>
        <p className="cda-ini-manchete" id="cda-ini-manchete">
          {t(vazio ? "cardapio.casa.inicio.heroi.mancheteVazio" : "cardapio.casa.inicio.heroi.mancheteFora")}
        </p>
      </div>
      <p className="cda-ini-apoio">{t(vazio ? "cardapio.casa.inicio.heroi.apoioVazio" : "cardapio.casa.inicio.heroi.apoioFora")}</p>
      {vazio && pode.editar ? (
        <div className="cda-ini-heroi__acoes">
          <Button
            variant="primary"
            className="cda-ini-heroi__lider"
            iconLeft={<Plus size={16} aria-hidden="true" />}
            onClick={() => ir({ area: "produtos" }, { chegada: { veioDe: "inicio", foco: FOCO_DA_CRIACAO } })}
          >
            {t("cardapio.casa.inicio.heroi.criarPrimeiro")}
          </Button>
          <Button variant="ghost" iconLeft={<Upload size={16} aria-hidden="true" />} onClick={() => ir({ pagina: "trazer" }, { modo: "push" })}>
            {t("cardapio.casa.inicio.heroi.trazerCardapio")}
          </Button>
          {ifoods.length ? <IrPara rotulo={t("cardapio.casa.inicio.heroi.trazerDoIfood")} aoIr={trazerDoIfood} /> : null}
        </div>
      ) : null}
      {!vazio ? (
        /* T1.inativo: o produto fora do cardapio nao vende; e aqui que o Inicio diz isso e leva aos fora. */
        <div className="cda-ini-heroi__acoes" data-inv="T1.inativo">
          <IrPara rotulo={t("cardapio.casa.inicio.heroi.verForaDoCardapio")} aoIr={() => ir({ area: "produtos", filtro: "fora" }, { chegada: { veioDe: "inicio" } })} />
        </div>
      ) : null}
    </section>
  );
}

export function HeroiDoInicio({ variante, tarefaLocal, comFalta, pausados, consertos }: HeroiDoInicioProps) {
  const { t, i18n } = useTranslation();
  const { prontidao, data, pode } = useCasa();
  const idioma = i18n.language;
  const compacto = variante === "compacto";
  const juntar = useCallback(
    (nomes: readonly string[], mais: number) => {
      if (mais <= 0) return joinList(idioma, nomes);
      return nomes.length >= 2
        ? t("cardapio.casa.inicio.heroi.nomesEMais", { a: nomes[0] ?? "", b: nomes[1] ?? "", count: mais })
        : t("cardapio.casa.inicio.heroi.nomeEMais", { a: nomes[0] ?? "", count: mais });
    },
    [t, idioma],
  );
  /* A lente tem cardapio se tem produto no recorte OU na conta da prontidao (numa marca, os sem categoria contam e nao estao no recorte). */
  const temProdutos = data.products.length > 0 || prontidao.total > 0;
  const heroi = useMemo(
    () =>
      heroiDoInicio({
        prontidao,
        produtos: data.allProducts,
        temProdutos,
        pausados,
        juntar,
        nomesNaFrase: compacto ? NOMES_NO_COMPACTO : NOMES_NO_PALCO,
      }),
    [prontidao, data.allProducts, temProdutos, pausados, juntar, compacto],
  );
  const anima = useAnimaDoAnel(prontidao, consertos);

  if (heroi.tipo === "vazio" || heroi.tipo === "fora") return <HeroiSemCardapio vazio={heroi.tipo === "vazio"} compacto={compacto} />;

  const pronto = heroi.tipo === "pronto" ? heroi.total : heroi.pronto;
  const apoio = heroi.tipo === "pronto" ? [heroi.apoio] : heroi.apoio;
  const miniaturas = !compacto && heroi.tipo === "falta" ? heroi.miniaturas.flatMap((id) => data.allProducts.filter((produto) => produto.id === id)) : [];
  /* Sem permissao de editar, so o lider que leva a outro lugar (ver nao e mudar). */
  const lider = heroi.tipo === "falta" && heroi.lider && (pode.editar || heroi.lider.tipo === "ir") ? heroi.lider : null;
  return (
    <section className={`cda-ini-heroi cda-ini-heroi--${variante}`} aria-labelledby="cda-ini-manchete" data-inv="12.faixa A1">
      <div className="cda-ini-heroi__texto">
        <p className="cda-ini-olho">{t("cardapio.casa.inicio.heroi.olho")}</p>
        <p className="cda-ini-manchete" id="cda-ini-manchete">
          {t(heroi.manchete.key, heroi.manchete.params)}
        </p>
      </div>
      <p className="cda-ini-apoio">{apoio.map((frase) => t(frase.key, frase.params)).join(" ")}</p>
      {lider ? (
        <div className="cda-ini-heroi__acoes">
          <LiderDoHeroiNaTela lider={lider} tarefaLocal={tarefaLocal} comFalta={comFalta} compacto={compacto} consertos={consertos} />
        </div>
      ) : null}
      {miniaturas.length ? (
        <span className="cda-ini-miniaturas" aria-hidden="true">
          {miniaturas.map((produto) => (
            <FotoMini key={produto.id} tamanho={56} url={produto.imageUrl} nome={produto.name} rotulo={produto.name} />
          ))}
        </span>
      ) : null}
      <AnelDoInicio pronto={pronto} total={heroi.total} anima={anima.anima} geracao={anima.geracao} />
    </section>
  );
}
