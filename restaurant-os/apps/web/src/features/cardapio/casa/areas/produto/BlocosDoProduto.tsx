import { Component, Suspense, useEffect, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { reportClientError } from "../../../../../lib/client-error-telemetry";
import { retryRejectedLazy } from "../../../../../lib/retryable-lazy";
import { Button } from "../../../../../ui/components/Button";
import { useCasa, type CasaBlocoId } from "../../casa-contexto";
import { BLOCOS_DO_PRODUTO } from "../../casa-registro";
import { BlocoDaCasa } from "../../pecas/EditorDaCasa";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { useCopiaDaVisita } from "./copias";
import { LinhaDeErro } from "./pecas-do-produto";
import { useErroDoCampo } from "./use-produto-aberto";

/*
 * OS BLOCOS DO PRODUTO ABERTO, numa rolagem so (conceito 4.3): no topo, a
 * nota "Cada campo salva sozinho..." e as faixas do estado (so leitura, fora
 * do cardapio com "Por de volta" dourado, a copia que acabou de nascer); depois
 * os cinco blocos do registro (`BLOCOS_DO_PRODUTO`), cada um com a cabeca que
 * gruda desenhada aqui (o olho e a pergunta pelas chaves do registro) e o
 * corpo do dono no pedaco sob demanda dele: Nome e preco e Preparo (P4),
 * Complementos (P5), Canais (P7), Custo e nota fiscal (P8). Enquanto o pedaco
 * chega, o lugar guardado; se ele nao abrir, a parte diz isso no lugar dela,
 * com "Tentar de novo", e as outras seguem. Cada corpo monta de novo por
 * produto ("Proximo"), sem levar o selo do produto de antes.
 * Comentario sem acento (catraca de i18n).
 */

type FalhaProps = { chave: string; texto: string; tentar: string; children: ReactNode };
type FalhaEstado = { falhou: boolean; erro: unknown };

/** O corpo que nao abriu fica no lugar dele, com "Tentar de novo"; trocar de produto tenta de novo sozinho. */
class FalhaDoBloco extends Component<FalhaProps, FalhaEstado> {
  state: FalhaEstado = { falhou: false, erro: null };

  static getDerivedStateFromError(erro: unknown): FalhaEstado {
    return { falhou: true, erro };
  }

  componentDidCatch(erro: unknown) {
    reportClientError(erro, "cardapio-casa-produto");
  }

  componentDidUpdate(antes: FalhaProps) {
    if (this.state.falhou && antes.chave !== this.props.chave) this.tentarDeNovo();
  }

  tentarDeNovo = () => {
    retryRejectedLazy(this.state.erro);
    this.setState({ falhou: false, erro: null });
  };

  render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <div className="cda-ed-falha" role="alert">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>{this.props.texto}</span>
        <Button variant="secondary" onClick={this.tentarDeNovo}>
          {this.props.tentar}
        </Button>
      </div>
    );
  }
}

/** Avisa quando o corpo do bloco chegou (a pagina rola de novo ate a parte pedida). */
function AoChegar({ aoChegar }: { aoChegar?: () => void }) {
  useEffect(() => {
    aoChegar?.();
  }, [aoChegar]);
  return null;
}

function EsperaDoBloco() {
  const { t } = useTranslation();
  return (
    <div className="cda-ed-espera" aria-busy="true">
      <LugarGuardado forma="linhas" quantos={2} />
      <span className="ros-sr-only" role="status">
        {t("cardapio.casa.produto.estado.abrindo")}
      </span>
    </div>
  );
}

/** "Este produto esta fora do cardapio": a faixa com "Por de volta" (volta pausado) e a resposta no lugar. */
function FaixaForaDoCardapio({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { pode, actions } = useCasa();
  const [voltou, setVoltou] = useState(false);
  const [gravando, setGravando] = useState(false);
  const erro = useErroDoCampo(produto.id, "active");
  if (produto.isActive) {
    return voltou ? (
      <p className="cda-ed-faixa cda-ed-faixa--voltou" role="status">
        {t("cardapio.casa.produto.topo.voltou")}
      </p>
    ) : null;
  }
  return (
    <div className="cda-ed-faixa cda-ed-faixa--fora" data-inv="E1.disponivel.travado-fora">
      <p className="cda-ed-faixa__texto">{t("cardapio.casa.produto.topo.fora")}</p>
      {pode.editar ? (
        <Button
          variant="primary"
          state={gravando ? "loading" : "idle"}
          data-inv="C10"
          onClick={() => {
            setGravando(true);
            void actions.restaurar(produto).then((ok) => {
              setGravando(false);
              setVoltou(ok);
            });
          }}
        >
          {t("cardapio.casa.produto.topo.porDeVolta")}
        </Button>
      ) : null}
      <LinhaDeErro texto={erro} />
    </div>
  );
}

export function BlocosDoProduto({
  produto,
  aoFicarAVista,
  aoChegarBloco,
}: {
  produto: Product;
  aoFicarAVista?: (bloco: CasaBlocoId) => void;
  /** O corpo de um bloco chegou: quem rolou ate uma parte rola de novo (os de cima cresceram). */
  aoChegarBloco?: () => void;
}) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const copia = useCopiaDaVisita(produto.id);
  return (
    <>
      <div className="cda-ed-topo" data-inv="D5 D6 C8">
        {pode.editar ? (
          <p className="cda-ed-topo__nota">{t("cardapio.casa.produto.topo.nota")}</p>
        ) : (
          <p className="cda-ed-faixa cda-ed-faixa--leitura" role="status">
            {t("cardapio.casa.estado.soLeitura")}
          </p>
        )}
        <FaixaForaDoCardapio key={produto.id} produto={produto} />
        {copia && produto.isActive && !produto.isAvailable ? (
          <div className="cda-ed-faixa cda-ed-faixa--copia" role="status">
            <p className="cda-ed-faixa__texto">{t("cardapio.casa.produto.topo.copia")}</p>
            {copia.semCodigo ? <p className="cda-ed-faixa__texto">{t("cardapio.casa.produto.topo.copiaSemCodigo")}</p> : null}
            {copia.incompleta ? <p className="cda-ed-faixa__texto">{t("cardapio.casa.produto.topo.copiaIncompleta")}</p> : null}
          </div>
        ) : null}
      </div>
      {BLOCOS_DO_PRODUTO.map((bloco) => {
        const Bloco = bloco.Bloco;
        return (
          <BlocoDaCasa
            key={bloco.id}
            id={`cda-ed-bloco-${bloco.id}`}
            olho={t(bloco.olho)}
            pergunta={t(bloco.pergunta)}
            bloco={bloco.id}
            aoFicarAVista={aoFicarAVista ? () => aoFicarAVista(bloco.id) : undefined}
          >
            <div className="cda-ed-corpo">
              <FalhaDoBloco chave={produto.id} texto={t("cardapio.casa.produto.estado.blocoFalhou")} tentar={t("cardapio.casa.comum.tentarDeNovo")}>
                <Suspense fallback={<EsperaDoBloco />}>
                  <Bloco key={produto.id} produto={produto} />
                  <AoChegar aoChegar={aoChegarBloco} />
                </Suspense>
              </FalhaDoBloco>
            </div>
          </BlocoDaCasa>
        );
      })}
    </>
  );
}
