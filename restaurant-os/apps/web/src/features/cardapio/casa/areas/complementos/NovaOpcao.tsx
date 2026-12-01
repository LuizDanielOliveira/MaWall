import { useId, useState, type KeyboardEvent } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { moneyParts, parseMoneyTyped } from "../../../model/dinheiro";
import { useCasa } from "../../casa-contexto";
import { LinhaDeCriacao } from "../../pecas/LinhaDeCriacao";
import "./complementos.css";

/*
 * "+ NOVA OPCAO" e "+ NOVO SABOR NESTA LISTA" (conceito 4.5 e 5.2): o botao
 * tracejado que abre a linha de criacao no lugar, com o nome e o preco. Enter
 * cria e a linha fica aberta para a proxima (o foco volta ao nome); Esc
 * fecha. Na opcao comum, o preco vazio e "Incluso"; no sabor, o preco e
 * obrigatorio (sabor nao sai de graca). A frase do que aconteceu fica no pe
 * da linha.
 * Comentario sem acento (catraca de i18n).
 */

export function NovaOpcao({ grupo, sabor = false, rotulo }: { grupo: ModifierGroup; sabor?: boolean; rotulo: string }) {
  const { t } = useTranslation();
  const { pagina } = useCasa();
  const id = useId();
  const [aberta, setAberta] = useState(false);
  const [nome, setNome] = useState("");
  const [preco, setPreco] = useState("");
  const [frase, setFrase] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [criando, setCriando] = useState(false);
  const simbolo = moneyParts(0).symbol;

  const criar = async () => {
    if (criando) return;
    const limpo = nome.replace(/\s+/g, " ").trim();
    if (!limpo) {
      setFrase({ tipo: "erro", texto: t("cardapio.casa.complementos.opcoes.nomeVazio") });
      return;
    }
    let centavos = 0;
    if (preco.trim()) {
      const lido = parseMoneyTyped(preco);
      if (!lido.ok) {
        setFrase({ tipo: "erro", texto: t("cardapio.casa.comum.dinheiro.formato") });
        return;
      }
      centavos = lido.cents;
    }
    if (sabor && centavos <= 0) {
      setFrase({ tipo: "erro", texto: t("cardapio.casa.comum.dinheiro.zero") });
      return;
    }
    setCriando(true);
    try {
      const saida = await pagina.addOption(grupo, limpo, centavos, sabor);
      if (!saida.ok) {
        setFrase({ tipo: "erro", texto: saida.error || t("cardapio.casa.comum.gravacao.naoSalvo") });
        return;
      }
      setFrase({ tipo: "ok", texto: t("cardapio.casa.complementos.opcoes.criou", { nome: limpo }) });
      setNome("");
      setPreco("");
      window.requestAnimationFrame(() => document.getElementById(`${id}-nome`)?.focus());
    } finally {
      setCriando(false);
    }
  };
  const aoTeclar = (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      void criar();
    } else if (evento.key === "Escape") {
      setAberta(false);
      setFrase(null);
    }
  };

  if (!aberta) {
    return (
      <button type="button" className="cda-com-nova" data-inv="4.opcao N.opcao-no-produto" onClick={() => setAberta(true)}>
        <Plus size={16} aria-hidden="true" />
        <span>{rotulo}</span>
      </button>
    );
  }
  return (
    <LinhaDeCriacao aberta rodape={frase ? <span className={frase.tipo === "erro" ? "cda-com-nova__erro" : undefined}>{frase.texto}</span> : null}>
      <span className="cdf-ctl cda-com-nova__nome">
        <input
          id={`${id}-nome`}
          type="text"
          value={nome}
          maxLength={120}
          autoFocus
          autoComplete="off"
          placeholder={sabor ? t("cardapio.casa.complementos.bloco.novoSaborNome") : t("cardapio.casa.complementos.opcoes.novaNome")}
          aria-label={sabor ? t("cardapio.casa.complementos.bloco.novoSaborNome") : t("cardapio.casa.complementos.opcoes.novaNome")}
          onChange={(evento) => setNome(evento.target.value)}
          onKeyDown={aoTeclar}
        />
      </span>
      <span className="cdf-ctl cdf-ctl--mono cdf-ctl--pre cdf-ctl--compacto cda-com-nova__preco">
        <span className="cdf-ctl__pre" aria-hidden="true">
          {simbolo}
        </span>
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={preco}
          placeholder={sabor ? undefined : t("cardapio.casa.complementos.opcoes.incluso")}
          aria-label={sabor ? t("cardapio.casa.complementos.bloco.novoSaborPreco") : t("cardapio.casa.complementos.opcoes.novaPreco")}
          onChange={(evento) => setPreco(evento.target.value)}
          onKeyDown={aoTeclar}
        />
      </span>
      <Button variant="secondary" state={criando ? "loading" : "idle"} onClick={() => void criar()}>
        {t("cardapio.casa.complementos.opcoes.criar")}
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          setAberta(false);
          setFrase(null);
        }}
      >
        {t("cardapio.casa.comum.fechar")}
      </Button>
    </LinhaDeCriacao>
  );
}
