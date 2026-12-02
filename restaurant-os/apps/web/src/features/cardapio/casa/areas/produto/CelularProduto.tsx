import { useCallback, useLayoutEffect, useRef } from "react";
import { ChevronRight, Smartphone, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { useCasa, type CasaBlocoId } from "../../casa-contexto";
import { areaDe } from "../../casa-registro";
import { CascaDoCelular } from "../../pecas/CascaDoCelular";
import type { ParteDoProduto } from "../../pecas/PartesDoProduto";
import { useNomeAoVivo } from "./ao-vivo";
import { BlocosDoProduto } from "./BlocosDoProduto";
import { CabecaDoProduto } from "./CabecaDoProduto";
import { LateralDoProduto } from "./LateralDoProduto";
import { RodapeDoProduto } from "./RodapeDoProduto";
import { irAoBloco, useEscFecha, useNavegacaoDoProduto, usePartesDoProduto, usePassoNaSerie } from "./use-produto-aberto";

/*
 * A CAMADA 3 DO CELULAR (conceito 9, janela ate 767): o produto aberto numa
 * pagina que rola. A cabeca da casca do celular traz o voltar ("< Produtos")
 * e o nome; embaixo, a chave, "Mudou hoje" e a frase curta das lojas (cabe em
 * 2 linhas a 360); a foto 4:3 na largura cheia com "Trocar foto" dourado na
 * largura cheia e "Remover", "Por video" e "Colar link" numa fileira de tres;
 * "MAIS FOTOS" e as 7 casas; "PARTES DESTE PRODUTO" como linhas `cdk-mlist`
 * com o valor e a seta (tocar rola ate o bloco e poe o foco no primeiro
 * campo); os cinco blocos um embaixo do outro; "Tirar do cardapio" e "Fazer
 * uma copia" no fim da pagina; e a barra fixa de 66 da casca com "Anterior" e
 * "Proximo" (so quando ha para onde ir).
 * No celular quem rola e o documento: o produto abre no comeco da pagina (sem
 * isto ele herdaria a rolagem da lista e abriria no meio dos blocos), menos
 * quando a chegada pede uma parte ou um campo, que a pagina leva ate ele.
 * As cabecas dos blocos grudam embaixo da barra do painel.
 * Comentario sem acento (catraca de i18n).
 */

export function CelularProduto({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { chegada, lugar, campos, coluna } = useCasa();
  const pagina = useRef<HTMLDivElement | null>(null);
  const navegacao = useNavegacaoDoProduto(produto, pagina);
  const { aVista } = navegacao;
  const vivo = useNomeAoVivo(produto.id);
  const partes = usePartesDoProduto(produto);
  const { proximo, anterior } = usePassoNaSerie(produto, navegacao.serie);
  useEscFecha(true, navegacao.fechar, pagina);

  /* O produto que abre (ou o "Proximo" sem parte) comeca no topo da pagina; a chegada numa parte ou num campo fica com quem rola ate ela. */
  const chegadaAgora = useRef({ bloco: lugar.bloco, foco: chegada.foco });
  chegadaAgora.current = { bloco: lugar.bloco, foco: chegada.foco };
  useLayoutEffect(() => {
    const { bloco, foco } = chegadaAgora.current;
    if (bloco || foco || typeof window === "undefined" || window.scrollY <= 0) return;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [produto.id]);

  const irParte = useCallback(
    (bloco: CasaBlocoId) => {
      aVista(bloco);
      irAoBloco(pagina.current, bloco, true);
    },
    [aVista],
  );

  const origem = areaDe(chegada.veioDe ?? lugar.area);
  const nome = vivo !== null && campos.lerRascunho(`produto.nome:${produto.id}`) !== undefined ? vivo : produto.name;
  return (
    <CascaDoCelular
      camada={3}
      id="cda-ed-nome"
      voltar={{ rotulo: t("cardapio.casa.voltarPara", { lugar: t(origem.rotulo) }), aoVoltar: navegacao.fechar }}
      titulo={nome}
      acoes={
        <Button variant="secondary" iconLeft={<Smartphone size={16} aria-hidden="true" />} onClick={() => coluna.setRecolhida(false)}>
          {t("cardapio.casa.verComoOClienteVe")}
        </Button>
      }
      pe={
        proximo || anterior ? (
          <RodapeDoProduto key={`passos-${produto.id}`} produto={produto} serie={navegacao.serie} estreito aoIrPara={navegacao.irPara} parte="passos" />
        ) : undefined
      }
    >
      <div ref={pagina} className="cda-ed-celular" data-casa-area="produto" data-produto={produto.id}>
        <CabecaDoProduto
          key={`cabeca-${produto.id}`}
          produto={produto}
          estreito
          partes={null}
          parteAVista={navegacao.parte}
          aoIrParte={irParte}
          aoVoltar={navegacao.fechar}
          tituloId="cda-ed-nome"
          celular
        />
        <LateralDoProduto
          key={`lateral-${produto.id}`}
          produto={produto}
          estreito={false}
          celular
          partes={<PartesNoCelular partes={partes} aoIr={irParte} />}
          dourado={produto.isActive}
        />
        <div className="cda-ed-celular__blocos">
          <BlocosDoProduto produto={produto} aoFicarAVista={aVista} aoChegarBloco={navegacao.aoChegarBloco} />
        </div>
        <RodapeDoProduto key={`rodape-${produto.id}`} produto={produto} serie={navegacao.serie} estreito aoIrPara={navegacao.irPara} parte="acoes" />
      </div>
    </CascaDoCelular>
  );
}

/**
 * "PARTES DESTE PRODUTO" no celular (conceito 9, camada 3): as linhas do kit
 * do celular (`cdk-mlist`, `cdk-mcard`) com o nome da parte, o valor de agora
 * ("nao salvo" quando ha rascunho), o triangulo na parte que impede vender e
 * a seta. Tocar rola ate o bloco e poe o foco no primeiro campo dele.
 */
function PartesNoCelular({ partes, aoIr }: { partes: readonly ParteDoProduto[]; aoIr: (bloco: CasaBlocoId) => void }) {
  const { t } = useTranslation();
  const titulo = t("cardapio.casa.produto.partes.titulo");
  return (
    <div className="cda-ed-partes cda-ed-partes--celular" data-inv="C3 C4">
      <span className="cda-ed-olho" aria-hidden="true">
        {titulo}
      </span>
      <nav className="cdk-mnav" aria-label={titulo}>
        <ul className="cdk-mlist">
          {partes.map((parte) => {
            const valor = parte.estado === "rascunho" ? t("cardapio.casa.comum.naoSalvo") : parte.valor;
            return (
              <li key={parte.id} className="cdk-mlist__item">
                <button type="button" className="cdk-mcard" onClick={() => aoIr(parte.id as CasaBlocoId)}>
                  <span className="cdk-mcard__t">
                    <b className="cdk-mcard__titulo">{parte.nome}</b>
                    {valor ? <small className="cdk-mcard__valor">{valor}</small> : null}
                  </span>
                  {parte.estado === "naoVende" ? (
                    <span className="cdk-mcard__estado cda-ed-partes__aviso">
                      <TriangleAlert size={16} aria-hidden="true" />
                    </span>
                  ) : null}
                  <ChevronRight className="cdk-mcard__seta" size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
