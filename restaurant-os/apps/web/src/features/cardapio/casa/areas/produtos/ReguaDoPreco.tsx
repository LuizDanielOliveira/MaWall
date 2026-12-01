import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { Toggle } from "../../../../../ui/components/Toggle";
import { formatMoney, moneyParts, parseMoneyTyped } from "../../../model/dinheiro";
import { CasaSegmentado } from "../../casa-campos";
import { nomeCurto } from "../../coluna/alcance";
import { lerRegua, type JeitoDaRegua, type Regua, type UnidadeDaRegua } from "./regua";
import { chaveDoErroDoDinheiro } from "./textos";
import type { Lote } from "./use-lote";

/*
 * A REGUA DO PRECO DO LOTE (conceito 4.2, "Mudar preco"): abre embaixo da
 * barra do lote e empurra a lista. Os segmentados [Mesmo preco | Subir ou
 * baixar] e [% | R$], o campo vazio (nunca comeca com 10) e "Terminar em ,90".
 * Cada linha marcada mostra o antes e o depois no lugar do campo, e o celular
 * leva o selo de previa (a previa mora no lote, `useLote`). Antes de aplicar,
 * a linha do que vai mudar; "Aplicar nos 3" e o dourado (o "Novo produto"
 * recua para tonal). Quem zeraria trava o "Aplicar"; o produto montado e o sem
 * preco ficam de fora, ditos.
 * Comentario sem acento (catraca de i18n).
 */

export type ReguaDoPrecoProps = {
  lote: Lote;
};

export function ReguaDoPreco({ lote }: ReguaDoPrecoProps) {
  const { t } = useTranslation();
  const id = useId();
  const regua = lote.regua;
  const campo = useRef<HTMLInputElement | null>(null);
  const [aplicando, setAplicando] = useState(false);
  useEffect(() => {
    campo.current?.focus();
  }, []);
  if (!regua) return null;
  const mudar = (parcial: Partial<Regua>) => lote.setRegua({ ...regua, ...parcial });
  const leitura = lerRegua(regua);
  const { previa } = lote;
  const montados = previa.deFora.filter((item) => item.montado).length;
  const semPreco = previa.deFora.length - montados;

  const linhas: { texto: string; tom: "suave" | "erro" }[] = [];
  if (leitura.tipo === "vazia") {
    linhas.push({
      texto:
        regua.jeito === "mudar"
          ? t("cardapio.casa.produtos.regua.dicaMudar")
          : t("cardapio.casa.produtos.regua.dicaMesmo", { count: lote.fatosMarcados.length }),
      tom: "suave",
    });
  } else if (leitura.tipo === "invalida") {
    const lido = regua.jeito === "mesmo" ? parseMoneyTyped(regua.valor) : null;
    linhas.push({
      texto: lido && !lido.ok ? t(chaveDoErroDoDinheiro(lido.code)) : t("cardapio.casa.produtos.regua.invalido"),
      tom: "erro",
    });
  } else if (leitura.tipo === "zero") {
    linhas.push({ texto: t("cardapio.casa.comum.dinheiro.zero"), tom: "erro" });
  } else {
    const faixa = previa.faixa;
    if (faixa) {
      const igual = faixa.deMin === faixa.deMax && faixa.paraMin === faixa.paraMax;
      linhas.push({
        texto: `${t(igual ? "cardapio.casa.produtos.regua.impactoIgual" : "cardapio.casa.produtos.regua.impacto", {
          count: previa.mudam.length,
          deMin: formatMoney(faixa.deMin),
          deMax: formatMoney(faixa.deMax),
          paraMin: formatMoney(faixa.paraMin),
          paraMax: formatMoney(faixa.paraMax),
        })} ${t("cardapio.casa.produtos.regua.canal")}`,
        tom: "suave",
      });
    } else if (!previa.zerados.length) {
      linhas.push({ texto: t("cardapio.casa.produtos.regua.nadaMuda"), tom: "suave" });
    }
    if (previa.zerados.length) {
      linhas.push({
        texto: t("cardapio.casa.produtos.regua.zeraria", { count: previa.zerados.length, nome: nomeCurto(previa.zerados[0]?.nome ?? "") }),
        tom: "erro",
      });
    }
  }
  if (montados) linhas.push({ texto: t("cardapio.casa.produtos.regua.deFora", { count: montados }), tom: "suave" });
  if (semPreco) linhas.push({ texto: t("cardapio.casa.produtos.regua.semPreco", { count: semPreco }), tom: "suave" });

  const podeAplicar = leitura.tipo === "ok" && previa.mudam.length > 0 && previa.zerados.length === 0;
  const aplicar = async () => {
    if (!podeAplicar || aplicando) return;
    const precos = previa.precos;
    const produtos = lote.fatosMarcados.filter((fato) => precos.has(fato.produto.id)).map((fato) => fato.produto);
    setAplicando(true);
    try {
      await lote.rodar("price", produtos, { valor: (produto) => precos.get(produto.id) ?? null });
      lote.setRegua(null);
    } finally {
      setAplicando(false);
    }
  };

  const prefixo = regua.jeito === "mesmo" || regua.unidade === "abs" ? moneyParts(0).symbol : null;
  return (
    <div className="cda-pro-regua" role="group" aria-labelledby={`${id}-titulo`} data-inv="B4 F6 B4.valor-invalido B4.preserva-canal">
      <span className="ros-sr-only" id={`${id}-titulo`}>
        {t("cardapio.casa.produtos.regua.rotulo")}
      </span>
      <div className="cda-pro-regua__controles">
        <CasaSegmentado<JeitoDaRegua>
          rotulo={t("cardapio.casa.produtos.regua.jeito")}
          opcoes={[
            { valor: "mesmo", rotulo: t("cardapio.casa.produtos.regua.mesmo") },
            { valor: "mudar", rotulo: t("cardapio.casa.produtos.regua.mudar") },
          ]}
          valor={regua.jeito}
          onEscolher={(jeito) => mudar({ jeito, valor: "" })}
        />
        {regua.jeito === "mudar" ? (
          <CasaSegmentado<UnidadeDaRegua>
            rotulo={t("cardapio.casa.produtos.regua.unidade")}
            opcoes={[
              { valor: "pct", rotulo: t("cardapio.casa.produtos.regua.pct") },
              { valor: "abs", rotulo: t("cardapio.casa.produtos.regua.abs") },
            ]}
            valor={regua.unidade}
            onEscolher={(unidade) => mudar({ unidade })}
          />
        ) : null}
        <span className={prefixo ? "cda-pro-regua__valor cdf-ctl cdf-ctl--mono cdf-ctl--pre" : "cda-pro-regua__valor cdf-ctl cdf-ctl--mono"}>
          {prefixo ? (
            <span className="cdf-ctl__pre" aria-hidden="true">
              {prefixo}
            </span>
          ) : null}
          <input
            ref={campo}
            type="text"
            inputMode={regua.jeito === "mesmo" ? "decimal" : "text"}
            autoComplete="off"
            value={regua.valor}
            aria-label={t("cardapio.casa.produtos.regua.valor")}
            aria-invalid={leitura.tipo === "invalida" || leitura.tipo === "zero" ? true : undefined}
            onChange={(evento) => mudar({ valor: evento.target.value })}
            onKeyDown={(evento) => {
              if (evento.key === "Enter") {
                evento.preventDefault();
                void aplicar();
              } else if (evento.key === "Escape") {
                evento.preventDefault();
                lote.setRegua(null);
              }
            }}
          />
        </span>
        {regua.jeito === "mudar" ? (
          <span className="cda-pro-regua__noventa">
            <Toggle checked={regua.noventa} label={t("cardapio.casa.produtos.regua.noventa")} onChange={(noventa) => mudar({ noventa })} />
          </span>
        ) : null}
        <span className="cda-pro-regua__acoes">
          <Button variant="primary" className="cda-pro-regua__aplicar" disabled={!podeAplicar && !aplicando} state={aplicando ? "loading" : "idle"} onClick={() => void aplicar()}>
            {previa.mudam.length ? t("cardapio.casa.produtos.regua.aplicar", { count: previa.mudam.length }) : t("cardapio.casa.produtos.regua.aplicarSo")}
          </Button>
          <Button variant="ghost" className="cda-pro-regua__fechar" onClick={() => lote.setRegua(null)}>
            {t("cardapio.casa.comum.fechar")}
          </Button>
        </span>
      </div>
      <div className="cda-pro-regua__impacto" aria-live="polite">
        {linhas.map((linha, indice) => (
          <p key={indice} className={linha.tom === "erro" ? "cda-pro-regua__linha cda-pro-regua__linha--erro" : "cda-pro-regua__linha"}>
            {linha.texto}
          </p>
        ))}
      </div>
    </div>
  );
}
