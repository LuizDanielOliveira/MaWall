import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import { formatMoney } from "../../model/dinheiro";
import { useCasa } from "../casa-contexto";
import { baseDoLugar } from "../casa-rota";
import { EspelhoLoja, type EspelhoAlvo, type EspelhoTela, type PropsDaMoldura } from "../espelho/EspelhoLoja";
import { montarVitrine } from "../espelho/espelho-vitrine";
import { useNomesSemCategoria, useTextosDoEspelho } from "../espelho/use-textos-do-espelho";
import { Colchetes } from "./Colchetes";
import { MolduraRecorte } from "./MolduraRecorte";
import { seletorDosColchetes, telaDoCelular, type PropsDoObjetoLoja } from "./objeto-da-coluna";
import { dadoComPrevia } from "./previa-de-preco";
import { VerMaior } from "./VerMaior";

/*
 * A LOJA NO CELULAR, o objeto "Como o cliente ve" da coluna (conceito 3.4 e
 * 4.9; plano 1.5). Pedaco sob demanda proprio (`ObjetoLoja-`, risco R1): o
 * espelho, a folha da loja, a moldura do recorte, os colchetes e a camada
 * "Ver maior" so baixam quando a coluna mostra a Loja.
 *   - A vitrine e a da loja mostrada: a da lente (a mesma da casa) ou, em
 *     "Todas as marcas", a que o "Trocar" escolheu; com o selo "Novo" pela
 *     janela da loja e os precos da previa trocados no dado (o "a partir de"
 *     e o trilho saem pelas regras do servidor).
 *   - A tela: o produto aberto no palco (na etapa do grupo aberto), ou o que
 *     a area marcou com grupo ou opcao; o "voltar" do celular volta so o
 *     celular, ate o lugar mudar.
 *   - O celular segue o palco: o produto escolhido e a categoria que grudou.
 *   - Os colchetes marcam o que esta aberto, desenhados fora do celular.
 *   - A moldura: o PhoneFrame inteiro, ou o recorte com a silhueta.
 * Comentario sem acento (catraca de i18n).
 */

export default function ObjetoLoja({
  medida,
  loja,
  nomeDaLoja,
  cor,
  logo,
  capa,
  slogan,
  escuro,
  jeito,
  diasDeNovo,
  tempo,
  verMaior,
  aoFecharMaior,
  titulo,
  dica,
  aoTocar,
}: PropsDoObjetoLoja) {
  const { data, vitrine: daLente, lugar, coluna } = useCasa();
  const textos = useTextosDoEspelho(tempo);
  const nomes = useNomesSemCategoria();
  const caixa = useRef<HTMLDivElement | null>(null);
  /* A camada "Ver maior" mede a casca a partir desta caixa (no estado, e nao
     lida do ref durante o desenho). */
  const [ancora, setAncora] = useState<HTMLDivElement | null>(null);
  const prender = useCallback((elemento: HTMLDivElement | null) => {
    caixa.current = elemento;
    setAncora(elemento);
  }, []);
  const [voltou, setVoltou] = useState<string | null>(null);
  const { allProducts, allCategories, groupsById, stations, lens } = data;
  const previa = coluna.previa;

  /* A vitrine da casa serve quando o celular mostra a loja da lente, sem
     previa e com a janela padrao do selo "Novo"; senao, monta a do celular. */
  const lente = lens.activeBrandId && lens.activeBrandId !== MAIN_STORE_ID ? lens.activeBrandId : null;
  const marca = loja === MAIN_STORE_ID ? null : loja;
  const vitrine = useMemo(() => {
    const dado = dadoComPrevia(allProducts, groupsById, previa);
    if (marca === lente && diasDeNovo === 14 && !dado.mudou) return daLente;
    return montarVitrine({
      produtos: dado.produtos,
      categorias: allCategories,
      gruposPorId: dado.gruposPorId,
      pracas: stations,
      marca,
      nomes,
      agora: Date.now(),
      diasDeNovo,
    });
  }, [allProducts, allCategories, groupsById, stations, previa, marca, lente, diasDeNovo, nomes, daLente]);

  /* O "voltar" do celular vale ate o lugar ou a marca mudarem. */
  const base = baseDoLugar(lugar);
  const marcaDaArea = coluna.marca;
  useEffect(() => {
    setVoltou(null);
  }, [base, marcaDaArea]);

  const naLoja = (id: string) => vitrine.produtos.some((produto) => produto.id === id);
  const destino = telaDoCelular({ lugar, marca: marcaDaArea, voltou, naLoja });
  const tela: EspelhoTela = destino.produto
    ? { tipo: "produto", produtoId: destino.produto, grupos: vitrine.grupos.get(destino.produto) ?? [], grupoAtivo: destino.grupoAtivo }
    : { tipo: "cardapio" };
  const aberto = lugar.pagina === "produto" ? lugar.produto : null;
  const selecionado = destino.produto
    ? null
    : (aberto ?? (marcaDaArea && marcaDaArea.tipo !== "categoria" ? marcaDaArea.produto : null));
  const categoria = coluna.categoriaSeguida ?? (marcaDaArea && marcaDaArea.tipo === "categoria" ? marcaDaArea.categoria : null);
  const bloco = aberto ? (coluna.blocoAVista ?? lugar.bloco) : null;
  const ehTrilho = (id: string) => [...vitrine.trilhos.values()].some((lista) => lista.some((trilho) => trilho.montadorId === id));
  const seletor = seletorDosColchetes({ tela: destino, marca: marcaDaArea, bloco, selecionado, ehTrilho });
  const chave = `${loja}|${tela.tipo === "produto" ? tela.produtoId : "cardapio"}|${seletor ?? ""}`;

  const tocar = (alvo: EspelhoAlvo) => {
    if (alvo.parte === "voltar") {
      setVoltou(alvo.produto);
      return;
    }
    setVoltou(null);
    aoTocar(alvo);
  };
  const espelho = {
    loja: nomeDaLoja,
    escuro,
    cor: cor?.cor ?? null,
    tinta: cor?.tinta ?? null,
    categorias: vitrine.categorias,
    produtos: vitrine.produtos,
    trilhos: vitrine.trilhos,
    selecionado,
    categoria,
    tela,
    jeito,
    logo,
    capa,
    slogan,
    textos,
    dinheiro: formatMoney,
    onTocar: tocar,
  };
  const moldura =
    medida.forma === "recorte"
      ? (props: PropsDaMoldura) => (
          <MolduraRecorte {...props} escala={medida.escala} corte={medida.corte} largura={medida.largura} altura={medida.altura} />
        )
      : undefined;

  return (
    <>
      <div ref={prender} className={`cdm-celular cdm-celular--${medida.forma}`} data-forma-do-celular={medida.forma}>
        <EspelhoLoja {...espelho} moldura={moldura} />
        <Colchetes caixa={caixa} seletor={seletor} chave={`${chave}|${medida.forma}`} />
      </div>
      {verMaior ? (
        <VerMaior ancora={ancora} titulo={titulo} dica={dica} espelho={espelho} seletor={seletor} chave={chave} aoFechar={aoFecharMaior} />
      ) : null}
    </>
  );
}
