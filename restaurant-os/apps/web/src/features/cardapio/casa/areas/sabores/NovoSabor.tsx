import { useEffect, useState, type KeyboardEvent } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { moneyParts, parseMoneyTyped } from "../../../model/dinheiro";
import { joinList } from "../../../model/texto";
import { nomeCurto } from "../../coluna/alcance";
import { IrPara } from "../../pecas/IrPara";
import { useErroDoDinheiro } from "./erro-do-dinheiro";
import { CAMPO_DO_NOME_NOVO, campoDoPrecoNovo, depoisDeDesenhar } from "./foco";
import { listasComOSabor, type ColunaDaGrade } from "./grade";
import { useAcoesDosSabores } from "./use-sabores";
import "./sabores.css";

/*
 * O NOVO SABOR (conceito 4.4): a linha de criacao tracejada no topo da grade,
 * com "Nome do sabor" e um preco por lista.
 *   - Enter (ou "Criar") cria o sabor so nas listas com preco, e a linha fica
 *     aberta para o proximo (o nome volta ao foco, a frase diz o que criou);
 *   - zero e recusado; nome de 2 a 120 letras;
 *   - nome que ja existe: "Calabresa ja existe em 3 listas - Ir ate ela"
 *     (abre a linha dela). Nao e trava: o sabor que falta numa lista se cria
 *     pela celula vazia dela.
 * A frase (a ajuda, o "ja existe", o que criou e as recusas, com a frase do
 * servidor) mora na linha de baixo, na largura da grade: na coluna SABOR (200
 * a 1366) ela passaria de 2 linhas. A borda tracejada fecha embaixo dela.
 * Os retornos no lugar dizem o nome curto do sabor (`nomeCurto`).
 * Os campos daqui nao gravam sozinhos (e uma criacao): sao o controle da casa
 * (`cdf-ctl`), no tamanho da celula.
 * Comentario sem acento (catraca de i18n).
 */

export type NovoSaborProps = {
  colunas: readonly ColunaDaGrade[];
  /** Colunas a mais na linha (as dos tamanhos calculados), vazias. */
  vazias: number;
  /** Quantas colunas a grade tem (a linha da frase cobre todas). */
  largura: number;
  aoIrAte: (nome: string) => void;
  /** O nome que chegou de "Criar como sabor" (Produtos): a linha nasce com ele. */
  nomeInicial?: string | null;
  /** Avisa que a linha pegou o nome que chegou (quem guarda o esquece: remontar nao o traz de novo). */
  aoUsarNome?: () => void;
};

type Frase = { tipo: "ok" | "erro"; texto: string } | null;

const ID_DA_FRASE = "cda-sab-novo-frase";

export function NovoSabor({ colunas, vazias, largura, aoIrAte, nomeInicial, aoUsarNome }: NovoSaborProps) {
  const { t, i18n } = useTranslation();
  const acoes = useAcoesDosSabores();
  const erroDe = useErroDoDinheiro();
  const [nome, setNome] = useState(nomeInicial ?? "");
  useEffect(() => {
    if (nomeInicial) aoUsarNome?.();
  }, [nomeInicial, aoUsarNome]);
  const [precos, setPrecos] = useState<Readonly<Record<string, string>>>({});
  const [frase, setFrase] = useState<Frase>(null);
  const [criando, setCriando] = useState(false);
  const simbolo = moneyParts(0).symbol;
  const existe = nome.trim().length >= 2 ? listasComOSabor(nome, colunas) : [];

  const criar = async () => {
    if (criando) return;
    const limpo = nome.replace(/\s+/g, " ").trim();
    if (limpo.length < 2) {
      setFrase({ tipo: "erro", texto: t("cardapio.casa.sabores.novo.nomeVazio") });
      return;
    }
    const pedidos: { coluna: ColunaDaGrade; centavos: number }[] = [];
    for (const coluna of colunas) {
      const texto = precos[coluna.id]?.trim() ?? "";
      if (!texto) continue;
      const lido = parseMoneyTyped(texto);
      if (!lido.ok) {
        setFrase({ tipo: "erro", texto: t("cardapio.casa.sabores.novo.erroNaLista", { lista: coluna.rotulo, erro: erroDe(lido.code) }) });
        return;
      }
      if (lido.cents <= 0) {
        setFrase({ tipo: "erro", texto: t("cardapio.casa.sabores.novo.erroNaLista", { lista: coluna.rotulo, erro: erroDe("ZERO") }) });
        return;
      }
      pedidos.push({ coluna, centavos: lido.cents });
    }
    if (!pedidos.length) {
      setFrase({ tipo: "erro", texto: t("cardapio.casa.sabores.novo.semPreco") });
      return;
    }
    setCriando(true);
    try {
      const saidas = await Promise.all(pedidos.map(({ coluna, centavos }) => acoes.criarNaLista(coluna, limpo, centavos).then((saida) => ({ coluna, saida }))));
      const feitas = saidas.filter(({ saida }) => saida.ok);
      const falhas = saidas.filter(({ saida }) => !saida.ok);
      if (falhas.length) {
        const motivo = falhas.map(({ saida }) => (saida.ok ? "" : saida.error)).find(Boolean) ?? "";
        setFrase({
          tipo: "erro",
          texto: t("cardapio.casa.sabores.novo.falhou", { sabor: nomeCurto(limpo), listas: joinList(i18n.language, falhas.map(({ coluna }) => coluna.rotulo)), motivo }),
        });
        setPrecos((antes) => Object.fromEntries(Object.entries(antes).filter(([id]) => falhas.some(({ coluna }) => coluna.id === id))));
        return;
      }
      setFrase({ tipo: "ok", texto: t("cardapio.casa.sabores.novo.criou", { sabor: nomeCurto(limpo), count: feitas.length }) });
      setNome("");
      setPrecos({});
      depoisDeDesenhar(() => document.querySelector<HTMLInputElement>(`[data-campo="${CAMPO_DO_NOME_NOVO}"]`)?.focus());
    } finally {
      setCriando(false);
    }
  };

  const aoTeclar = (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      void criar();
    } else if (evento.key === "Escape") {
      setNome("");
      setPrecos({});
      setFrase(null);
    }
  };

  return (
    <>
      <tr className="cda-sab-novo" data-inv="5.novo I7">
        <th scope="row" className="cda-sab-sabor cda-sab-novo__sabor">
          <span className="cda-sab-novo__nome">
            <Plus className="cda-sab-novo__mais" size={16} aria-hidden="true" />
            <span className="cdf-ctl cda-sab-novo__campo">
              <input
                type="text"
                value={nome}
                maxLength={120}
                placeholder={t("cardapio.casa.sabores.novo.nome")}
                aria-label={t("cardapio.casa.sabores.novo.nome")}
                aria-describedby={ID_DA_FRASE}
                data-campo={CAMPO_DO_NOME_NOVO}
                data-inv="I7.limite"
                autoComplete="off"
                onChange={(evento) => {
                  setNome(evento.target.value);
                  if (frase?.tipo === "erro") setFrase(null);
                }}
                onKeyDown={aoTeclar}
              />
            </span>
          </span>
        </th>
        {colunas.map((coluna) => (
          <td key={coluna.id} className="cda-sab-celula cda-sab-celula--vazia cda-sab-novo__preco">
            <span className="cdf-ctl cdf-ctl--mono cdf-ctl--pre cdf-ctl--compacto">
              <span className="cdf-ctl__pre" aria-hidden="true">
                {simbolo}
              </span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={precos[coluna.id] ?? ""}
                placeholder={t("cardapio.casa.sabores.grade.maisPreco")}
                aria-label={t("cardapio.casa.sabores.novo.precoEm", { lista: coluna.rotulo })}
                aria-describedby={ID_DA_FRASE}
                data-campo={campoDoPrecoNovo(coluna.id)}
                onChange={(evento) => {
                  const valor = evento.target.value;
                  setPrecos((antes) => ({ ...antes, [coluna.id]: valor }));
                }}
                onKeyDown={aoTeclar}
              />
            </span>
          </td>
        ))}
        {Array.from({ length: vazias }, (_vazio, indice) => (
          <td key={`vazia-${indice}`} className="cda-sab-celula" />
        ))}
        <td className="cda-sab-venda">
          <Button variant="secondary" aria-busy={criando || undefined} onClick={() => void criar()}>
            {t("cardapio.casa.sabores.novo.criar")}
          </Button>
        </td>
      </tr>
      <tr className="cda-sab-novo">
        <td colSpan={largura} className="cda-sab-novo__pe">
          <span className="cda-sab-novo__frase" id={ID_DA_FRASE} aria-live="polite">
            {existe.length ? (
              <span className="cda-sab-novo__existe">
                {t("cardapio.casa.sabores.novo.jaExiste", { sabor: nomeCurto(nome), count: existe.length })}
                <span className="cda-sab-novo__ir" data-inv="I7.ja-existe">
                  <IrPara
                    rotulo={t("cardapio.casa.sabores.novo.irAteEla")}
                    aoIr={() => {
                      /* Vai editar o sabor que ja existe: a linha de criacao volta vazia. */
                      aoIrAte(nome);
                      setNome("");
                      setPrecos({});
                      setFrase(null);
                    }}
                  />
                </span>
              </span>
            ) : frase ? (
              <span className={frase.tipo === "erro" ? "cda-sab-novo__erro" : "cda-sab-novo__ok"} role={frase.tipo === "erro" ? "alert" : undefined}>
                {frase.texto}
              </span>
            ) : (
              <span className="cda-sab-novo__ajuda">{t("cardapio.casa.sabores.novo.ajuda")}</span>
            )}
          </span>
        </td>
      </tr>
    </>
  );
}
