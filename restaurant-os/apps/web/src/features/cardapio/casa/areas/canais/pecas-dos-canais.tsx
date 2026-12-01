import { useEffect, useId, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { CircleAlert, Copy, RefreshCw } from "lucide-react";
import { Button } from "../../../../../ui/components/Button";
import "./canais.css";

/*
 * AS PECAS PEQUENAS DE CANAIS (conceito 4.8): o passo numerado (o circulo de 32
 * de "Sua loja online em 8 passos"), o campo que nao grava sozinho (o motivo,
 * a evidencia: a anatomia cdf- da casa, sem selo de gravacao, porque nada sai
 * dele ate o botao do passo), o codigo para copiar e colar, os numeros do
 * plano, a linha da recusa no lugar com "Tentar de novo" (44 de alvo sem
 * crescer a linha) e a escolha de duas opcoes. Nenhuma tem texto proprio:
 * tudo chega por prop, ja traduzido.
 * Comentario sem acento (catraca de i18n).
 */

export function Passo({ numero, titulo, children, campo }: { numero: number; titulo: string; children: ReactNode; campo?: string }) {
  const id = useId();
  return (
    <section className="cda-can-passo" aria-labelledby={id} data-campo={campo} data-simetria="propria">
      <header className="cda-can-passo__cabeca">
        <span className="cda-can-passo__numero" aria-hidden="true">
          {numero}
        </span>
        <h4 className="cda-can-passo__titulo" id={id}>
          {titulo}
        </h4>
      </header>
      <div className="cda-can-passo__corpo">{children}</div>
    </section>
  );
}

export type CampoLocalProps = {
  rotulo: string;
  valor: string;
  aoMudar: (valor: string) => void;
  max: number;
  /** Uma linha (o codigo colado) ou varias (o motivo, a evidencia). */
  linhas?: number;
  ajuda?: string;
  aviso?: string | null;
  /** O `data-campo` (o foco que chega e o que falta). */
  campo?: string;
  /** Mostra "36/500" ao lado do rotulo. */
  contador?: boolean;
  campoRef?: Ref<HTMLTextAreaElement>;
};

/**
 * O campo que so vale no botao do passo (o motivo da publicacao, a evidencia):
 * a anatomia do campo da casa (rotulo 14/700, controle de 44 com texto de 16,
 * ajuda 13) sem selo, porque nada e gravado ao sair dele.
 */
export function CampoLocal({ rotulo, valor, aoMudar, max, linhas = 3, ajuda, aviso, campo, contador = true, campoRef }: CampoLocalProps) {
  const id = useId();
  return (
    <div className="cdf-field">
      <div className="cdf-field__top">
        <label className="cdf-field__label" htmlFor={id}>
          {rotulo}
        </label>
        {contador ? (
          <span className="cdf-field__count" aria-hidden="true">
            {valor.length}/{max}
          </span>
        ) : null}
      </div>
      <span className="cdf-ctl">
        <textarea
          ref={campoRef}
          id={id}
          value={valor}
          rows={linhas}
          maxLength={max}
          className={linhas > 1 ? undefined : "cdf-ctl__one"}
          data-campo={campo}
          aria-describedby={ajuda ? `${id}-ajuda` : undefined}
          onChange={(evento) => aoMudar(linhas > 1 ? evento.target.value : evento.target.value.replace(/\n/g, ""))}
          onKeyDown={(evento) => {
            if (linhas === 1 && evento.key === "Enter") evento.preventDefault();
          }}
        />
      </span>
      {ajuda ? (
        <p className="cdf-field__hint" id={`${id}-ajuda`}>
          {ajuda}
        </p>
      ) : null}
      {aviso ? (
        <p className="cdf-field__warn" role="status">
          {aviso}
        </p>
      ) : null}
    </div>
  );
}

export type CodigoParaColarProps = {
  rotulo: string;
  codigo: string;
  valor: string;
  aoMudar: (valor: string) => void;
  ajuda: string;
  /** "O codigo nao confere..." (ja traduzido), mostrado enquanto o colado difere. */
  naoConfere: string;
  copiar: string;
  copiado: string;
  /** O nome acessivel do campo de colar. */
  rotuloDoCampo: string;
  campo?: string;
};

/**
 * "Codigo desta conexao": o codigo a vista (selecionavel), "Copiar" e o campo
 * para colar, com a ajuda e o aviso enquanto o colado nao confere. Copiar e
 * colar ainda e um gesto deliberado; datilografar 36 letras nao e seguranca.
 */
export function CodigoParaColar({ rotulo, codigo, valor, aoMudar, ajuda, naoConfere, copiar, copiado, rotuloDoCampo, campo }: CodigoParaColarProps) {
  const id = useId();
  const [copiou, setCopiou] = useState(false);
  useEffect(() => setCopiou(false), [codigo]);
  const colado = valor.trim();
  const difere = colado.length > 0 && colado !== codigo;
  return (
    <div className="cdf-field cda-can-codigo">
      <div className="cdf-field__top">
        <span className="cdf-field__label" id={`${id}-rotulo`}>
          {rotulo}
        </span>
      </div>
      <div className="cda-can-codigo__fonte">
        <code className="cda-can-codigo__valor">{codigo}</code>
        <Button
          variant="ghost"
          iconLeft={<Copy size={16} aria-hidden="true" />}
          onClick={() => {
            void navigator.clipboard
              ?.writeText(codigo)
              .then(() => setCopiou(true))
              .catch(() => {
                /* Sem permissao de copiar (http sem contexto seguro): o codigo continua selecionavel. */
              });
          }}
        >
          {copiou ? copiado : copiar}
        </Button>
      </div>
      <span className="cdf-ctl">
        <input
          id={id}
          type="text"
          value={valor}
          autoComplete="off"
          spellCheck={false}
          aria-label={rotuloDoCampo}
          aria-describedby={`${id}-ajuda`}
          aria-invalid={difere || undefined}
          data-campo={campo}
          onChange={(evento) => aoMudar(evento.target.value)}
        />
      </span>
      <p className="cdf-field__hint" id={`${id}-ajuda`}>
        {ajuda}
      </p>
      {difere ? (
        <p className="cdf-field__warn" role="status">
          {naoConfere}
        </p>
      ) : null}
    </div>
  );
}

/** Os numeros do plano: P (Hanken 16/700 tabular) com o rotulo do lado ("12 a criar"). */
export function NumerosDoPlano({ itens, rotulo }: { itens: readonly { id: string; n: number; texto: string }[]; rotulo: string }) {
  return (
    <ul className="cda-can-numeros" aria-label={rotulo}>
      {itens.map((item) => (
        <li key={item.id} className="cda-can-numeros__item">
          <b className="cda-can-numeros__n">{item.n}</b>
          <span className="cda-can-numeros__rotulo">{item.texto}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A recusa no lugar (conceito 4.11): a frase em R 12/700 de perigo, em ate duas
 * linhas, e "Tentar de novo" com 44 de alvo que nao cresce a linha.
 */
export function LinhaDaRecusa({ texto, tentar }: { texto: string | null; tentar?: { rotulo: string; aoTentar: () => void } | null }) {
  if (!texto) return null;
  return (
    <p className="cda-can-recusa" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span className="cda-can-recusa__texto">{texto}</span>
      {tentar ? (
        <button type="button" className="cdf-field__retry" onClick={tentar.aoTentar}>
          <RefreshCw size={16} aria-hidden="true" />
          {tentar.rotulo}
        </button>
      ) : null}
    </p>
  );
}

/**
 * O aviso de canal que nao e recusa (R 12/700 aviso forte): a identidade que
 * venceu, o plano velho, o preco zero. Nunca a falta de permissao: a frase de
 * so leitura e a nota neutra (conceito 4.0, o aviso e so para o que impede
 * vender; 4.11, "Canais so de leitura").
 */
export function LinhaDeAviso({ texto, papel = "status" }: { texto: string | null; papel?: "status" | "alert" }) {
  if (!texto) return null;
  return (
    <p className="cda-can-aviso" role={papel}>
      {texto}
    </p>
  );
}

/**
 * A nota do lugar (C 14/400 apagado): o que a parte faz, o que vale. `focavel`:
 * a chegada que pede a parte pode pousar o foco nela (o leitor de tela le o
 * que a parte diz), sem ela entrar no Tab. A nota e prosa: a altura e a do
 * texto (uma linha ou duas a 360), nunca a de uma irma. Por isso
 * `data-simetria="propria"`, a regra da regua (prato.js, `__simetria`): nao se
 * compara com as irmas, e o que esta dentro continua conferido.
 */
export function Nota({ children, focavel = false }: { children: ReactNode; focavel?: boolean }) {
  return (
    <p className="cda-can-nota" tabIndex={focavel ? -1 : undefined} data-simetria="propria">
      {children}
    </p>
  );
}

/**
 * Duas ou tres escolhas sem nenhuma marcada de saida ("Aplicada" ou "Nao
 * aplicada"): a pele do segmentado da casa (cdf-seg), com a primeira opcao no
 * Tab enquanto nada foi escolhido e as setas andando entre elas.
 */
export function EscolhaSemPadrao<T extends string>({
  rotulo,
  opcoes,
  valor,
  aoEscolher,
  campo,
}: {
  rotulo: string;
  opcoes: readonly { valor: T; rotulo: string }[];
  valor: T | null;
  aoEscolher: (valor: T) => void;
  campo?: string;
}) {
  const teclar = (evento: KeyboardEvent<HTMLDivElement>) => {
    const passo = evento.key === "ArrowRight" || evento.key === "ArrowDown" ? 1 : evento.key === "ArrowLeft" || evento.key === "ArrowUp" ? -1 : 0;
    if (!passo) return;
    const indice = Math.max(0, opcoes.findIndex((opcao) => opcao.valor === valor));
    const proxima = opcoes[(indice + passo + opcoes.length) % opcoes.length];
    if (!proxima) return;
    evento.preventDefault();
    aoEscolher(proxima.valor);
    evento.currentTarget.querySelectorAll<HTMLButtonElement>("button")[opcoes.indexOf(proxima)]?.focus();
  };
  return (
    <div className="cdf-seg" role="radiogroup" aria-label={rotulo} data-campo={campo} onKeyDown={teclar}>
      {opcoes.map((opcao, indice) => {
        const marcada = opcao.valor === valor;
        return (
          <button
            key={opcao.valor}
            type="button"
            role="radio"
            aria-checked={marcada}
            tabIndex={marcada || (valor === null && indice === 0) ? 0 : -1}
            onClick={() => aoEscolher(opcao.valor)}
          >
            {opcao.rotulo}
          </button>
        );
      })}
    </div>
  );
}
