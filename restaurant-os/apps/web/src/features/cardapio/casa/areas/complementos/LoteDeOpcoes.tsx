import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { formatTime } from "../../../../../ui/formatters";
import { moneyParts, parseMoneyTyped } from "../../../model/dinheiro";
import { joinList } from "../../../model/texto";
import { useCasa } from "../../casa-contexto";
import { BarraDoLote } from "../../pecas/BarraDoLote";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { useTextosDoDesfazer } from "../../use-gravacao";
import type { OpcaoNoGrupo } from "./regras-do-grupo";
import { itemDaOpcao, useAcoesDeComplementos } from "./use-complementos";
import "./complementos.css";

/*
 * O LOTE DE OPCOES (conceito 4.5: "Selecionar" em OPCOES e "Selecionar os 3
 * Catupiry" na busca do mestre): pausar, voltar a vender e mudar o preco das
 * marcadas, num lote so (`catalog.patchMany`, um Desfazer). A linha de baixo
 * diz o impacto antes ("3 opcoes, em Bordas e Adicionais.") e o resultado
 * depois, item por item: o que o servidor recusou aparece pelo nome. O
 * Desfazer do lote fica no lugar, com o pavio.
 * Comentario sem acento (catraca de i18n).
 */

type Frase = { tipo: "ok" | "erro"; texto: string } | null;

export type LoteDeOpcoesProps = {
  /** As opcoes marcadas, cada uma com o grupo dela (podem ser de grupos diferentes). */
  marcadas: readonly OpcaoNoGrupo[];
  aoLimpar: () => void;
};

const CHAVES = {
  pausar: "cardapio.casa.complementos.historico.lotePausa",
  voltar: "cardapio.casa.complementos.historico.loteVolta",
  preco: "cardapio.casa.complementos.historico.lotePreco",
} as const;

export function LoteDeOpcoes({ marcadas, aoLimpar }: LoteDeOpcoesProps) {
  const { t, i18n } = useTranslation();
  const { historico } = useCasa();
  const acoes = useAcoesDeComplementos();
  const textosDoDesfazer = useTextosDoDesfazer();
  const [preco, setPreco] = useState("");
  const [frase, setFrase] = useState<Frase>(null);
  const [ocupado, setOcupado] = useState<keyof typeof CHAVES | null>(null);
  const [feito, setFeito] = useState<{ desde: number; chave: string; texto: string } | null>(null);
  const grupos = [...new Map(marcadas.map((item) => [item.grupo.id, item.grupo.name])).values()];
  const entrada = feito ? (historico.entries.find((item) => item.id > feito.desde && item.catalog?.label.key === feito.chave) ?? null) : null;
  /* Ate 2 grupos, pelo nome; com mais, so quantos (a frase cabe em 2 linhas). */
  const impacto = !marcadas.length
    ? ""
    : grupos.length <= 2
      ? t("cardapio.casa.complementos.opcoes.lote.impacto", { count: marcadas.length, grupos: joinList(i18n.language, grupos) })
      : t("cardapio.casa.complementos.opcoes.lote.impactoEmGrupos", { count: marcadas.length, grupos: grupos.length });

  const aplicar = async (acao: keyof typeof CHAVES, mudar: (item: OpcaoNoGrupo) => Parameters<typeof itemDaOpcao>[2] | null) => {
    if (ocupado || !marcadas.length) return;
    const itens = marcadas.flatMap((item) => {
      const depois = mudar(item);
      return depois ? [itemDaOpcao(item.grupo, item.opcao, depois)] : [];
    });
    if (!itens.length) {
      setFrase({ tipo: "ok", texto: t("cardapio.casa.complementos.opcoes.lote.nadaMudou") });
      return;
    }
    const desde = historico.entries[0]?.id ?? 0;
    setOcupado(acao);
    const saida = await acoes.mudarOpcoes(itens, { key: CHAVES[acao], params: {} });
    setOcupado(null);
    if (!saida) return;
    if (saida.failed.length) {
      setFeito(null);
      setFrase({
        tipo: "erro",
        texto: t("cardapio.casa.complementos.opcoes.lote.recusou", {
          nomes: joinList(i18n.language, saida.failed.map((item) => item.name)),
          motivo: saida.reason ?? "",
        }),
      });
      return;
    }
    setFrase(null);
    setFeito({ desde, chave: CHAVES[acao], texto: t("cardapio.casa.complementos.opcoes.lote.feito", { count: saida.done.length }) });
  };

  const linhaDeBaixo = entrada && feito ? (
    <span className="cda-com-lote__feito" data-inv="H12.resultado-por-item">
      <DesfazerNoLugar entrada={entrada} hora={formatTime(new Date(entrada.at))} textos={{ ...textosDoDesfazer, salvoAs: () => feito.texto }} />
    </span>
  ) : frase ? (
    <span className={frase.tipo === "erro" ? "cda-com-erro" : undefined} data-inv="H12.resultado-por-item">
      {frase.texto}
    </span>
  ) : (
    impacto
  );

  return (
    <BarraDoLote
      quantos={marcadas.length ? t("cardapio.casa.complementos.opcoes.lote.marcadas", { count: marcadas.length }) : t("cardapio.casa.complementos.opcoes.lote.nenhuma")}
      limpar={t("cardapio.casa.comum.limparSelecao")}
      aoLimpar={() => {
        setFrase(null);
        setFeito(null);
        setPreco("");
        aoLimpar();
      }}
      impacto={linhaDeBaixo}
      acoes={
        <span className="cda-com-lote">
          <Button
            variant="secondary"
            state={ocupado === "pausar" ? "loading" : "idle"}
            aria-disabled={marcadas.length ? undefined : true}
            onClick={() => void aplicar("pausar", (item) => (item.opcao.isActive ? { isActive: false } : null))}
          >
            {t("cardapio.casa.complementos.opcoes.lote.pausar")}
          </Button>
          <Button
            variant="secondary"
            state={ocupado === "voltar" ? "loading" : "idle"}
            aria-disabled={marcadas.length ? undefined : true}
            onClick={() => void aplicar("voltar", (item) => (item.opcao.isActive ? null : { isActive: true }))}
          >
            {t("cardapio.casa.complementos.opcoes.lote.voltar")}
          </Button>
          <span className="cdf-ctl cdf-ctl--mono cdf-ctl--pre cdf-ctl--compacto cda-com-lote__preco">
            <span className="cdf-ctl__pre" aria-hidden="true">
              {moneyParts(0).symbol}
            </span>
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={preco}
              aria-label={t("cardapio.casa.complementos.opcoes.lote.novoPreco")}
              onChange={(evento) => setPreco(evento.target.value)}
              onKeyDown={(evento) => {
                if (evento.key === "Enter") {
                  evento.preventDefault();
                  evento.currentTarget.closest(".cda-com-lote")?.querySelector<HTMLElement>(".cda-com-lote__aplicar")?.click();
                }
              }}
            />
          </span>
          <Button
            variant="primary"
            className="cda-com-lote__aplicar"
            state={ocupado === "preco" ? "loading" : "idle"}
            aria-disabled={marcadas.length && preco.trim() ? undefined : true}
            onClick={() => {
              if (!marcadas.length || !preco.trim()) return;
              const lido = parseMoneyTyped(preco);
              if (!lido.ok) {
                setFrase({ tipo: "erro", texto: t("cardapio.casa.comum.dinheiro.formato") });
                return;
              }
              setPreco("");
              void aplicar("preco", (item) => (item.opcao.priceCents === lido.cents ? null : { priceCents: lido.cents }));
            }}
          >
            {marcadas.length ? t("cardapio.casa.complementos.opcoes.lote.aplicar", { count: marcadas.length }) : t("cardapio.casa.complementos.opcoes.lote.aplicarSo")}
          </Button>
        </span>
      }
    />
  );
}
