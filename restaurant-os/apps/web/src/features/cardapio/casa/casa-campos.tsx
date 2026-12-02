import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Camera, Check, CircleAlert, ImagePlus, LoaderCircle, Minus, Plus, RefreshCw, Trash2, X, type LucideIcon } from "lucide-react";
import { PRODUCT_PHOTO_ACCEPT } from "../../../lib/product-media-upload";
import { Button } from "../../../ui/components/Button";
import { Toggle } from "../../../ui/components/Toggle";
import { moneyParts, parseMoneyTyped } from "../model/dinheiro";
import { useCasa, type CasaContexto } from "./casa-contexto";
import { ESPERA_DO_SELO_MS, useDepoisDe } from "./casa-gravacao-resumo";
import { useGuardaDoPolegar } from "./movimento/guarda-do-polegar";
import { useVeredito } from "./movimento/veredito";
import { PerguntaNoLugar } from "./pecas/PerguntaNoLugar";
import { SemFoto } from "./pecas/SemFoto";
import type { CodigoDoErroDaFoto, EnvioEmCurso } from "./use-gravacao";
import "./casa-campos.css";

/*
 * OS CAMPOS DA CASA DO CARDAPIO: a anatomia do kit de campos da Loja publica
 * (o desenho aprovado aba por aba nas Configuracoes), com o prefixo cdf-.
 * Um campo e sempre: o rotulo (14/700) a esquerda e o selo de gravacao a
 * direita, numa linha de altura guardada (o selo aparece sem empurrar nada);
 * o controle de 44 com texto de 16; a ajuda embaixo e, quando o servidor
 * recusa, o motivo com "Tentar de novo" no proprio campo, em ate 2 linhas.
 * Nada de aviso flutuante.
 *
 * O selo: "Salvando..." so aparece passados 400 ms (antes disso fica o que
 * estava); depois "Salvo as 19:41" (com o Desfazer no lugar, quando quem usa
 * passa `aposSalvo`); na falha, "Nao foi salvo" e o "Tentar de novo".
 *
 * O RASCUNHO MORA FORA DO COMPONENTE: com `chave` (o `data-campo`,
 * "produtos.preco:ID"), o texto digitado fica na casa (`useCasa().campos`).
 * Mudar a largura remonta a linha de um para dois andares sem perder o texto
 * nem o foco (o foco e a selecao voltam ao campo novo da mesma chave).
 *
 * Texto digitado grava ao SAIR (ou no Enter) e o Esc desiste; chave, escolha e
 * passo gravam no toque. Texto de interface chega pronto por prop (catraca de
 * i18n; os textos de sempre saem de `useTextosDoCampo` em use-gravacao.ts).
 * Comentario sem acento (catraca de i18n).
 */

export type CasaGravacao = {
  estado: "sujo" | "gravando" | "salvo" | "erro";
  mensagem?: string | null;
  /** Hora em que o servidor aceitou ("19:41"), para "Salvo as 19:41". */
  quando?: string | null;
};

export type CasaTextosCampo = {
  sujo: string;
  gravando: string;
  salvo: string;
  /** "Salvo as {hora}"; sem ela, o selo diz so "Salvo". */
  salvoAs?: (hora: string) => string;
  naoSalvo: string;
  tentar: string;
};

type Rascunhos = CasaContexto["campos"] | null;

/* ---------- o rascunho e o foco fora do componente ---------- */

/** O campo que tinha o foco quando a linha remontou (a mesma chave pega de volta). */
let focoGuardado: { chave: string; inicio: number | null; fim: number | null; ate: number } | null = null;
const VALIDADE_DO_FOCO_MS = 600;

function agora(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/**
 * O rascunho do campo: o que esta na casa (`campos.lerRascunho`) ou o valor
 * de agora. `guardar` escreve na casa; `esquecer` apaga (gravou ou desistiu).
 *   - A CHAVE MUDOU na mesma montagem (a pagina que vira para o proximo
 *     produto sem desmontar): o rascunho passa a ser o da chave nova (o que a
 *     casa guardou para ela, ou o valor dela); o texto do produto de antes
 *     nunca vai para o seguinte.
 *   - O VALOR DE FORA MUDOU: o rascunho segue o valor so quando o campo nao
 *     tem edicao pendente (o rascunho era o valor de antes). Enquanto grava
 *     (`segurar`), nada se move: o valor otimista e a volta dele, quando o
 *     servidor recusa, passam sem levar o texto da pessoa.
 */
function useRascunho(campos: Rascunhos, chave: string | undefined, inicial: string, segurar = false) {
  const [rascunho, setRascunho] = useState(() => (chave && campos ? (campos.lerRascunho(chave) ?? inicial) : inicial));
  const ultimo = useRef(inicial);
  const vigente = useRef(rascunho);
  vigente.current = rascunho;
  const chaveAntes = useRef(chave);
  useLayoutEffect(() => {
    if (chaveAntes.current === chave) return;
    chaveAntes.current = chave;
    ultimo.current = inicial;
    const daChave = chave && campos ? (campos.lerRascunho(chave) ?? inicial) : inicial;
    vigente.current = daChave;
    setRascunho(daChave);
  }, [chave, campos, inicial]);
  useEffect(() => {
    if (segurar) return;
    const antes = ultimo.current;
    ultimo.current = inicial;
    const atual = vigente.current;
    if (atual === inicial) {
      /* O valor de fora chegou igual ao rascunho: gravou (ou nunca mudou). */
      if (chave && campos) campos.guardarRascunho(chave, undefined);
      return;
    }
    /* Edicao pendente (o rascunho ja nao era o valor de antes): fica. */
    if (inicial === antes || atual !== antes) return;
    vigente.current = inicial;
    setRascunho(inicial);
    if (chave && campos) campos.guardarRascunho(chave, undefined);
  }, [inicial, segurar, chave, campos]);
  const guardar = (valor: string) => {
    vigente.current = valor;
    setRascunho(valor);
    if (chave && campos) campos.guardarRascunho(chave, valor === inicial ? undefined : valor);
  };
  const esquecer = (valor: string = inicial) => {
    vigente.current = valor;
    setRascunho(valor);
    if (chave && campos) campos.guardarRascunho(chave, undefined);
  };
  return { rascunho, guardar, esquecer };
}

/** A chave mudou na mesma montagem (outro produto): chama `aoMudar` uma vez, antes de pintar. */
function useQuandoAChaveMuda(chave: string | undefined, aoMudar: () => void) {
  const antes = useRef(chave);
  const avisar = useRef(aoMudar);
  avisar.current = aoMudar;
  useLayoutEffect(() => {
    if (antes.current === chave) return;
    antes.current = chave;
    avisar.current();
  }, [chave]);
}

type ComSelecao = HTMLInputElement | HTMLTextAreaElement;

/** O campo que remonta com a mesma chave pega o foco e a selecao de volta. */
function useFocoQueSobrevive(chave: string | undefined, campo: { current: ComSelecao | null }) {
  useLayoutEffect(() => {
    const elemento = campo.current;
    if (chave && elemento && focoGuardado && focoGuardado.chave === chave && agora() < focoGuardado.ate) {
      const { inicio, fim } = focoGuardado;
      focoGuardado = null;
      elemento.focus();
      if (inicio !== null && fim !== null) {
        try {
          elemento.setSelectionRange(inicio, fim);
        } catch {
          /* Campo que nao aceita selecao: basta o foco. */
        }
      }
    }
    return () => {
      if (!chave || !elemento || elemento.ownerDocument.activeElement !== elemento) return;
      focoGuardado = { chave, inicio: elemento.selectionStart, fim: elemento.selectionEnd, ate: agora() + VALIDADE_DO_FOCO_MS };
    };
  }, [chave, campo]);
}

/* ---------- o selo e o campo ---------- */

/*
 * O selo de gravacao (guia 3.8): "Salvando..." gira no anel da casa
 * (`ds-btn-spinner`, o `ds-spin`; o giro proprio cdf-fst-spin saiu) e so
 * aparece passados 400 ms; "Salvo as 19:41" com o visto; "Nao foi salvo" em
 * perigo.
 */
export function SeloGravacao({ gravacao, textos, aposSalvo }: { gravacao?: CasaGravacao | null; textos: CasaTextosCampo; aposSalvo?: ReactNode }) {
  const gravando = gravacao?.estado === "gravando";
  const passou = useDepoisDe(gravando, ESPERA_DO_SELO_MS);
  const [assentado, setAssentado] = useState<CasaGravacao | null>(gravando ? null : (gravacao ?? null));
  useEffect(() => {
    if (!gravando) setAssentado(gravacao ?? null);
  }, [gravando, gravacao]);
  const mostrado = gravando && !passou ? assentado : (gravacao ?? null);
  if (!mostrado) return null;
  if (mostrado.estado === "erro")
    return (
      <span className="cdf-fst cdf-fst--erro">
        <CircleAlert size={16} aria-hidden="true" />
        {textos.naoSalvo}
      </span>
    );
  if (mostrado.estado === "salvo" && aposSalvo) return <span className="cdf-fst cdf-fst--salvo">{aposSalvo}</span>;
  const texto = mostrado.estado === "salvo" && mostrado.quando && textos.salvoAs ? textos.salvoAs(mostrado.quando) : textos[mostrado.estado];
  return (
    <span className={`cdf-fst cdf-fst--${mostrado.estado}`} role="status">
      {mostrado.estado === "gravando" ? <LoaderCircle className="ds-btn-spinner" size={16} aria-hidden="true" /> : null}
      {mostrado.estado === "salvo" ? <Check className="cdf-fst__ok" size={16} aria-hidden="true" /> : null}
      {texto}
    </span>
  );
}

export function CasaCampo({
  id,
  rotulo,
  gravacao,
  textos,
  ajuda,
  aviso,
  erro,
  lado,
  onTentar,
  aposSalvo,
  rotuloOculto = false,
  children,
}: {
  id: string;
  rotulo: ReactNode;
  gravacao?: CasaGravacao | null;
  textos: CasaTextosCampo;
  ajuda?: ReactNode;
  /** Linha de alerta que nao bloqueia (ex.: o nome passa do limite de um canal). */
  aviso?: ReactNode;
  /** Erro local (formato): vence o erro do servidor e bloqueia a gravacao. */
  erro?: string | null;
  lado?: ReactNode;
  onTentar?: () => void;
  /** O que o selo mostra quando salvou (o "Salvo as 19:41 - Desfazer" de `DesfazerNoLugar`). */
  aposSalvo?: ReactNode;
  /** O rotulo so para o leitor de tela (a foto do produto, que ja diz o que e). */
  rotuloOculto?: boolean;
  children: ReactNode;
}) {
  const doServidor = gravacao?.estado === "erro" ? (gravacao.mensagem ?? textos.naoSalvo) : null;
  const mostrado = erro ?? doServidor;
  return (
    <div className={`cdf-field${mostrado ? " is-error" : ""}`}>
      <div className="cdf-field__top">
        {/* O id do rotulo: o botao de lista fechada se nomeia por ele e pelo
            proprio texto (`aria-labelledby="ID-rotulo ID"`), e o leitor de tela
            ouve o valor escolhido ("Categoria, Pizzas"). */}
        <label id={`${id}-rotulo`} className={rotuloOculto ? "cdf-field__label ros-sr-only" : "cdf-field__label"} htmlFor={id}>
          {rotulo}
        </label>
        {lado}
        <SeloGravacao gravacao={gravacao} textos={textos} aposSalvo={aposSalvo} />
      </div>
      {children}
      {ajuda ? (
        <p className="cdf-field__hint" id={`${id}-ajuda`}>
          {ajuda}
        </p>
      ) : null}
      {aviso ? <p className="cdf-field__warn">{aviso}</p> : null}
      {mostrado ? (
        <p className="cdf-field__error" role="alert" id={`${id}-erro`}>
          <CircleAlert size={16} aria-hidden="true" />
          <span>{mostrado}</span>
          {!erro && doServidor && onTentar ? (
            <button type="button" className="cdf-field__retry" onClick={onTentar}>
              <RefreshCw size={16} aria-hidden="true" />
              {textos.tentar}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/* ---------- texto ---------- */

type CampoTextoProps = {
  rotulo: string;
  valor: string;
  max: number;
  linhas?: number;
  placeholder?: string;
  ajuda?: ReactNode;
  aviso?: (rascunho: string) => ReactNode;
  gravacao?: CasaGravacao | null;
  textos: CasaTextosCampo;
  onGravar: (valor: string) => void;
  /** O `data-campo` e a chave do rascunho na casa ("produto.nome:ID"). */
  chave?: string;
  /** O que acompanha o texto enquanto se digita (o nome da cabeca do produto, ao vivo). */
  aoDigitar?: (rascunho: string) => void;
  aposSalvo?: ReactNode;
};

/**
 * O texto como ele grava: espacos repetidos viram um so e as pontas saem. No
 * campo de varias linhas cada linha e limpa assim e as quebras ficam.
 */
function normalizarTexto(texto: string, linhas: number): string {
  if (linhas > 1)
    return texto
      .split("\n")
      .map((linha) => linha.replace(/\s+/g, " ").trim())
      .join("\n")
      .trim();
  return texto.replace(/\s+/g, " ").trim();
}

function CampoTextoBase({ campos, ...props }: CampoTextoProps & { campos: Rascunhos }) {
  const { rotulo, valor, max, linhas = 1, placeholder, ajuda, aviso, gravacao, textos, onGravar, chave, aoDigitar, aposSalvo } = props;
  const id = useId();
  const campo = useRef<HTMLTextAreaElement | null>(null);
  const { rascunho, guardar, esquecer } = useRascunho(campos, chave, valor, gravacao?.estado === "gravando");
  useFocoQueSobrevive(chave, campo);
  /* O rascunho fica na casa ate o valor de fora chegar igual (gravou): se o
     servidor recusar, o texto continua, tambem depois de remontar. Sair sem
     mexer nao grava nada (o nome importado com espaco duplo, a descricao com
     quebra de linha): so grava o que a pessoa mudou e muda o valor. */
  const gravar = () => {
    const limpo = normalizarTexto(rascunho, linhas);
    if (rascunho === valor || limpo === valor) {
      esquecer();
      return;
    }
    guardar(limpo);
    onGravar(limpo);
  };
  return (
    <CasaCampo
      id={id}
      rotulo={rotulo}
      gravacao={rascunho !== valor && gravacao?.estado !== "gravando" && gravacao?.estado !== "erro" ? { estado: "sujo" } : gravacao}
      textos={textos}
      ajuda={ajuda}
      aviso={aviso?.(rascunho)}
      aposSalvo={aposSalvo}
      onTentar={() => onGravar(normalizarTexto(rascunho, linhas))}
      lado={
        <span className="cdf-field__count" aria-hidden="true">
          {rascunho.length}/{max}
        </span>
      }
    >
      <span className="cdf-ctl">
        {/* Sempre textarea que cresce com o texto: nome longo nunca fica
            cortado dentro do campo. Uma linha so: Enter grava em vez de
            quebrar a linha. */}
        <textarea
          ref={campo}
          id={id}
          value={rascunho}
          maxLength={max}
          placeholder={placeholder}
          rows={linhas}
          data-campo={chave}
          className={linhas > 1 ? undefined : "cdf-ctl__one"}
          aria-describedby={ajuda ? `${id}-ajuda` : undefined}
          onBlur={gravar}
          onChange={(evento) => {
            const novo = linhas > 1 ? evento.target.value : evento.target.value.replace(/\n/g, " ");
            guardar(novo);
            aoDigitar?.(novo);
          }}
          onKeyDown={(evento) => {
            if (evento.key === "Enter" && linhas === 1) {
              evento.preventDefault();
              evento.currentTarget.blur();
            }
            if (evento.key === "Escape") {
              esquecer();
              aoDigitar?.(valor);
            }
          }}
        />
      </span>
    </CasaCampo>
  );
}

function CampoTextoDaCasa(props: CampoTextoProps) {
  const { campos } = useCasa();
  return <CampoTextoBase {...props} campos={campos} />;
}

/** Texto de uma linha ou varias: grava ao sair; Enter grava (uma linha); Esc volta. */
export function CasaCampoTexto(props: CampoTextoProps) {
  return props.chave ? <CampoTextoDaCasa {...props} /> : <CampoTextoBase {...props} campos={null} />;
}

/* ---------- dinheiro ---------- */

/**
 * Como tentar de novo a gravacao que o servidor recusou: o mesmo envio do
 * "Tentar de novo" do campo (o rascunho que ficou). E um objeto, e nao a
 * funcao solta: o dono guarda com o setState de sempre (funcao no setState
 * seria chamada como atualizador, e no segundo argumento o React reclama).
 */
export type CasaTentarDeNovo = { tentar: () => void };

type CasaCampoDinheiroComum = {
  /** O rotulo a vista (variante normal). */
  rotulo?: string;
  /** O nome acessivel do campo sem rotulo a vista ("Preco de Kuat 2 litros"). */
  rotuloAcessivel?: string;
  centavos: number | null;
  /** O simbolo antes do valor ("R$"); o padrao e o da moeda da filial. */
  prefixo?: string;
  permitirVazio?: boolean;
  /** Preco zero: recusado (preco do produto) ou aceito (opcao "Incluso", preco do canal). */
  zero?: "recusa" | "aceita";
  placeholder?: string;
  ajuda?: ReactNode;
  gravacao?: CasaGravacao | null;
  textos: CasaTextosCampo;
  /** Traduz o codigo de erro da leitura de dinheiro em frase ("EMPTY", "ZERO", "INVALID_FORMAT"...). */
  erroDe: (codigo: string) => string;
  /** Centavos para o texto do campo, sem o simbolo ("60,90"); o padrao e o formatador da filial. */
  formatar?: (centavos: number) => string;
  onGravar: (centavos: number | null) => void;
  /** O `data-campo` e a chave do rascunho na casa ("produtos.preco:ID"). */
  chave?: string;
  /** A coluna do vizinho: Enter e as setas para cima e para baixo andam pelos campos da mesma coluna. */
  vizinho?: string;
  aposSalvo?: ReactNode;
  /**
   * Para quem mostra o erro fora do campo (`aoErro`, o compacto): com a
   * recusa do servidor a vista, como tentar de novo, para o botao
   * "Tentar de novo" (`cdf-field__retry`, `textos.tentar`) ao lado da frase
   * (conceito 4.0, "Na falha: Nao foi salvo - Tentar de novo"); com erro de
   * formato ou sem erro, null (digitar de novo e o que resolve). Chega antes
   * do `aoErro` do mesmo desenho, sempre o mesmo objeto.
   */
  aoTentar?: (tentar: CasaTentarDeNovo | null) => void;
};

export type CasaCampoDinheiroProps = CasaCampoDinheiroComum &
  (
    | {
        /** "normal": rotulo, selo e ajuda. */
        variante?: "normal";
        aoErro?: (mensagem: string | null) => void;
      }
    | {
        /** "compacto": 148 x 44, so o controle (a linha da lista, a grade de sabores). */
        variante: "compacto";
        /**
         * Quem mostra o erro e a linha (a 2a linha vira o motivo, ou a linha
         * do erro na largura da linha): obrigatorio. Embaixo do campo de 148 a
         * frase passaria de 2 linhas ("Preco zero nao vale aqui..." da 4). Na
         * recusa do servidor, o "Tentar de novo" ao lado dela vem de
         * `aoTentar`.
         */
        aoErro: (mensagem: string | null) => void;
      }
  );

function escapar(valor: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(valor);
  return valor.replace(/["\\]/g, "\\$&");
}

/** O proximo campo da mesma coluna (+1) ou o anterior (-1), na ordem da tela. */
function vizinhoDe(campo: HTMLInputElement, coluna: string, passo: 1 | -1): HTMLInputElement | null {
  const todos = [...campo.ownerDocument.querySelectorAll<HTMLInputElement>(`input[data-vizinho="${escapar(coluna)}"]`)];
  const indice = todos.indexOf(campo);
  return indice < 0 ? null : (todos[indice + passo] ?? null);
}

function formatarPadrao(centavos: number): string {
  return moneyParts(centavos).amount;
}

function DinheiroBase({ campos, ...props }: CasaCampoDinheiroProps & { campos: Rascunhos }) {
  const {
    rotulo,
    rotuloAcessivel,
    variante = "normal",
    centavos,
    prefixo,
    permitirVazio = false,
    zero = "recusa",
    placeholder,
    ajuda,
    gravacao,
    textos,
    erroDe,
    formatar = formatarPadrao,
    onGravar,
    chave,
    vizinho,
    aoErro,
    aoTentar,
    aposSalvo,
  } = props;
  const id = useId();
  const campo = useRef<HTMLInputElement | null>(null);
  /* O "Tentar de novo" de quem mostra o erro fora do campo: sempre o mesmo
     objeto, que chama o `gravar` do ultimo desenho (o rascunho de agora). */
  const gravarAgora = useRef<() => void>(() => undefined);
  const [deNovo] = useState<CasaTentarDeNovo>(() => ({ tentar: () => gravarAgora.current() }));
  const inicial = centavos == null ? "" : formatar(centavos);
  const { rascunho, guardar, esquecer } = useRascunho(campos, chave, inicial, gravacao?.estado === "gravando");
  const [erro, setErro] = useState<string | null>(null);
  const simbolo = prefixo ?? moneyParts(0).symbol;
  const veredito = useVeredito();
  useFocoQueSobrevive(chave, campo);
  /* Outro produto na mesma montagem: o erro de formato era do de antes. */
  useQuandoAChaveMuda(chave, () => setErro(null));

  /* O erro local some quando o valor de fora muda (o servidor aceitou outro). */
  const ultimo = useRef(inicial);
  useEffect(() => {
    if (inicial === ultimo.current) return;
    ultimo.current = inicial;
    setErro(null);
  }, [inicial]);

  /* O veredito verde de 1400 ms quando a gravacao passa de "gravando" a "salvo". */
  const estado = gravacao?.estado ?? null;
  const estadoAntes = useRef(estado);
  const { acender } = veredito;
  useEffect(() => {
    if (estadoAntes.current === "gravando" && estado === "salvo") acender();
    estadoAntes.current = estado;
  }, [estado, acender]);

  const avisar = useRef(aoErro);
  avisar.current = aoErro;
  const avisarTentar = useRef(aoTentar);
  avisarTentar.current = aoTentar;
  const doServidor = gravacao?.estado === "erro" ? (gravacao.mensagem ?? textos.naoSalvo) : null;
  const mostrado = erro ?? doServidor;
  /* Tentar de novo so resolve a recusa do servidor; o erro de formato vence ela (como no campo normal). */
  const tentavel = !erro && doServidor !== null;
  useEffect(() => {
    avisarTentar.current?.(tentavel ? deNovo : null);
    avisar.current?.(mostrado);
  }, [mostrado, tentavel, deNovo]);

  const definirErro = (mensagem: string | null) => setErro(mensagem);

  const gravar = () => {
    if (rascunho.trim() === inicial.trim()) {
      esquecer();
      return;
    }
    if (!rascunho.trim()) {
      if (permitirVazio) {
        definirErro(null);
        esquecer("");
        onGravar(null);
      } else definirErro(erroDe("EMPTY"));
      return;
    }
    const lido = parseMoneyTyped(rascunho);
    if (!lido.ok) {
      definirErro(erroDe(lido.code));
      return;
    }
    /* O mesmo valor escrito de outro jeito ("49.90" sobre R$ 49,90): nada a gravar. */
    if (lido.cents === centavos) {
      definirErro(null);
      esquecer();
      return;
    }
    if (lido.cents === 0 && zero === "recusa") {
      definirErro(erroDe("ZERO"));
      return;
    }
    definirErro(null);
    guardar(formatar(lido.cents));
    onGravar(lido.cents);
  };
  gravarAgora.current = gravar;

  const teclar = (evento: KeyboardEvent<HTMLInputElement>) => {
    const elemento = evento.currentTarget;
    if (evento.key === "Escape") {
      esquecer();
      definirErro(null);
      return;
    }
    const passo: 1 | -1 | null =
      evento.key === "ArrowDown" || (evento.key === "Enter" && !evento.shiftKey) ? 1 : evento.key === "ArrowUp" || (evento.key === "Enter" && evento.shiftKey) ? -1 : null;
    if (passo === null) return;
    if (evento.key === "Enter" && !vizinho) {
      evento.preventDefault();
      elemento.blur();
      return;
    }
    if (!vizinho) return;
    const proximo = vizinhoDe(elemento, vizinho, passo);
    evento.preventDefault();
    if (proximo) {
      proximo.focus();
      proximo.select();
    } else if (evento.key === "Enter") {
      elemento.blur();
    }
  };

  const compacto = variante === "compacto";
  const descrito = [ajuda && !compacto ? `${id}-ajuda` : null, mostrado ? `${id}-erro` : null].filter(Boolean).join(" ") || undefined;
  const controle = (
    <span className={["cdf-ctl", "cdf-ctl--mono", "cdf-ctl--pre", compacto ? "cdf-ctl--compacto" : "", veredito.classe].filter(Boolean).join(" ")}>
      <span className="cdf-ctl__pre" aria-hidden="true">
        {simbolo}
      </span>
      <input
        ref={campo}
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={rascunho}
        placeholder={placeholder}
        aria-label={compacto || !rotulo ? rotuloAcessivel : undefined}
        aria-invalid={mostrado ? true : undefined}
        aria-busy={gravacao?.estado === "gravando" || undefined}
        aria-describedby={descrito}
        data-campo={chave}
        data-vizinho={vizinho}
        onChange={(evento) => guardar(evento.target.value)}
        onBlur={gravar}
        onKeyDown={teclar}
      />
    </span>
  );

  if (compacto) {
    return (
      <span className={mostrado ? "cdf-money cdf-money--compacto is-error" : "cdf-money cdf-money--compacto"}>
        {controle}
        {mostrado && !aoErro ? (
          <span className="cdf-money__erro" role="alert" id={`${id}-erro`}>
            {mostrado}
          </span>
        ) : mostrado ? (
          <span className="ros-sr-only" id={`${id}-erro`}>
            {mostrado}
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <CasaCampo
      id={id}
      rotulo={rotulo ?? rotuloAcessivel ?? ""}
      rotuloOculto={!rotulo}
      gravacao={rascunho !== inicial && !erro && gravacao?.estado !== "gravando" && gravacao?.estado !== "erro" ? { estado: "sujo" } : gravacao}
      textos={textos}
      ajuda={ajuda}
      erro={erro}
      aposSalvo={aposSalvo}
      onTentar={gravar}
    >
      {controle}
    </CasaCampo>
  );
}

function DinheiroDaCasa(props: CasaCampoDinheiroProps) {
  const { campos } = useCasa();
  return <DinheiroBase {...props} campos={campos} />;
}

/**
 * Dinheiro (conceito 4.0 e 5.2): JetBrains Mono 18/700 tabular, a direita, o
 * "R$" colado em 15/700 apagado. Aceita "R$ 49,90", "49,9", "49", "1.250,00" e
 * "49.90" e devolve o valor formatado; invalido mostra o erro e nao grava; zero
 * e recusado no preco do produto ("Para parar de vender, desligue a chave").
 * O compacto (148 x 44) mora na linha e na grade: Enter grava e desce ao
 * vizinho da mesma coluna, as setas andam por ela, e o veredito verde de
 * 1400 ms diz que gravou. Ele nao escreve o erro embaixo de si: diz a frase
 * a quem desenha a linha (`aoErro`) e, na recusa do servidor, como tentar de
 * novo (`aoTentar`), para o "Tentar de novo" ficar ao lado da frase.
 */
export function CasaCampoDinheiro(props: CasaCampoDinheiroProps) {
  return props.chave ? <DinheiroDaCasa {...props} /> : <DinheiroBase {...props} campos={null} />;
}

/* ---------- chave ---------- */

/**
 * Linha de chave (guia 3.8): icone neutro, o titulo fixo (o que a chave
 * decide) e a frase do que acontece; a direita a PALAVRA do estado ("Vendendo"
 * ou "Pausado") ao lado do `Toggle` da casa, e o selo de gravacao no lugar
 * guardado ao lado do titulo. Grava no toque; enquanto grava a linha fica
 * `aria-busy` (nunca desligada) e o selo diz como foi.
 */
export function CasaLinhaChave({
  icon: Icon,
  titulo,
  frase,
  ligado,
  estadoLigado,
  estadoDesligado,
  gravacao,
  textos,
  onTentar,
  onTrocar,
}: {
  icon?: LucideIcon;
  titulo: string;
  /** A frase do estado atual (o que acontece com a chave assim). */
  frase?: ReactNode;
  ligado: boolean;
  estadoLigado: string;
  estadoDesligado: string;
  gravacao?: CasaGravacao | null;
  textos?: CasaTextosCampo;
  onTentar?: () => void;
  onTrocar: (ligado: boolean) => void;
}) {
  const id = useId();
  const erro = gravacao?.estado === "erro" ? (gravacao.mensagem ?? textos?.naoSalvo ?? null) : null;
  return (
    <div className={`cdf-sw${ligado ? " is-on" : ""}${Icon ? "" : " cdf-sw--sem-icone"}`} aria-busy={gravacao?.estado === "gravando" || undefined}>
      {Icon ? (
        <span className="cdf-sw__ic" aria-hidden="true">
          <Icon size={16} />
        </span>
      ) : null}
      <div className="cdf-sw__text">
        <span className="cdf-sw__top">
          <span className="cdf-sw__title">{titulo}</span>
          {textos && gravacao && gravacao.estado !== "erro" ? <SeloGravacao gravacao={gravacao} textos={textos} /> : null}
        </span>
        {frase ? (
          <span className="cdf-sw__frase" id={`${id}-frase`}>
            {frase}
          </span>
        ) : null}
        {erro ? (
          <span className="cdf-field__error" role="alert">
            <CircleAlert size={16} aria-hidden="true" />
            <span>{erro}</span>
            {onTentar && textos ? (
              <button type="button" className="cdf-field__retry" onClick={onTentar}>
                <RefreshCw size={16} aria-hidden="true" />
                {textos.tentar}
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className="cdf-sw__switch">
        <Toggle
          checked={ligado}
          onChange={onTrocar}
          label={ligado ? estadoLigado : estadoDesligado}
          ariaLabel={titulo}
          ariaDescribedBy={frase ? `${id}-frase` : undefined}
        />
      </div>
    </div>
  );
}

/* ---------- segmentado ---------- */

/** Segmentado: 2 a 4 escolhas curtas, grava no toque; setas andam entre elas. */
export function CasaSegmentado<T extends string>({
  rotulo,
  opcoes,
  valor,
  onEscolher,
  chave,
}: {
  rotulo: string;
  opcoes: readonly { valor: T; rotulo: string }[];
  valor: T;
  onEscolher: (valor: T) => void;
  /** O `data-campo` do grupo (o foco ao chegar e o anel da falta). */
  chave?: string;
}) {
  const teclar = (evento: KeyboardEvent<HTMLDivElement>) => {
    const passo = evento.key === "ArrowRight" || evento.key === "ArrowDown" ? 1 : evento.key === "ArrowLeft" || evento.key === "ArrowUp" ? -1 : 0;
    if (!passo) return;
    const indice = opcoes.findIndex((opcao) => opcao.valor === valor);
    const proxima = opcoes[(indice + passo + opcoes.length) % opcoes.length];
    if (!proxima) return;
    evento.preventDefault();
    onEscolher(proxima.valor);
    const botoes = evento.currentTarget.querySelectorAll<HTMLButtonElement>("button");
    botoes[opcoes.indexOf(proxima)]?.focus();
  };
  return (
    <div className="cdf-seg" role="radiogroup" aria-label={rotulo} data-campo={chave} onKeyDown={teclar}>
      {opcoes.map((opcao) => (
        <button
          key={opcao.valor}
          type="button"
          role="radio"
          aria-checked={opcao.valor === valor}
          tabIndex={opcao.valor === valor ? 0 : -1}
          onClick={() => onEscolher(opcao.valor)}
        >
          {opcao.rotulo}
        </button>
      ))}
    </div>
  );
}

/* ---------- passo ---------- */

/** Le o numero digitado (virgula ou ponto) e prende entre o minimo e o maximo, com as casas pedidas. */
function lerPasso(texto: string, limites: { min: number; max: number; casas: number }): number | null {
  const limpo = texto.trim().replace(/\s+/g, "").replace(",", ".");
  if (!limpo || !/^-?\d*\.?\d+$/.test(limpo)) return null;
  const numero = Number(limpo);
  if (!Number.isFinite(numero)) return null;
  const fator = 10 ** limites.casas;
  const preso = Math.min(limites.max, Math.max(limites.min, numero));
  return Math.round(preso * fator) / fator;
}

/**
 * Passo (menos, valor, mais): grava no toque. `digitavel` deixa escrever o
 * valor (o tempo de 1 a 240; o multiplicador de 0,25 a 10 com 4 casas): Enter
 * ou sair gravam, Esc desiste, as setas sobem e descem um passo; fora dos
 * limites o valor fica no limite. `compacto` tem 132 de largura (o lote, a
 * linha); a unidade ("min") fica colada fora da caixa. Os limites nunca
 * desligam os botoes: o toque alem deles nao faz nada (`aria-disabled`).
 */
export function CasaPasso({
  rotulo,
  valor,
  min,
  max,
  passo,
  mostrar,
  menos,
  mais,
  onMudar,
  digitavel = false,
  compacto = false,
  casas = 0,
  sufixo,
  chave,
}: {
  rotulo: string;
  valor: number;
  min: number;
  max: number;
  passo: number;
  mostrar: (valor: number) => string;
  menos: string;
  mais: string;
  onMudar: (valor: number) => void;
  digitavel?: boolean;
  compacto?: boolean;
  /** Quantas casas depois da virgula o valor digitado guarda (4 no multiplicador). */
  casas?: number;
  /** A unidade colada depois do valor ("min"), em 15/700 apagado. */
  sufixo?: string;
  /** O `data-campo` do valor (o foco ao chegar e o anel da falta). */
  chave?: string;
}) {
  const [rascunho, setRascunho] = useState<string | null>(null);
  const noMinimo = valor <= min;
  const noMaximo = valor >= max;
  const mudar = (novo: number) => {
    const preso = Math.min(max, Math.max(min, novo));
    const fator = 10 ** casas;
    const redondo = Math.round(preso * fator) / fator;
    if (redondo !== valor) onMudar(redondo);
  };
  const gravarDigitado = () => {
    if (rascunho === null) return;
    const lido = lerPasso(rascunho, { min, max, casas });
    setRascunho(null);
    if (lido !== null) mudar(lido);
  };
  const classes = ["cdf-stepper", digitavel ? "cdf-stepper--digita" : "", compacto ? "cdf-stepper--compacto" : ""].filter(Boolean).join(" ");
  return (
    <span className="cdf-passo">
      <span className={classes} role="group" aria-label={rotulo}>
        <button
          type="button"
          aria-label={menos}
          aria-disabled={noMinimo || undefined}
          onClick={() => {
            if (!noMinimo) mudar(valor - passo);
          }}
        >
          <Minus size={20} aria-hidden="true" />
        </button>
        {digitavel ? (
          <input
            type="text"
            inputMode={casas > 0 ? "decimal" : "numeric"}
            autoComplete="off"
            className="cdf-stepper__valor"
            aria-label={rotulo}
            value={rascunho ?? mostrar(valor)}
            data-campo={chave}
            onFocus={(evento) => evento.currentTarget.select()}
            onChange={(evento) => setRascunho(evento.target.value)}
            onBlur={gravarDigitado}
            onKeyDown={(evento) => {
              if (evento.key === "Enter") {
                evento.preventDefault();
                evento.currentTarget.blur();
              } else if (evento.key === "Escape") {
                setRascunho(null);
              } else if (evento.key === "ArrowUp" || evento.key === "ArrowDown") {
                evento.preventDefault();
                setRascunho(null);
                mudar(valor + (evento.key === "ArrowUp" ? passo : -passo));
              }
            }}
          />
        ) : (
          <output className="cdf-stepper__valor" aria-live="polite" data-campo={chave}>
            {mostrar(valor)}
          </output>
        )}
        <button
          type="button"
          aria-label={mais}
          aria-disabled={noMaximo || undefined}
          onClick={() => {
            if (!noMaximo) mudar(valor + passo);
          }}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
      </span>
      {sufixo ? (
        <span className="cdf-passo__sufixo" aria-hidden="true">
          {sufixo}
        </span>
      ) : null}
    </span>
  );
}

/* ---------- foto ---------- */

export type CasaTextosFoto = {
  /** "Foto" (o rotulo do campo; na variante palco, so para o leitor de tela). */
  rotulo: string;
  /** "Por foto" (sem foto). */
  por: string;
  /** "Trocar foto". */
  trocar: string;
  /** "Remover". */
  remover: string;
  /** "Cancelar envio". */
  cancelar: string;
  /** A fase do envio no proprio botao: "Preparando...", "Enviando 42%", "Conferindo...". */
  fase: (envio: EnvioEmCurso) => string;
  /** "O envio esta demorando. Continue esperando ou cancele." */
  demorando: string;
  /** "Envio cancelado. A foto de antes continua." */
  cancelado: string;
  /** "Remover a foto?" */
  perguntaRemover: string;
  /** "O cliente passa a ver as iniciais." */
  consequenciaRemover: string;
  /** "Manter a foto". */
  manter: string;
  /** "Sim, remover". */
  simRemover: string;
  /** O nome acessivel da moldura ("Trocar a foto de Calzone", "Por foto em Calzone"). */
  moldura: string;
  /** O erro curto do envio (conceito 5.2, "A FOTO"). */
  erro: (codigo: CodigoDoErroDaFoto) => string;
};

/**
 * A foto do produto (conceito 4.3 e 5.2, guia 3.8). A foto ocupa a moldura
 * (4:3, o recorte da pagina do produto na loja) com a camera sempre a vista no
 * canto; tocar abre o arquivo, e arquivo solto ou colado (Ctrl+V com o foco)
 * tambem vale. Os botoes ficam EMBAIXO dela, nunca por cima, e nunca
 * desligados:
 *   - "Trocar foto" (ou "Por foto"), dourado quando e o lider da vista;
 *     enviando, ele mostra as tres fases ("Preparando...", "Enviando 42%",
 *     "Conferindo...") com `aria-busy`, e tocar nele nao faz nada;
 *   - "Remover", que pergunta no lugar (borda forte, foco em "Manter a
 *     foto", Esc mantem); enviando, no lugar dele, "Cancelar envio", armado
 *     300 ms depois de aparecer (nunca no pixel do botao que agiu), ate o
 *     PATCH da foto sair (dali em diante cancelar nao desfaz mais nada).
 * Quando a pergunta some, o foco volta ao lugar dela: em "Remover" quando a
 * foto ficou, em "Trocar foto" (que vira "Por foto") quando saiu. Outro
 * produto na mesma montagem (`chave`) fecha a pergunta.
 * O erro curto do envio fica no proprio campo, com "Tentar de novo" quando
 * tentar de novo resolve; "O envio esta demorando" e "Envio cancelado" ficam
 * embaixo, vivos para o leitor de tela. O envio e de quem usa
 * (`useFotoDoProduto`, `useFotoDaOpcao`), e sobrevive a trocar de produto.
 */
export function CasaCampoFoto({
  fotoUrl,
  nome,
  textos,
  gravacao,
  textosCampo,
  envio,
  erroDoEnvio,
  cancelado = false,
  onEscolher,
  onCancelar,
  onRemover,
  onTentar,
  variante = "palco",
  lider = true,
  chave,
  aposSalvo,
}: {
  fotoUrl: string | null;
  /** O nome do produto (a inicial da moldura sem foto). */
  nome: string;
  textos: CasaTextosFoto;
  gravacao?: CasaGravacao | null;
  textosCampo: CasaTextosCampo;
  envio: EnvioEmCurso | null;
  erroDoEnvio?: CodigoDoErroDaFoto | null;
  cancelado?: boolean;
  onEscolher: (arquivo: File) => void;
  onCancelar: () => void;
  onRemover: () => void;
  /** Repete o ultimo envio ou remocao que falhou. */
  onTentar?: () => void;
  /** "palco": a foto de 360 x 270 com os botoes embaixo; "faixa": a de 160 x 120 com os botoes ao lado (1366). */
  variante?: "palco" | "faixa";
  /** "Trocar foto" e o botao lider (dourado) da vista. */
  lider?: boolean;
  /** O `data-campo` do botao "Trocar foto" (o toque no celular leva o foco a ele). */
  chave?: string;
  aposSalvo?: ReactNode;
}) {
  const id = useId();
  const entrada = useRef<HTMLInputElement | null>(null);
  const caixa = useRef<HTMLDivElement | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  /* Quem a pergunta devolve o foco: "Remover" (manteve) ou "Trocar foto" (removeu). */
  const removeu = useRef(false);
  useQuandoAChaveMuda(chave, () => setPerguntando(false));
  const enviando = envio !== null;
  const cancelavel = enviando && !envio?.gravando;
  const podeCancelar = useGuardaDoPolegar(enviando ? "enviando" : null);
  const devolverFoco = () =>
    (removeu.current ? null : caixa.current?.querySelector<HTMLElement>(".cdf-photo__remover")) ??
    caixa.current?.querySelector<HTMLElement>(".cdf-photo__trocar") ??
    null;
  const escolher = () => {
    if (!enviando) entrada.current?.click();
  };
  const receber = (arquivos: FileList | null | undefined) => {
    const arquivo = arquivos?.[0];
    if (arquivo && !enviando) onEscolher(arquivo);
  };
  const tentavel = erroDoEnvio === "rede" || erroDoEnvio === "muitos";
  const textoDoBotao = envio ? textos.fase(envio) : fotoUrl ? textos.trocar : textos.por;
  return (
    <CasaCampo id={id} rotulo={textos.rotulo} rotuloOculto={variante === "palco"} gravacao={gravacao} textos={textosCampo} aposSalvo={aposSalvo} onTentar={onTentar}>
      <div ref={caixa} className={`cdf-photo cdf-photo--${variante}`}>
        <button
          type="button"
          className={fotoUrl ? "cdf-photo__frame" : "cdf-photo__frame cdf-photo__frame--empty"}
          aria-label={textos.moldura}
          aria-busy={enviando || undefined}
          onClick={escolher}
          onDragOver={(evento) => evento.preventDefault()}
          onDrop={(evento) => {
            evento.preventDefault();
            receber(evento.dataTransfer?.files);
          }}
          onPaste={(evento) => {
            const arquivos = evento.clipboardData?.files;
            if (!arquivos?.length) return;
            evento.preventDefault();
            receber(arquivos);
          }}
        >
          {fotoUrl ? <img src={fotoUrl} alt="" decoding="async" /> : <SemFoto nome={nome} tamanho={variante === "palco" ? 270 : 120} encher />}
          <span className="cdf-photo__camera" aria-hidden="true">
            <Camera size={16} />
          </span>
        </button>
        <input
          ref={entrada}
          id={id}
          type="file"
          hidden
          tabIndex={-1}
          accept={PRODUCT_PHOTO_ACCEPT}
          onChange={(evento) => {
            const arquivo = evento.currentTarget.files?.[0];
            evento.currentTarget.value = "";
            if (arquivo && !enviando) onEscolher(arquivo);
          }}
        />
        <div className="cdf-photo__lado">
          {perguntando && !enviando ? (
            <PerguntaNoLugar
              pergunta={textos.perguntaRemover}
              consequencia={textos.consequenciaRemover}
              manter={textos.manter}
              confirmar={textos.simRemover}
              perigo
              devolverA={devolverFoco}
              aoManter={() => setPerguntando(false)}
              aoConfirmar={() => {
                removeu.current = true;
                setPerguntando(false);
                onRemover();
              }}
            />
          ) : (
            <div className="cdf-photo__acts">
              <Button
                variant={lider ? "primary" : "secondary"}
                className="cdf-photo__trocar"
                aria-busy={enviando || undefined}
                data-campo={chave}
                iconLeft={enviando ? <LoaderCircle className="ds-btn-spinner" size={16} aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}
                onClick={escolher}
              >
                <span aria-live="polite">{textoDoBotao}</span>
              </Button>
              {cancelavel ? (
                <Button
                  variant="ghost"
                  className="cdf-photo__cancelar"
                  aria-disabled={podeCancelar ? undefined : true}
                  iconLeft={<X size={16} aria-hidden="true" />}
                  onClick={() => {
                    if (podeCancelar) onCancelar();
                  }}
                >
                  {textos.cancelar}
                </Button>
              ) : !enviando && fotoUrl ? (
                <Button
                  variant="ghost"
                  className="cdf-photo__remover"
                  iconLeft={<Trash2 size={16} aria-hidden="true" />}
                  onClick={() => {
                    removeu.current = false;
                    setPerguntando(true);
                  }}
                >
                  {textos.remover}
                </Button>
              ) : null}
            </div>
          )}
          {erroDoEnvio ? (
            <p className="cdf-field__error" role="alert">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{textos.erro(erroDoEnvio)}</span>
              {tentavel && onTentar ? (
                <button type="button" className="cdf-field__retry" onClick={onTentar}>
                  <RefreshCw size={16} aria-hidden="true" />
                  {textosCampo.tentar}
                </button>
              ) : null}
            </p>
          ) : null}
          <p className="cdf-photo__aviso" aria-live="polite">
            {envio?.lento ? textos.demorando : cancelado ? textos.cancelado : null}
          </p>
        </div>
      </div>
    </CasaCampo>
  );
}
