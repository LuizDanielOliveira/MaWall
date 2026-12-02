import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { nomeCurto } from "../../coluna/alcance";
import { ChaveDeVenda } from "../../pecas/ChaveDeVenda";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useGravacao, useTextosDaChave, useTextosDoCampo } from "../../use-gravacao";
import { devolverFoco } from "./foco";
import { vendaDaLinha, type ColunaDaGrade, type LinhaDaGrade } from "./grade";
import { celulasDaLinha, useAcoesDosSabores } from "./use-sabores";
import "./sabores.css";

/*
 * A CHAVE "A VENDA" DA LINHA (conceito 4.4): o `Toggle` da casa com a
 * palavra ("Vendendo", "Pausado" ou "Em 2 de 3").
 *   - O sabor que esta numa lista so pausa (ou volta) no toque.
 *   - O sabor que esta em varias abre o painel preso a chave: "Pausar Alho
 *     Poro onde?" com "Em todas as listas (3)" (o foco nasce nele) e "So na
 *     Grande", "So na Pequena", "So no Calzone" (as listas em que ele vende).
 *   - Voltar a vender (a chave de "Pausado" ou de "Em 2 de 3") pergunta do
 *     mesmo jeito, com as listas em que ele esta pausado.
 * Mais de uma lista vai num lote so (`catalog.patchMany`): um Desfazer volta
 * tudo. Gravando, a chave fica ocupada (`aria-busy`), nunca desligada. A
 * recusa marca a chave (`aria-invalid`) e a frase vai para quem desenha a
 * linha (`aoErro`): na coluna de 136 ela nao caberia em 2 linhas. A pergunta
 * do painel diz o nome curto do sabor (`nomeCurto`).
 * Comentario sem acento (catraca de i18n).
 */

export type ChaveDoSaborProps = {
  linha: LinhaDaGrade;
  colunas: readonly ColunaDaGrade[];
  editar: boolean;
  /** A recusa a vista desta chave (ou null), para a linha escrever na largura dela. */
  aoErro?: (mensagem: string | null) => void;
};

export function ChaveDoSabor({ linha, colunas, editar, aoErro }: ChaveDoSaborProps) {
  const { t } = useTranslation();
  const acoes = useAcoesDosSabores();
  const base = useTextosDaChave(linha.name);
  const { naoSalvo } = useTextosDoCampo();
  const venda = vendaDaLinha(linha, colunas);
  const celulas = celulasDaLinha(linha, colunas);
  const ancora = useRef<HTMLSpanElement | null>(null);
  const [pedido, setPedido] = useState<{ ativo: boolean; ancora: HTMLElement | null } | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  const { gravacao, gravar } = useGravacao(recusa);
  const ligado = venda.estado === "vendendo";
  const parcial = t("cardapio.casa.sabores.grade.emAlgumas", { vendendo: venda.vendendo, listas: venda.listas });
  const rotulos = { ...base, pausado: venda.estado === "parcial" ? parcial : base.pausado };

  /* A recusa vai para a linha (e sai dela quando some ou a chave desmonta). */
  const avisar = useRef(aoErro);
  avisar.current = aoErro;
  const mensagem = gravacao?.estado === "erro" ? (gravacao.mensagem ?? naoSalvo) : null;
  useEffect(() => {
    avisar.current?.(mensagem);
  }, [mensagem]);
  useEffect(() => () => avisar.current?.(null), []);

  if (!editar) {
    return (
      <td className="cda-sab-venda">
        <span className={ligado ? "cda-sab-venda__leitura" : "cda-sab-venda__leitura is-off"}>{ligado ? base.vendendo : rotulos.pausado}</span>
      </td>
    );
  }

  const fechar = () => {
    setPedido(null);
    devolverFoco(ancora.current);
  };
  const aplicar = (alvo: typeof celulas, ativo: boolean) => {
    fechar();
    void gravar(async () => {
      const saida = await acoes.mudarVenda(alvo, linha.name, ativo);
      if (!saida) return true;
      setRecusa(saida.recusados ? saida.motivo : null);
      return saida.recusados === 0;
    });
  };

  const ativo = pedido?.ativo ?? false;
  const daPergunta = celulas.filter(({ opcao }) => opcao.isActive !== ativo);
  const curto = nomeCurto(linha.name);
  const pergunta = ativo ? t("cardapio.casa.sabores.pausar.voltar", { sabor: curto }) : t("cardapio.casa.sabores.pausar.pergunta", { sabor: curto });
  return (
    <td className="cda-sab-venda">
      <span ref={ancora} className="cda-sab-venda__chave" data-inv="5.pausar I8 K5">
        <ChaveDeVenda
          nome={linha.name}
          ligado={ligado}
          modo="lista"
          gravacao={gravacao}
          rotulos={rotulos}
          aoTrocar={(novo) => {
            if (celulas.length <= 1) aplicar(celulas, novo);
            else setPedido({ ativo: novo, ancora: ancora.current });
          }}
        />
      </span>
      <PainelPreso ancora={pedido?.ancora ?? null} aberto={pedido !== null} aoFechar={fechar} rotulo={pergunta}>
        <p className="cda-sab-painel__titulo" aria-hidden="true">
          {pergunta}
        </p>
        <ItemDoPainel escolhido={false} aoEscolher={() => aplicar(celulas, ativo)}>
          {t("cardapio.casa.sabores.pausar.todas", { count: celulas.length })}
        </ItemDoPainel>
        {daPergunta.map(({ coluna, opcao }) => (
          <ItemDoPainel key={opcao.id} escolhido={false} aoEscolher={() => aplicar([{ coluna, opcao }], ativo)}>
            {coluna.genero === "a"
              ? t("cardapio.casa.sabores.pausar.soNaA", { lista: coluna.rotulo })
              : t("cardapio.casa.sabores.pausar.soNoO", { lista: coluna.rotulo })}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </td>
  );
}
