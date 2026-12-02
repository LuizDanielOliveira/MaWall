import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, KitchenStationType } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { guardarRecusaDaNova, lerRecusaDaNova, type EnvioDaNova } from "./perguntas";
import { RecusaDaProducao } from "./RecusaDaProducao";
import { useAcoesDaProducao, useFalhaPorFora } from "./use-producao";

/*
 * A PRACA NOVA (conceito 4.7; L4 e 8.criar de antes): a bandeja tracejada de
 * criacao no fim da fileira (o ultimo filho do quadro, com a largura de uma
 * bandeja, em coluna), com "Nome da praca" (marcador "Ex.: Chapa"; pelo
 * menos 2 letras), [Cozinha | Bar] e "Criar". Ela continua aberta para a
 * proxima. Nome curto e recusado aqui; a recusa do servidor (nome repetido:
 * "Ja existe uma estacao com esse nome") fica na bandeja, com "Tentar de
 * novo", e no selo da casa ("praca:nova", `useFalhaPorFora`): a pergunta de
 * saida diz o nome e o "Tentar de novo" dela refaz o mesmo envio (o mesmo
 * nome e o mesmo tipo). A falha sai quando o envio passa, quando a recusa
 * sai do lugar (mudar o nome ou o tipo) e no "Fechar".
 * O nome digitado e a recusa a vista vivem na casa (a recusa so nesta
 * visita), e a bandeja aberta tambem (`useBandejaDeCriacao`): a largura que
 * troca a arvore (o palco e o celular) traz a bandeja de volta com o nome, a
 * recusa, o tipo que ela mandou e o selo "Nao foi salvo"; o foco volta ao
 * nome so se estava nele. Aberta agora, o foco vai ao nome, que traz a
 * bandeja a vista quando as pracas estao empilhadas.
 * Comentario sem acento (catraca de i18n).
 */

const RASCUNHO_DO_NOME = "producao.nova.nome";
const RASCUNHO_DA_RECUSA = "producao.nova.recusa";
const CHAVE_DA_FALHA = "praca:nova";

/* O nome tinha o foco quando a bandeja desmontou (a largura que troca a arvore): a que volta pega de volta. */
let focoNoNomeAte = 0;
const VALIDADE_DO_FOCO_MS = 600;

function agora(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export type NovaPracaProps = {
  aoFechar: () => void;
  aoCriar: (praca: KitchenStation) => void;
  /** A bandeja voltou aberta sozinha (a largura trocou a arvore): o foco so vai ao nome se estava nele. */
  restaurada?: boolean;
};

/** O que a bandeja diz embaixo: a praca criada, ou a recusa (`envio` null: o nome curto, daqui, sem tentar). */
type Retorno = { tom: "ok"; texto: string } | { tom: "erro"; texto: string; envio: EnvioDaNova | null } | null;

export function NovaPraca({ aoFechar, aoCriar, restaurada = false }: NovaPracaProps) {
  const { t } = useTranslation();
  const { campos, coluna } = useCasa();
  const { visita } = coluna;
  const acoes = useAcoesDaProducao();
  const falha = useFalhaPorFora(CHAVE_DA_FALHA);
  const idDoNome = useId();
  /* A recusa do servidor desta visita volta com a bandeja que remonta, com o tipo que ela mandou. */
  const [guardada] = useState(() => lerRecusaDaNova(campos.lerRascunho(RASCUNHO_DA_RECUSA), visita));
  const [nome, setNomeCru] = useState(() => campos.lerRascunho(RASCUNHO_DO_NOME) ?? "");
  const [tipo, setTipo] = useState<KitchenStationType>(() => guardada?.envio.tipo ?? "KITCHEN");
  const [retorno, setRetorno] = useState<Retorno>(() => (guardada ? { tom: "erro", texto: guardada.texto, envio: guardada.envio } : null));
  const [gravando, setGravando] = useState(false);
  const [veioSozinha] = useState(restaurada);
  /* Um envio por vez: o "Tentar de novo" do lugar e o da pergunta de saida nao criam duas. */
  const emCurso = useRef(false);
  const campo = useRef<HTMLInputElement | null>(null);
  const setNome = (valor: string) => {
    setNomeCru(valor);
    campos.guardarRascunho(RASCUNHO_DO_NOME, valor || undefined);
  };
  /* A recusa sai do lugar (a pessoa mudou o que vai mandar): sai do selo tambem. */
  const limparRetorno = () => {
    if (retorno) setRetorno(null);
    falha.soltar();
  };

  /* Aberta agora, o foco vai ao nome; de volta sozinha (a largura), so se ele estava no nome. */
  useLayoutEffect(() => {
    const no = campo.current;
    const estava = agora() < focoNoNomeAte;
    focoNoNomeAte = 0;
    if (no && (!veioSozinha || estava)) no.focus();
    return () => {
      if (no && no.ownerDocument.activeElement === no) focoNoNomeAte = agora() + VALIDADE_DO_FOCO_MS;
    };
  }, [veioSozinha]);

  /* A recusa do servidor a vista mora na casa nesta visita (a bandeja que remonta a traz de volta); sem ela, sai. */
  const recusaAVista = retorno?.tom === "erro" && retorno.envio ? guardarRecusaDaNova(visita, { texto: retorno.texto, envio: retorno.envio }) : undefined;
  useEffect(() => {
    campos.guardarRascunho(RASCUNHO_DA_RECUSA, recusaAVista);
  }, [campos, recusaAVista]);

  const fechar = () => {
    falha.soltar();
    campos.guardarRascunho(RASCUNHO_DA_RECUSA, undefined);
    campos.guardarRascunho(RASCUNHO_DO_NOME, undefined);
    aoFechar();
  };

  const enviar = async (envio: EnvioDaNova) => {
    if (emCurso.current) return;
    emCurso.current = true;
    setGravando(true);
    try {
      const saida = await acoes.criar(envio.nome, envio.tipo);
      if (!saida.ok) {
        if (saida.erro) {
          setRetorno({ tom: "erro", texto: saida.erro, envio });
          /* A recusa no lugar acende o selo; o "Tentar de novo" da pergunta de saida refaz este envio. */
          falha.registrar(envio.nome, () => enviarAgora.current(envio));
        }
        return;
      }
      falha.soltar();
      setRetorno({ tom: "ok", texto: t("cardapio.casa.producao.nova.criou", { nome: saida.praca.name }) });
      setNome("");
      aoCriar(saida.praca);
      campo.current?.focus();
    } finally {
      emCurso.current = false;
      setGravando(false);
    }
  };
  const enviarAgora = useRef(enviar);
  enviarAgora.current = enviar;

  /* A recusa a vista e a falha no selo andam juntas: a que voltou com a bandeja (a largura) acende o selo de novo. */
  const retornoAgora = useRef(retorno);
  retornoAgora.current = retorno;
  useEffect(() => {
    const atual = retornoAgora.current;
    if (atual?.tom !== "erro" || !atual.envio) return;
    const envio = atual.envio;
    falha.registrar(envio.nome, () => enviarAgora.current(envio));
  }, [falha]);

  const criar = () => {
    if (emCurso.current) return;
    const limpo = nome.replace(/\s+/g, " ").trim();
    if (limpo.length < 2) {
      falha.soltar();
      setRetorno({ tom: "erro", texto: t("cardapio.casa.producao.nova.nomeCurto"), envio: null });
      campo.current?.focus();
      return;
    }
    void enviar({ nome: limpo, tipo });
  };

  const teclar = (evento: KeyboardEvent<HTMLInputElement>) => {
    if (evento.key === "Enter") {
      evento.preventDefault();
      criar();
    } else if (evento.key === "Escape") {
      evento.preventDefault();
      fechar();
    }
  };

  const recusado = retorno?.tom === "erro" ? retorno.envio : null;
  return (
    <section className="cda-prd-bandeja cda-prd-bandeja--nova" aria-labelledby={idDoNome} data-inv="8.criar L4 L4.nome.minimo">
      <label className="cda-prd-nova__rotulo" id={idDoNome} htmlFor={`${idDoNome}-campo`}>
        {t("cardapio.casa.producao.nova.rotulo")}
      </label>
      <span className="cda-prd-nova__nome cdf-ctl">
        <input
          ref={campo}
          id={`${idDoNome}-campo`}
          type="text"
          autoComplete="off"
          value={nome}
          maxLength={40}
          placeholder={t("cardapio.casa.producao.nova.marcador")}
          aria-invalid={retorno?.tom === "erro" && !retorno.envio ? true : undefined}
          data-campo="producao.nova"
          onChange={(evento) => {
            setNome(evento.target.value);
            limparRetorno();
          }}
          onKeyDown={teclar}
        />
      </span>
      <CasaSegmentado<KitchenStationType>
        rotulo={t("cardapio.casa.producao.nova.tipo")}
        opcoes={[
          { valor: "KITCHEN", rotulo: t("cardapio.casa.producao.tipo.KITCHEN") },
          { valor: "BAR", rotulo: t("cardapio.casa.producao.tipo.BAR") },
        ]}
        valor={tipo}
        onEscolher={(valor) => {
          if (valor === tipo) return;
          setTipo(valor);
          limparRetorno();
        }}
      />
      <span className="cda-prd-nova__acoes">
        <Button variant="secondary" state={gravando ? "loading" : "idle"} onClick={criar}>
          {t("cardapio.casa.producao.nova.criar")}
        </Button>
        <Button variant="ghost" onClick={fechar}>
          {t("cardapio.casa.producao.nova.fechar")}
        </Button>
      </span>
      {retorno?.tom === "erro" ? <RecusaDaProducao texto={retorno.texto} tentar={recusado ? () => void enviar(recusado) : null} /> : null}
      {retorno?.tom === "ok" ? (
        <p className="cda-prd-nova__criou" role="status">
          {retorno.texto}
        </p>
      ) : null}
    </section>
  );
}
