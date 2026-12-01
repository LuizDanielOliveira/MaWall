import { Fragment, useState } from "react";
import { EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
/* Cada peca pelo arquivo dela, nunca pelo indice (pecas/index.ts): o indice
   reexporta as 24 pecas (com o CSS delas) e puxaria todas para a abertura da casa. */
import { ItemDoPainel, PainelPreso } from "../pecas/PainelPreso";
import { ROTULO_DO_VER_SE_CHEGOU, SEPARADOR_DO_ALCANCE, type Alcance, type NotaDoLugar } from "./alcance";

/*
 * A LINHA DE ALCANCE (conceito 3.4 e 4.9): embaixo da faixa "Quem recebe", em
 * 12/600 soft (M), em ate 2 linhas, com 2lh (33,6) guardado (nada pula). Depois
 * de uma gravacao, a frase da tabela de alcance: comeca pelo nome, fica ate a
 * proxima gravacao e vai para o leitor de tela (`aria-live`). "Enviado" nunca
 * vira "confirmado": o "Ver se chegou >" e o "ir" da casa (fica no Cardapio)
 * e abre a pagina da conexao no resultado da ultima publicacao desta visita,
 * ou em "Sem confirmacao" (`aoVerSeChegou`, que a coluna liga ao
 * `irAoResultado` de casa-rota.ts); a caixa de 44 a folha devolve a linha:
 * nada cresce. O atalho so vai onde cabe (`comAtalho`: a coluna larga e a
 * folha de 416); na coluna de 340 e no celular a linha vai sem ele (regra das
 * 2 linhas).
 * O texto e o de `textoDoAlcance` (alcance.ts), escrito aqui com o atalho no
 * fim; o teste da coluna monta esta linha e compara as duas.
 * Sem mudanca nesta visita, a nota do lugar (uma por vez) ou nada; enquanto a
 * regua do lote esta aberta, o selo da previa. "Trocar" abre o painel preso
 * ao botao: a loja que o celular mostra ("Todas as marcas", sem trocar a
 * lente) ou o produto que usa o grupo (Complementos).
 * `data-alcance` e o que as reguas `__alcance` e `__colunaAlcance` da bancada
 * leem.
 * Comentario sem acento (catraca de i18n).
 */

const SEPARADOR = SEPARADOR_DO_ALCANCE;

const TEXTO_DA_NOTA = {
  custo: "cardapio.casa.coluna.notas.custo",
  pizza: "cardapio.casa.coluna.notas.pizza",
  semMarcas: "cardapio.casa.coluna.notas.semMarcas",
  mostrandoEm: "cardapio.casa.coluna.notas.mostrandoEm",
  mostrandoLoja: "cardapio.casa.coluna.notas.mostrandoLoja",
  trocar: "cardapio.casa.coluna.notas.trocar",
  qualLoja: "cardapio.casa.coluna.notas.qualLoja",
  qualProduto: "cardapio.casa.coluna.notas.qualProduto",
} as const;

export type OpcaoDeTroca = { id: string; nome: string };

/** O "Ver se chegou >" no fim da frase: o "ir" da casa, na letra e na caixa do "Trocar". */
function VerSeChegou({ conexao, rotulo, aoIr }: { conexao: string; rotulo: string; aoIr: (conexao: string) => void }) {
  return (
    <button type="button" className="cdm-alcance__ir" data-ir="" onClick={() => aoIr(conexao)}>
      {rotulo}
    </button>
  );
}

export function LinhaDeAlcance({
  alcance,
  nota,
  acender,
  opcoes,
  atual,
  aoTrocar,
  aoVerSeChegou,
  comAtalho = true,
}: {
  alcance: Alcance | null;
  nota: NotaDoLugar | null;
  /** Muda a cada gravacao aceita: a frase entra de novo (0 ao montar, sem movimento). */
  acender: number;
  /** O que o "Trocar" oferece (as lojas, ou os produtos que usam o grupo). */
  opcoes: readonly OpcaoDeTroca[];
  atual: string | null;
  aoTrocar: (id: string) => void;
  /** O "Ver se chegou >": leva a pagina da conexao (o publicId da frase). */
  aoVerSeChegou: (conexao: string) => void;
  /** O "Ver se chegou" no fim da frase: so onde cabe nas 2 linhas. */
  comAtalho?: boolean;
}) {
  const { t } = useTranslation();
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const [aberto, setAberto] = useState(false);
  const previa = nota?.tipo === "previa";
  const frase = !previa ? alcance : null;

  let conteudoDaNota = null;
  if (!frase && nota) {
    if (nota.tipo === "previa") {
      conteudoDaNota = <span className="cdm-alcance__previa">{t("cardapio.casa.coluna.previa")}</span>;
    } else if (nota.tipo === "custo") {
      conteudoDaNota = (
        <>
          <EyeOff className="cdm-alcance__olho" size={16} aria-hidden="true" />
          {t(TEXTO_DA_NOTA.custo)}
        </>
      );
    } else if (nota.tipo === "complementos" || nota.tipo === "todas") {
      const texto = nota.tipo === "todas" ? t(TEXTO_DA_NOTA.mostrandoLoja, { loja: nota.loja }) : t(TEXTO_DA_NOTA.mostrandoEm, { produto: nota.nome });
      const rotulo = nota.tipo === "todas" ? t(TEXTO_DA_NOTA.qualLoja) : t(TEXTO_DA_NOTA.qualProduto);
      conteudoDaNota = (
        <>
          {texto}
          {opcoes.length > 1 ? (
            <>
              {" "}
              {t(SEPARADOR)}{" "}
              <button
                ref={setAncora}
                type="button"
                className="cdm-alcance__trocar"
                data-ir=""
                aria-haspopup="menu"
                aria-expanded={aberto}
                onClick={() => setAberto((antes) => !antes)}
              >
                {t(TEXTO_DA_NOTA.trocar)}
              </button>
              <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => setAberto(false)} rotulo={rotulo}>
                {opcoes.map((opcao) => (
                  <ItemDoPainel
                    key={opcao.id}
                    escolhido={opcao.id === atual}
                    aoEscolher={() => {
                      setAberto(false);
                      ancora?.focus();
                      aoTrocar(opcao.id);
                    }}
                  >
                    {opcao.nome}
                  </ItemDoPainel>
                ))}
              </PainelPreso>
            </>
          ) : null}
        </>
      );
    } else {
      conteudoDaNota = t(nota.tipo === "pizza" ? TEXTO_DA_NOTA.pizza : TEXTO_DA_NOTA.semMarcas);
    }
  }

  return (
    <div className="cdm-alcance" data-alcance="">
      <p className="cdm-alcance__vivo" aria-live="polite">
        {frase ? (
          <span key={acender} className="cdm-alcance__frase" data-entra={acender > 0 ? "" : undefined}>
            {t(frase.frase.key, frase.frase.params)}
            {frase.depois.map((parte, indice) => (
              <Fragment key={`${parte.key}-${indice}`}>
                {" "}
                {t(parte.key, parte.params)}
              </Fragment>
            ))}
            {frase.link && frase.conexao && comAtalho ? (
              <>
                {" "}
                {t(SEPARADOR)}{" "}
                <VerSeChegou conexao={frase.conexao} rotulo={t(ROTULO_DO_VER_SE_CHEGOU)} aoIr={aoVerSeChegou} />
              </>
            ) : null}
          </span>
        ) : null}
      </p>
      {conteudoDaNota ? <p className={nota?.tipo === "custo" ? "cdm-alcance__nota cdm-alcance__nota--custo" : "cdm-alcance__nota"}>{conteudoDaNota}</p> : null}
    </div>
  );
}
