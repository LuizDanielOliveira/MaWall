import { forwardRef, useId, useRef, useState } from "react";
import { Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { fold } from "../../../../novo-pedido/model/board-layout";
import { linkGroups, unlinkGroup } from "../../../model/grupos";
import { joinList } from "../../../model/texto";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { BlocoDaCasa } from "../../pecas/EditorDaCasa";
import { FotoMini } from "../../pecas/FotoMini";
import { PainelPreso } from "../../pecas/PainelPreso";
import { useAcoesDeComplementos, useAvisoDeTarefa, type AvisoDeTarefa } from "./use-complementos";
import "./complementos.css";

/*
 * PRODUTOS, "Em quais produtos aparece?" (conceito 4.5): um grupo serve a
 * varios produtos. Linhas de 52 com a miniatura de 44, o nome (abre o produto na
 * parte Complementos) e "Desligar daqui"; embaixo, "Ligar em outro produto"
 * (o painel preso com a busca e as caixas). Ligar e desligar grava a lista de
 * grupos do produto inteira (a ordem de agora, lida do servidor). "Ligar em N
 * produtos" trava os N do comeco ao fim (o selo diz "Salvando" e a guarda de
 * saida espera o laco inteiro). Com o painel aberto, o "Ligar em N" e o
 * dourado e o lider da area recua (`aoTarefa`).
 * Comentario sem acento (catraca de i18n).
 */

export type BlocoProdutosDoGrupoProps = {
  grupo: ModifierGroup;
  produtos: readonly Product[];
  aoFicarAVista?: () => void;
  /** Avisa o palco que o painel "Ligar em outro produto" abriu ou fechou. */
  aoTarefa?: AvisoDeTarefa;
};

export const BlocoProdutosDoGrupo = forwardRef<HTMLDivElement, BlocoProdutosDoGrupoProps>(function BlocoProdutosDoGrupo({ grupo, produtos, aoFicarAVista, aoTarefa }, ref) {
  const { t, i18n } = useTranslation();
  const { data, pode, abrirProduto } = useCasa();
  const acoes = useAcoesDeComplementos();
  const id = useId();
  const caixa = useRef<HTMLSpanElement | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const [busca, setBusca] = useState("");
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(() => new Set());
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  useAvisoDeTarefa(aoTarefa, ancora !== null);
  const naoSalvo = t("cardapio.casa.comum.gravacao.naoSalvo");
  const usados = new Set(produtos.map((produto) => produto.id));
  const termo = fold(busca).trim();
  const outros = data.products.filter((produto) => !usados.has(produto.id) && produto.isActive !== false && (!termo || fold(produto.name).includes(termo)));
  const fechar = () => {
    setAncora(null);
    setBusca("");
    setMarcados(new Set());
    caixa.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };

  const ligar = async () => {
    const escolhidos = data.products.filter((produto) => marcados.has(produto.id));
    if (!escolhidos.length) return;
    setOcupado("ligar");
    const falhas: { nome: string; erro: string }[] = [];
    const soltar = acoes.travar(escolhidos.map((produto) => produto.id));
    try {
      for (const produto of escolhidos) {
        const saida = await acoes.trocarGrupos(
          produto,
          grupo,
          (ids) => linkGroups(ids, [grupo.id]),
          { key: "cardapio.casa.complementos.historico.ligou", params: { grupo: grupo.name, name: nomeCurto(produto.name) } },
          { semTravar: true },
        );
        if (!saida.ok) falhas.push({ nome: nomeCurto(produto.name), erro: saida.erro || naoSalvo });
      }
    } finally {
      soltar();
    }
    setOcupado(null);
    setRecusa(falhas.length ? t("cardapio.casa.complementos.produtos.falhou", { nomes: joinList(i18n.language, falhas.map((item) => item.nome)), motivo: falhas[0].erro }) : null);
    fechar();
  };

  return (
    <div ref={ref} className="cda-com-produtos-ancora">
      <BlocoDaCasa
        id={`${id}-produtos`}
        olho={t("cardapio.casa.complementos.produtos.olho")}
        pergunta={t("cardapio.casa.complementos.produtos.pergunta")}
        bloco="grupo-produtos"
        aoFicarAVista={aoFicarAVista}
      >
        <div className="cda-com-produtos" data-inv="4.ligar H13 H13.muda-em-todos">
          {produtos.length ? (
            <ul className="cda-com-produtos__lista">
              {produtos.map((produto) => (
                <li key={produto.id} className="cda-com-produto" data-produto={produto.id}>
                  <FotoMini tamanho={44} url={produto.imageUrl ?? null} nome={produto.name} rotulo={produto.name} />
                  <button
                    type="button"
                    className="cda-com-produto__nome"
                    aria-label={t("cardapio.casa.complementos.produtos.abrir", { produto: produto.name })}
                    onClick={() => abrirProduto(produto.id, { bloco: "complementos" })}
                  >
                    {produto.name}
                  </button>
                  {pode.editar ? (
                    <Button
                      variant="ghost"
                      aria-label={t("cardapio.casa.complementos.produtos.desligarDe", { grupo: grupo.name, produto: produto.name })}
                      aria-busy={ocupado === produto.id || undefined}
                      onClick={async () => {
                        if (ocupado) return;
                        setOcupado(produto.id);
                        const saida = await acoes.trocarGrupos(produto, grupo, (ids) => unlinkGroup(ids, grupo.id), {
                          key: "cardapio.casa.complementos.historico.desligou",
                          params: { grupo: grupo.name, name: nomeCurto(produto.name) },
                        });
                        setOcupado(null);
                        setRecusa(saida.ok ? null : saida.erro || naoSalvo);
                      }}
                    >
                      {t("cardapio.casa.complementos.produtos.desligar")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="cda-com-nota">{t("cardapio.casa.complementos.produtos.nenhum")}</p>
          )}
          {recusa ? (
            <p className="cda-com-erro" role="alert">
              {recusa}
            </p>
          ) : null}
          {pode.editar ? (
            <span ref={caixa} className="cda-com-produtos__ligar">
              <Button
                variant="secondary"
                aria-haspopup="dialog"
                aria-expanded={ancora !== null}
                iconLeft={<Link2 size={16} aria-hidden="true" />}
                onClick={() => (ancora ? fechar() : setAncora(caixa.current))}
              >
                {t("cardapio.casa.complementos.produtos.ligarEmOutro")}
              </Button>
            </span>
          ) : null}
          <PainelPreso
            ancora={ancora}
            aberto={ancora !== null}
            aoFechar={fechar}
            variante="cartao"
            rotulo={t("cardapio.casa.complementos.produtos.ligarPainel", { grupo: grupo.name })}
          >
            <span className="cdf-ctl">
              <input
                type="search"
                value={busca}
                autoComplete="off"
                placeholder={t("cardapio.casa.complementos.produtos.buscar")}
                aria-label={t("cardapio.casa.complementos.produtos.buscar")}
                onChange={(evento) => setBusca(evento.target.value)}
              />
            </span>
            <ul className="cda-com-escolha">
              {outros.map((produto) => (
                <li key={produto.id}>
                  <label className="cda-com-escolha__item">
                    <input
                      type="checkbox"
                      checked={marcados.has(produto.id)}
                      onChange={(evento) => {
                        const marcar = evento.target.checked;
                        setMarcados((antes) => {
                          const proximos = new Set(antes);
                          if (marcar) proximos.add(produto.id);
                          else proximos.delete(produto.id);
                          return proximos;
                        });
                      }}
                    />
                    <span className="cda-com-escolha__nome">{produto.name}</span>
                  </label>
                </li>
              ))}
              {!outros.length ? (
                <li className="cda-com-escolha__nada" role="status">
                  {t("cardapio.casa.complementos.produtos.nadaAchado", { termo: busca.trim() })}
                </li>
              ) : null}
            </ul>
            <Button variant="primary" state={ocupado === "ligar" ? "loading" : "idle"} aria-disabled={marcados.size ? undefined : true} onClick={() => void ligar()}>
              {marcados.size ? t("cardapio.casa.complementos.produtos.ligar", { count: marcados.size }) : t("cardapio.casa.complementos.produtos.ligarSo")}
            </Button>
          </PainelPreso>
        </div>
      </BlocoDaCasa>
    </div>
  );
});
