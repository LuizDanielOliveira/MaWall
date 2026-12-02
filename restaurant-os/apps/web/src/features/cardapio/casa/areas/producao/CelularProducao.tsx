import { useCallback, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { BandejaDaPraca } from "./BandejaDaPraca";
import { useChegadaDaPraca } from "./chegada-da-praca";
import { LoteDaProducao } from "./LoteDaProducao";
import { NovaPraca } from "./NovaPraca";
import { pracasDosMarcados } from "./perguntas";
import { useBandejaDeCriacao, useBandejas } from "./use-producao";
import "./producao.css";

/*
 * PRODUCAO NO CELULAR (conceito 9, camada 2; janela ate 767). A casca
 * desenha a cabeca da camada (voltar ao Cardapio, o nome, a pergunta e "Ver
 * como o cliente ve"); aqui moram "Selecionar", "Nova praca", a nota e as
 * pracas como secoes empilhadas (as mesmas bandejas do computador, cada uma
 * com a cabeca e as linhas de dois andares). A praca nova abre a bandeja
 * tracejada de criacao depois da ultima secao (o foco no nome a traz a
 * vista); aberta, ela mora na casa nesta visita (`useBandejaDeCriacao`), e a
 * largura que troca a arvore (o palco e o celular) a traz de volta aberta,
 * com o nome e a recusa. O lider "Nova praca" recua para tonal com o lote
 * aberto (a tarefa local com o dourado da vez); a pergunta da padrao
 * confirma em tonal e nao toma o dourado. A barra do lote fica presa embaixo
 * enquanto se seleciona. A pagina rola; tudo a 44. A busca que chega numa
 * praca ("producao.nome:ID") abre a cabeca dela e traz a secao a vista, como
 * no palco (`useChegadaDaPraca`).
 * Comentario sem acento (catraca de i18n).
 */

export default function CelularProducao() {
  const { t } = useTranslation();
  const { pode, data, coluna, chegada } = useCasa();
  const { bandejas, pracas, filial } = useBandejas();
  const { criando, restaurada, abrir: abrirCriacao, fechar: fecharCriacao } = useBandejaDeCriacao();
  const [selecionando, setSelecionando] = useState(false);
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(() => new Set());
  const [aberta, setAberta] = useState<string | null>(null);
  const quadro = useRef<HTMLDivElement | null>(null);
  useChegadaDaPraca(chegada, bandejas, setAberta, quadro);
  const produtosMarcados = useMemo(() => bandejas.flatMap((bandeja) => bandeja.produtos).filter((produto) => marcados.has(produto.id)), [bandejas, marcados]);
  const marcadosPorPraca = useMemo(() => pracasDosMarcados(bandejas, marcados), [bandejas, marcados]);
  const marcar = useCallback((ids: readonly string[], marcado: boolean) => {
    setMarcados((antes) => {
      const depois = new Set(antes);
      for (const id of ids) {
        if (marcado) depois.add(id);
        else depois.delete(id);
      }
      return depois;
    });
  }, []);
  const sairDoLote = () => {
    setMarcados(new Set());
    setSelecionando(false);
  };
  const { marcar: marcarNaColuna, marca } = coluna;
  const atual = marca?.tipo === "produto" ? marca.produto : null;

  return (
    <div className="cda-prd-celular" data-casa-area="producao">
      {pode.editar ? (
        <div className="cda-prd-celular__acoes">
          <Button variant="ghost" aria-pressed={selecionando} onClick={() => (selecionando ? sairDoLote() : setSelecionando(true))}>
            {t("cardapio.casa.producao.cabeca.selecionar")}
          </Button>
          <Button
            variant={selecionando ? "secondary" : "primary"}
            iconLeft={<Plus size={16} aria-hidden="true" />}
            aria-expanded={criando}
            data-inv="8.criar L4"
            onClick={() => {
              if (criando) document.querySelector<HTMLInputElement>('[data-campo="producao.nova"]')?.focus();
              else abrirCriacao();
            }}
          >
            {t("cardapio.casa.producao.cabeca.nova")}
          </Button>
        </div>
      ) : (
        <p className="cda-prd-leitura">{t("cardapio.casa.estado.soLeitura")}</p>
      )}
      {/* A nota solta, na largura toda (como a de Categorias): na caixa da nota, a 360 a explicacao ia a 3 linhas. */}
      <div className="cda-prd-nota cda-prd-nota--solta">
        <p data-inv="L1">{t("cardapio.casa.producao.nota")}</p>
        <p>{t("cardapio.casa.producao.ajudaTempo")}</p>
      </div>
      {!data.hasData ? (
        <LugarGuardado forma="cartoes" />
      ) : (
        <div
          ref={quadro}
          className="cda-prd-quadro cda-prd-quadro--pilha"
          onPointerDownCapture={(evento) => {
            const no = evento.target as Partial<Element> | null;
            const id = no && typeof no.closest === "function" ? no.closest<HTMLElement>("[data-produto]")?.dataset.produto : undefined;
            if (id && atual !== id) marcarNaColuna({ tipo: "produto", produto: id });
          }}
        >
          {bandejas.map((bandeja, indice) => (
            <BandejaDaPraca
              key={bandeja.id}
              bandeja={bandeja}
              pracas={pracas}
              filial={filial}
              indice={bandeja.tipo === "praca" ? indice : -1}
              total={pracas.length}
              aberta={aberta === bandeja.id}
              aoAbrir={(abrir) => setAberta(abrir ? bandeja.id : null)}
              selecionando={selecionando}
              marcados={marcados}
              aoMarcar={marcar}
              atual={atual}
            />
          ))}
          {criando ? <NovaPraca restaurada={restaurada} aoFechar={fecharCriacao} aoCriar={() => undefined} /> : null}
        </div>
      )}
      {selecionando ? (
        <div className="cda-prd-celular__lote">
          <LoteDaProducao
            marcados={produtosMarcados}
            pracas={pracas}
            pracasDosMarcados={marcadosPorPraca.nomes}
            aoLimpar={sairDoLote}
            aoTerminar={(manter) => setMarcados(new Set(manter))}
          />
        </div>
      ) : null}
    </div>
  );
}
