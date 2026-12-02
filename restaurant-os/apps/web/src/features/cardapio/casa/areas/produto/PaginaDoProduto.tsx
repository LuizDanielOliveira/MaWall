import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { useCasa, type CasaBlocoId } from "../../casa-contexto";
import { areaDe } from "../../casa-registro";
import { usePaginaQueVira } from "../../movimento/pagina-que-vira";
import { EditorDaCasa } from "../../pecas/EditorDaCasa";
import { PartesDoProduto } from "../../pecas/PartesDoProduto";
import { BlocosDoProduto } from "./BlocosDoProduto";
import { CabecaDoProduto } from "./CabecaDoProduto";
import { CelularProduto } from "./CelularProduto";
import { LateralDoProduto } from "./LateralDoProduto";
import { RodapeDoProduto } from "./RodapeDoProduto";
import { irAoBloco, useEditorEstreito, useEscFecha, useNavegacaoDoProduto, usePartesDoProduto } from "./use-produto-aberto";
import "./produto.css";

/*
 * O PRODUTO ABERTO, a pagina que cobre o palco (conceito 4.3 e 5; plano 3,
 * P4). Abre do "Editar", do nome na linha, da busca, do toque no celular, do
 * "Proximo" de outro produto e dos consertos; o endereco ganha `?produto=`
 * (e `&bloco=` quando o caminho leva a uma parte). O trilho e a coluna ficam;
 * nao ha veu nem gaveta.
 *   A 1920: a cabeca de 96, a coluna de 392 com a foto e as partes, os blocos
 *   de 744 numa rolagem so, o rodape de 66.
 *   A 1366 (editor ate 1000): uma coluna so; a foto vira a faixa que sobe com
 *   a rolagem e as partes viram "Partes" na cabeca (tambem com a janela ate
 *   959 de altura).
 *   No celular (janela ate 767): a camada 3, a pagina que rola.
 * A pagina vira a partir da lombada quando abre por um gesto (cena 1, com a
 * miniatura que voa ate a foto e a placa do titulo que dobra); "Proximo" e
 * "Anterior" viram de novo e mantem a parte; sair ("< Produtos", Esc fora de
 * um campo, o voltar do navegador) vira ao contrario. Ctrl/Cmd+Z fora de um
 * campo desfaz tambem com o produto aberto (a casa ouve a tecla).
 * Comentario sem acento (catraca de i18n).
 */

const TITULO = "cda-ed-nome";

export default function PaginaDoProduto() {
  const { lugar, data, largura } = useCasa();
  const produto = lugar.produto ? (data.allProducts.find((item) => item.id === lugar.produto) ?? null) : null;
  if (!produto) return <ProdutoAusente carregando={!data.hasData} />;
  return largura === "celular" ? <CelularProduto produto={produto} /> : <EditorDoProduto produto={produto} />;
}

function EditorDoProduto({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { chegada, alturaBaixa } = useCasa();
  const editor = useRef<HTMLElement | null>(null);
  const estreito = useEditorEstreito(editor);
  const partesNaCabeca = estreito || alturaBaixa.ate959;
  const partes = usePartesDoProduto(produto);
  const navegacao = useNavegacaoDoProduto(produto, editor);
  const { aVista, fechar } = navegacao;
  usePaginaQueVira(editor, produto.id, {
    aoMontar: chegada.veioDe !== null,
    voo: { miniatura: chegada.miniatura, destino: () => editor.current?.querySelector<HTMLElement>(".cdf-photo__frame") ?? null },
  });
  useEscFecha(true, fechar, editor);
  const irParte = useCallback(
    (bloco: CasaBlocoId) => {
      aVista(bloco);
      irAoBloco(editor.current, bloco, true);
    },
    [aVista],
  );
  const listaDePartes = partesNaCabeca ? null : (
    <div className="cda-ed-partes" data-inv="C3 C4">
      <span className="cda-ed-olho" aria-hidden="true">
        {t("cardapio.casa.produto.partes.titulo")}
      </span>
      <PartesDoProduto
        itens={partes}
        atual={navegacao.parte}
        aoIr={(id) => irParte(id as CasaBlocoId)}
        rotulo={t("cardapio.casa.produto.partes.titulo")}
        naoSalvo={t("cardapio.casa.comum.naoSalvo")}
      />
    </div>
  );
  return (
    <EditorDaCasa
      ref={editor}
      id={TITULO}
      produto={produto.id}
      area="produto"
      cabeca={
        <CabecaDoProduto
          key={produto.id}
          produto={produto}
          estreito={estreito}
          partes={partesNaCabeca ? partes : null}
          parteAVista={navegacao.parte}
          aoIrParte={irParte}
          aoVoltar={fechar}
          tituloId={TITULO}
        />
      }
      lateral={<LateralDoProduto key={produto.id} produto={produto} estreito={estreito} partes={listaDePartes} dourado={produto.isActive} />}
      blocos={<BlocosDoProduto produto={produto} aoFicarAVista={aVista} aoChegarBloco={navegacao.aoChegarBloco} />}
      rodape={<RodapeDoProduto key={produto.id} produto={produto} serie={navegacao.serie} estreito={estreito} aoIrPara={navegacao.irPara} />}
    />
  );
}

/**
 * O produto do endereco que nao esta no cardapio (outra filial, apagado num
 * outro aparelho): a frase e o caminho de volta. Enquanto o cardapio chega,
 * o palco vazio do tamanho certo, sem giro.
 */
function ProdutoAusente({ carregando }: { carregando: boolean }) {
  const { t } = useTranslation();
  const { chegada, lugar, ir } = useCasa();
  if (carregando) {
    return (
      <section className="cdk-stage cda-ed-ausente" aria-busy="true">
        <span className="ros-sr-only" role="status">
          {t("cardapio.casa.produto.estado.abrindo")}
        </span>
      </section>
    );
  }
  const origem = areaDe(chegada.veioDe ?? lugar.area);
  return (
    <section className="cdk-stage cda-ed-ausente" data-casa-area="produto">
      <div className="cda-ed-ausente__caixa" role="status">
        <p className="cda-ed-ausente__texto">{t("cardapio.casa.produto.estado.ausente")}</p>
        <Button variant="secondary" onClick={() => ir({ pagina: null, produto: null, bloco: null })}>
          {t("cardapio.casa.voltarPara", { lugar: t(origem.rotulo) })}
        </Button>
      </div>
    </section>
  );
}
