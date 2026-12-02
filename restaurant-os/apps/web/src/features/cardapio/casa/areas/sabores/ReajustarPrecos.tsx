import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { Toggle } from "../../../../../ui/components/Toggle";
import { formatTime } from "../../../../../ui/formatters";
import { formatMoney, moneyParts } from "../../../model/dinheiro";
import type { ReajusteMode } from "../../../model/reajuste";
import { CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { useTextosDoDesfazer } from "../../use-gravacao";
import type { ColunaDaGrade, LinhaDaGrade } from "./grade";
import { exemplosDoReajuste, faixaDoImpacto, ligadasNoProporcional, listasDoReajuste, planoDoReajuste, type ModoDoReajuste } from "./reajuste-da-grade";
import { useAcoesDosSabores } from "./use-sabores";
import "./sabores.css";

/*
 * "REAJUSTAR PRECOS" (conceito 4.4): a regua no lugar, embaixo da barra.
 *   - "Em quais listas:", uma chave por lista. Abre com a lista da coluna em
 *     foco ligada ("So a Pequena. Ligue outras se quiser."); sem coluna em
 *     foco, com todas ("Nas 3 listas. Desligue as que nao quiser.");
 *   - [Subir ou baixar | Mesmo preco | Proporcional a Grande] e [% | R$], com
 *     "Subir ou baixar" e "%" marcados; o valor comeca vazio e "Terminar em
 *     ,90" desligado; em "Proporcional", a linha "Pequena = [65] % da Grande"
 *     de cada lista ligada (a Grande e a base e nao muda; se so ela estava
 *     ligada, as outras ligam ao escolher o modo);
 *   - o impacto ("54 precos vao mudar na Pequena: de ... para ...") e dois
 *     exemplos reais (o mais barato e o mais caro);
 *   - "Aplicar nos 54" e o dourado (o lider da area recua para tonal).
 * A trava: "Assim o sabor Calabresa ficaria sem preco. Escolha um valor
 * menor." Depois de aplicar, "Mudou 54 precos. - Desfazer" (um lote so, um
 * Desfazer) e as celulas acendem em fila de 36 ms, teto no oitavo. Enquanto a
 * regua esta aberta, o celular mostra os precos novos ("Previa - ainda nao
 * salvo"), e a previa sai ao aplicar ou fechar.
 * Comentario sem acento (catraca de i18n).
 */

export type ReajustarPrecosProps = {
  colunas: readonly ColunaDaGrade[];
  /** As linhas que o reajuste alcanca (todas da familia, ou as marcadas). */
  linhas: readonly LinhaDaGrade[];
  /** A lista da celula em foco quando a regua abriu (ou null). */
  colunaEmFoco: string | null;
  aoFechar: () => void;
  /** As celulas que mudaram, na ordem da fila que acende. */
  aoAplicar: (acesas: ReadonlyMap<string, number>) => void;
};

const CHAVE_DO_HISTORICO = "cardapio.casa.sabores.historico.reajuste";

export function ReajustarPrecos({ colunas, linhas, colunaEmFoco, aoFechar, aoAplicar }: ReajustarPrecosProps) {
  const { t } = useTranslation();
  const { coluna, historico } = useCasa();
  const acoes = useAcoesDosSabores();
  const textosDoDesfazer = useTextosDoDesfazer();
  const referencia = colunas[0] ?? null;
  const [ligadas, setLigadas] = useState<ReadonlySet<string>>(() =>
    colunaEmFoco && colunas.some((item) => item.id === colunaEmFoco) ? new Set([colunaEmFoco]) : new Set(colunas.map((item) => item.id)),
  );
  const [modo, setModo] = useState<ModoDoReajuste>("subir");
  const [unidade, setUnidade] = useState<ReajusteMode>("pct");
  const [valor, setValor] = useState("");
  const [noventa, setNoventa] = useState(false);
  const [proporcoes, setProporcoes] = useState<Readonly<Record<string, string>>>({});
  const [aplicando, setAplicando] = useState(false);
  const [feito, setFeito] = useState<{ desde: number; recusados: number; motivo: string | null } | null>(null);

  const plano = useMemo(
    () => planoDoReajuste({ linhas, colunas, ligadas, referencia, pedido: { modo, unidade, valor, noventa, proporcoes } }),
    [linhas, colunas, ligadas, referencia, modo, unidade, valor, noventa, proporcoes],
  );

  /* A previa no celular: os precos novos enquanto a regua esta aberta e o plano
     vale. Grava so quando o CONTEUDO do plano muda (a assinatura): o plano
     nasce de novo a cada lista de linhas, e gravar a previa redesenha a casa,
     que redesenharia a regua, que gravaria de novo, sem fim. */
  const { setPrevia } = coluna;
  const valido = plano.erro === null && plano.zeradas.length === 0 && plano.mudam.length > 0;
  const assinatura = valido ? plano.mudam.map((linha) => `${linha.opcao.id}:${linha.depois}`).join("|") : "";
  const planoAgora = useRef(plano);
  planoAgora.current = plano;
  useEffect(() => {
    setPrevia(assinatura ? { origem: "reajuste", opcoes: new Map(planoAgora.current.mudam.map((linha) => [linha.opcao.id, linha.depois])) } : null);
  }, [assinatura, setPrevia]);
  const limparPrevia = useRef(setPrevia);
  limparPrevia.current = setPrevia;
  useEffect(() => () => limparPrevia.current(null), []);

  const listasLigadas = colunas.filter((item) => ligadas.has(item.id));
  const fraseDasListas =
    listasLigadas.length === 0
      ? t("cardapio.casa.sabores.reajuste.nenhuma")
      : listasLigadas.length === 1
        ? listasLigadas[0].genero === "a"
          ? t("cardapio.casa.sabores.reajuste.soUmaA", { lista: listasLigadas[0].rotulo })
          : t("cardapio.casa.sabores.reajuste.soUmO", { lista: listasLigadas[0].rotulo })
        : listasLigadas.length === colunas.length
          ? t("cardapio.casa.sabores.reajuste.todas", { count: colunas.length })
          : t("cardapio.casa.sabores.reajuste.algumas", { count: listasLigadas.length });
  /* As listas que mudam de verdade: em "Proporcional", a Grande (a base) fica de fora da frase do impacto. */
  const alvos = listasDoReajuste(colunas, ligadas, modo, referencia);
  const onde =
    alvos.length === 1
      ? alvos[0].genero === "a"
        ? t("cardapio.casa.sabores.reajuste.ondeA", { lista: alvos[0].rotulo })
        : t("cardapio.casa.sabores.reajuste.ondeO", { lista: alvos[0].rotulo })
      : t("cardapio.casa.sabores.reajuste.ondeVarias", { count: alvos.length });
  const faixa = faixaDoImpacto(plano.mudam);
  const exemplos = exemplosDoReajuste(plano.mudam);
  const proporcional = referencia
    ? referencia.genero === "a"
      ? t("cardapio.casa.sabores.reajuste.proporcionalA", { lista: referencia.rotulo })
      : t("cardapio.casa.sabores.reajuste.proporcionalO", { lista: referencia.rotulo })
    : "";
  const escolherModo = (novo: ModoDoReajuste) => {
    setModo(novo);
    if (novo === "proporcional") setLigadas((antes) => ligadasNoProporcional(colunas, antes, referencia));
  };

  const mensagem = plano.zeradas.length
    ? { tipo: "trava" as const, texto: t("cardapio.casa.sabores.reajuste.trava", { sabor: nomeCurto(plano.zeradas[0].nome) }) }
    : plano.erro === "semValor"
      ? { tipo: "nota" as const, texto: t("cardapio.casa.sabores.reajuste.semValor") }
      : plano.erro === "valorInvalido"
        ? { tipo: "trava" as const, texto: t("cardapio.casa.comum.dinheiro.formato") }
        : !plano.mudam.length
          ? { tipo: "nota" as const, texto: t("cardapio.casa.sabores.reajuste.nada") }
          : faixa
            ? {
                tipo: "nota" as const,
                texto: t("cardapio.casa.sabores.reajuste.impacto", {
                  count: plano.mudam.length,
                  onde,
                  de: formatMoney(faixa.de),
                  ate: formatMoney(faixa.ate),
                  para: formatMoney(faixa.para),
                  paraAte: formatMoney(faixa.paraAte),
                }),
              }
            : null;

  const entradaFeita = feito ? (historico.entries.find((entrada) => entrada.id > feito.desde && entrada.catalog?.label.key === CHAVE_DO_HISTORICO) ?? null) : null;

  const aplicar = async () => {
    if (!valido || aplicando) return;
    const desde = historico.entries[0]?.id ?? 0;
    /* A fila acende na ordem da grade: linha a linha, da esquerda para a direita. */
    const linhaDaOpcao = new Map<string, number>();
    linhas.forEach((linha, indice) => {
      for (const opcao of Object.values(linha.cells)) linhaDaOpcao.set(opcao.id, indice);
    });
    const ordemDasColunas = new Map(colunas.map((item, indice) => [item.id, indice]));
    const fila = [...plano.mudam].sort(
      (a, b) =>
        (linhaDaOpcao.get(a.opcao.id) ?? 0) - (linhaDaOpcao.get(b.opcao.id) ?? 0) ||
        (ordemDasColunas.get(a.coluna.id) ?? 0) - (ordemDasColunas.get(b.coluna.id) ?? 0),
    );
    setAplicando(true);
    try {
      const saida = await acoes.reajustar(plano.mudam.map((linha) => ({ coluna: linha.coluna, opcao: linha.opcao, centavos: linha.depois })));
      if (!saida) return;
      const feitas = new Set(saida.done.map((item) => item.id));
      const acesas = new Map<string, number>();
      for (const linha of fila) if (feitas.has(linha.opcao.id)) acesas.set(linha.opcao.id, acesas.size);
      setFeito({ desde, recusados: saida.failed.length, motivo: saida.reason });
      setValor("");
      setProporcoes({});
      setPrevia(null);
      aoAplicar(acesas);
    } finally {
      setAplicando(false);
    }
  };

  return (
    <section className="cda-sab-reajuste" aria-labelledby="cda-sab-reajuste-titulo" data-inv="5.reajuste N.reajuste" data-simetria="livre">
      <h3 className="ros-sr-only cda-sab-oculto" id="cda-sab-reajuste-titulo">
        {t("cardapio.casa.sabores.reajuste.rotulo")}
      </h3>
      <div className="cda-sab-reajuste__linha">
        <span className="cda-sab-reajuste__rotulo">{t("cardapio.casa.sabores.reajuste.emQuais")}</span>
        {colunas.map((item) => (
          <span key={item.id} className="cda-sab-reajuste__lista">
            <Toggle
              checked={ligadas.has(item.id)}
              label={item.rotulo}
              onChange={(ligada) =>
                setLigadas((antes) => {
                  const proximas = new Set(antes);
                  if (ligada) proximas.add(item.id);
                  else proximas.delete(item.id);
                  return proximas;
                })
              }
            />
          </span>
        ))}
        <span className="cda-sab-reajuste__frase">{fraseDasListas}</span>
      </div>
      <div className="cda-sab-reajuste__linha">
        <CasaSegmentado<ModoDoReajuste>
          rotulo={t("cardapio.casa.sabores.reajuste.modo")}
          valor={modo}
          onEscolher={escolherModo}
          opcoes={[
            { valor: "subir", rotulo: t("cardapio.casa.sabores.reajuste.subir") },
            { valor: "mesmo", rotulo: t("cardapio.casa.sabores.reajuste.mesmo") },
            ...(colunas.length > 1 && referencia ? [{ valor: "proporcional" as const, rotulo: proporcional }] : []),
          ]}
        />
        {modo === "subir" ? (
          <CasaSegmentado<ReajusteMode>
            rotulo={t("cardapio.casa.sabores.reajuste.unidade")}
            valor={unidade}
            onEscolher={setUnidade}
            opcoes={[
              { valor: "pct", rotulo: t("cardapio.casa.sabores.reajuste.pct") },
              { valor: "abs", rotulo: moneyParts(0).symbol },
            ]}
          />
        ) : null}
        {/* O valor segue os segmentados na mesma linha (que quebra quando nao cabe): a grade precisa do lugar. */}
        {modo === "proporcional" ? (
          alvos.map((item) => (
            <label key={item.id} className="cda-sab-reajuste__proporcao">
              <span className="cda-sab-reajuste__rotulo">{t("cardapio.casa.sabores.reajuste.proporcaoAntes", { lista: item.rotulo })}</span>
              <span className="cdf-ctl cda-sab-reajuste__numero">
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={proporcoes[item.id] ?? ""}
                  aria-label={t("cardapio.casa.sabores.reajuste.proporcaoRotulo", { lista: item.rotulo, base: referencia?.rotulo ?? "" })}
                  onChange={(evento) => {
                    const texto = evento.target.value;
                    setProporcoes((antes) => ({ ...antes, [item.id]: texto }));
                  }}
                  onKeyDown={(evento) => {
                    if (evento.key === "Enter") {
                      evento.preventDefault();
                      void aplicar();
                    }
                  }}
                />
              </span>
              <span className="cda-sab-reajuste__rotulo">
                {referencia?.genero === "a"
                  ? t("cardapio.casa.sabores.reajuste.proporcaoDepoisA", { base: referencia.rotulo })
                  : t("cardapio.casa.sabores.reajuste.proporcaoDepoisO", { base: referencia?.rotulo ?? "" })}
              </span>
            </label>
          ))
        ) : (
          <label className="cda-sab-reajuste__valor">
            <span className="cda-sab-reajuste__rotulo">{t("cardapio.casa.sabores.reajuste.valor")}</span>
            <span className="cdf-ctl cda-sab-reajuste__numero">
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={valor}
                placeholder={t("cardapio.casa.sabores.reajuste.valorDica")}
                onChange={(evento) => setValor(evento.target.value)}
                onKeyDown={(evento) => {
                  if (evento.key === "Enter") {
                    evento.preventDefault();
                    void aplicar();
                  }
                }}
              />
            </span>
          </label>
        )}
        <span className="cda-sab-reajuste__noventa">
          <Toggle checked={noventa} label={t("cardapio.casa.sabores.reajuste.noventa")} onChange={setNoventa} />
        </span>
      </div>
      {mensagem ? (
        <p className={mensagem.tipo === "trava" ? "cda-sab-reajuste__trava" : "cda-sab-reajuste__impacto"} role={mensagem.tipo === "trava" ? "alert" : undefined} aria-live="polite">
          {mensagem.texto}
        </p>
      ) : null}
      {valido && exemplos.length ? (
        <ul className="cda-sab-reajuste__exemplos">
          {exemplos.map((linha) => (
            <li key={linha.opcao.id}>{t("cardapio.casa.sabores.reajuste.exemplo", { sabor: linha.nome, de: formatMoney(linha.antes), para: formatMoney(linha.depois) })}</li>
          ))}
        </ul>
      ) : null}
      <div className="cda-sab-reajuste__acoes">
        {feito && entradaFeita ? (
          <DesfazerNoLugar
            entrada={entradaFeita}
            hora={formatTime(new Date(entradaFeita.at))}
            textos={{ ...textosDoDesfazer, salvoAs: () => t("cardapio.casa.sabores.reajuste.mudou", { count: entradaFeita.catalog?.items.length ?? 0 }) }}
          />
        ) : null}
        {feito && feito.recusados ? (
          <span className="cda-sab-reajuste__trava" role="alert">
            {t("cardapio.casa.sabores.reajuste.falhou", { count: feito.recusados, motivo: feito.motivo ?? "" })}
          </span>
        ) : null}
        <Button
          variant="primary"
          state={aplicando ? "loading" : "idle"}
          aria-disabled={valido ? undefined : true}
          onClick={() => void aplicar()}
        >
          {plano.mudam.length ? t("cardapio.casa.sabores.reajuste.aplicar", { count: plano.mudam.length }) : t("cardapio.casa.sabores.reajuste.aplicarSo")}
        </Button>
        <Button variant="ghost" onClick={aoFechar}>
          {t("cardapio.casa.comum.fechar")}
        </Button>
      </div>
    </section>
  );
}
