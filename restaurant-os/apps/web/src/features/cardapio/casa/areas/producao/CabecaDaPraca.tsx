import { useId, useMemo, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, KitchenStationType, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { CasaCampo, CasaCampoTexto, CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { ChaveDeVenda, type TextosDaChave } from "../../pecas/ChaveDeVenda";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacao, useTextosDoCampo } from "../../use-gravacao";
import { consequenciaDeDesligar, entradaDepoisDe, loteDepoisDe, padraoDepoisDaTroca, tiposDoSegmentado, trocaDeOrdem } from "./perguntas";
import { FraseDaProducao, RecusaDaProducao, SalvoDaProducao } from "./RecusaDaProducao";
import { useAcoesDaProducao } from "./use-producao";

/*
 * A CABECA DA PRACA (conceito 4.7): o nome em Space Grotesk 16/700 (K) com
 * a pilula "Padrao" na praca padrao; o tipo e "34 produtos - 32 vendendo"
 * em M 12/600 apagado (frase, nao contagem pura: fora do mono); a chave
 * "Ligada" (a da casa, sozinha, com a palavra no x do nome) e "Editar". A
 * praca desligada diz "Desligada - os 12 nao vendem"
 * com o triangulo (impede vender), sem faixa ambar.
 * Desligar pergunta no lugar (foco em Manter; Esc mantem), pela regra de
 * `stationOffEffect`: a ultima ligada esgota a loja publica inteira; a padrao
 * trava os dela e passa o papel adiante. A pergunta conta a filial (a praca
 * e uma so para todas as lojas) e, com a lente numa loja, diz o alcance
 * primeiro ("em todas as lojas"). A pergunta de mudar a padrao confirma em
 * tonal (o confirmar sem perigo da PerguntaNoLugar), entao o lider "Nova
 * praca" continua o dourado da vista (conceito 4.0: o dourado so muda de
 * dono para tarefa local, como o lote).
 * A recusa da ordem mora na casa ("station:ID:lote"): aparece na cabeca de
 * cada praca que o servidor recusou, tambem depois de remontar, e o "Tentar
 * de novo" reenvia so os itens recusados do gesto, como a pergunta de saida.
 * A cabeca abre no lugar (sem gaveta): Nome, Tipo [Cozinha | Bar], Ordem
 * (esquerda e direita; se a padrao muda, pergunta), "Pausar os 34 produtos
 * da praca", a impressora em 2a onda e "Fechar".
 * Comentario sem acento (catraca de i18n).
 */

/* Os campos que cada pedido grava (a entrada do historico do Desfazer casa por eles). */
const CAMPOS_DO_NOME = ["name"] as const;
const CAMPOS_DO_TIPO = ["type"] as const;

const TIPO: Readonly<Record<KitchenStationType, string>> = {
  KITCHEN: "cardapio.casa.producao.tipo.KITCHEN",
  BAR: "cardapio.casa.producao.tipo.BAR",
  GRILL: "cardapio.casa.producao.tipo.GRILL",
  DESSERT: "cardapio.casa.producao.tipo.DESSERT",
  COFFEE: "cardapio.casa.producao.tipo.COFFEE",
  OTHER: "cardapio.casa.producao.tipo.OTHER",
};

export type CabecaDaPracaProps = {
  praca: KitchenStation;
  produtos: readonly Product[];
  /** Quantos desta praca vendem na lente (a contagem da cabeca). */
  vendendo: number;
  /** Quantos desta praca vendem em todas as lojas (o que desligar trava de fato). */
  vendendoNaFilial: number;
  padrao: boolean;
  pracas: readonly KitchenStation[];
  /** Quantos produtos estao sem praca propria em todas as lojas (vao para a padrao). */
  soltos: number;
  /** A lente esta numa loja: a pergunta diz "em todas as lojas". */
  todasAsLojas: boolean;
  /** A posicao da praca na fileira (o mover para a esquerda e a direita). */
  indice: number;
  total: number;
  aberta: boolean;
  aoAbrir: (aberta: boolean) => void;
  idDoNome: string;
};

type Pergunta = { tipo: "desligar" } | { tipo: "padrao"; passo: -1 | 1; nova: KitchenStation } | null;

export function CabecaDaPraca({
  praca,
  produtos,
  vendendo,
  vendendoNaFilial,
  padrao,
  pracas,
  soltos,
  todasAsLojas,
  indice,
  total,
  aberta,
  aoAbrir,
  idDoNome,
}: CabecaDaPracaProps) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const acoes = useAcoesDaProducao();
  const textos = useTextosDoCampo();
  const editar = pode.editar;
  const venda = useGravacao(acoes.errorOf("station", praca.id, "active"), `catalogo:station:${praca.id}:active`);
  const [pergunta, setPergunta] = useState<Pergunta>(null);
  const [movendo, setMovendo] = useState(false);
  /* A recusa da ordem e a da casa (sobrevive a remontar); o tentar e o do gesto guardado. */
  const recusaDaOrdem = acoes.errorOf("station", praca.id, "lote");
  const temTentativa = recusaDaOrdem !== null && acoes.temTentativaDaOrdem(praca.id);

  const rotulos = useMemo<TextosDaChave>(
    () => ({
      vendendo: t("cardapio.casa.producao.bandeja.ligada"),
      pausado: t("cardapio.casa.producao.bandeja.desligada"),
      naoVende: t("cardapio.casa.producao.bandeja.desligada"),
      vender: t("cardapio.casa.producao.bandeja.ligar", { nome: praca.name }),
    }),
    [t, praca.name],
  );

  const gravando = venda.gravacao?.estado === "gravando";
  const ligar = (ligada: boolean) => {
    void venda.gravar(() => acoes.ligar(praca, ligada), () => !acoes.isPending(praca.id)).then(() => setPergunta(null));
  };
  const trocar = (ligada: boolean) => {
    if (gravando) return;
    if (!ligada) setPergunta({ tipo: "desligar" });
    else ligar(true);
  };

  const moverDeVez = (passo: -1 | 1) => {
    setPergunta(null);
    setMovendo(true);
    void acoes.mover(praca, passo).finally(() => setMovendo(false));
  };
  const mover = (passo: -1 | 1) => {
    if (movendo) return;
    const nova = padraoDepoisDaTroca(pracas, trocaDeOrdem(pracas, praca.id, passo));
    if (nova) setPergunta({ tipo: "padrao", passo, nova });
    else moverDeVez(passo);
  };
  const tentarOrdem = () => {
    if (movendo) return;
    setMovendo(true);
    void acoes.tentarOrdem(praca.id).finally(() => setMovendo(false));
  };

  const quantos = produtos.length;
  const contagem = t("cardapio.casa.producao.bandeja.contagem", {
    produtos: quantos ? t("cardapio.casa.producao.bandeja.produtos", { count: quantos }) : t("cardapio.casa.producao.bandeja.nenhumProduto"),
    vendendo: vendendo ? t("cardapio.casa.producao.bandeja.vendendo", { count: vendendo }) : t("cardapio.casa.producao.bandeja.nenhumVendendo"),
  });
  const erroDaVenda = venda.gravacao?.estado === "erro" ? (venda.gravacao.mensagem ?? textos.naoSalvo) : null;

  let caixaDaPergunta = null;
  if (pergunta?.tipo === "desligar") {
    const frase = consequenciaDeDesligar(praca, pracas, vendendoNaFilial, soltos);
    caixaDaPergunta = (
      <div className="cda-prd-pergunta" data-inv="L6 L6.ultima L6.padrao T11">
        <PerguntaNoLugar
          pergunta={t(todasAsLojas ? "cardapio.casa.producao.perguntas.desligarTodas" : "cardapio.casa.producao.perguntas.desligar", { nome: praca.name })}
          consequencia={t(frase.key, frase.params)}
          manter={t("cardapio.casa.producao.perguntas.manterLigada")}
          confirmar={t("cardapio.casa.producao.perguntas.simDesligar")}
          perigo
          confirmando={gravando}
          aoManter={() => setPergunta(null)}
          aoConfirmar={() => ligar(false)}
        />
      </div>
    );
  } else if (pergunta?.tipo === "padrao") {
    const consequencia = soltos
      ? t("cardapio.casa.producao.perguntas.padrao", { nova: pergunta.nova.name, count: soltos })
      : t("cardapio.casa.producao.perguntas.padraoNenhum", { nova: pergunta.nova.name });
    caixaDaPergunta = (
      <div className="cda-prd-pergunta" data-inv="L6.padrao">
        <PerguntaNoLugar
          pergunta={t(todasAsLojas ? "cardapio.casa.producao.perguntas.mudarPadraoTodas" : "cardapio.casa.producao.perguntas.mudarPadrao")}
          consequencia={consequencia}
          manter={t("cardapio.casa.producao.perguntas.manter")}
          confirmar={t("cardapio.casa.producao.perguntas.simMudar")}
          confirmando={movendo}
          aoManter={() => setPergunta(null)}
          aoConfirmar={() => moverDeVez(pergunta.passo)}
        />
      </div>
    );
  }

  return (
    <header className={aberta ? "cda-prd-cabeca cda-prd-cabeca--aberta" : "cda-prd-cabeca"} aria-busy={movendo || undefined}>
      <div className="cda-prd-cabeca__titulo">
        <h3 className="cda-prd-cabeca__nome" id={idDoNome}>
          {praca.name}
        </h3>
        {padrao ? (
          <span className="cdk-pill" data-inv="L5">
            {t("cardapio.casa.producao.bandeja.padrao")}
          </span>
        ) : null}
      </div>
      <p className="cda-prd-cabeca__meta">
        <span className="cda-prd-cabeca__tipo">{t(TIPO[praca.type])}</span>
        <span className="cda-prd-cabeca__conta" data-inv="L2">
          {contagem}
        </span>
      </p>
      {!praca.isActive ? (
        <p className="cda-prd-cabeca__aviso" data-inv="L3 L3.travados">
          <TriangleAlert size={16} aria-hidden="true" />
          {quantos ? t("cardapio.casa.producao.bandeja.desligadaAviso", { count: quantos }) : t("cardapio.casa.producao.bandeja.desligadaNenhum")}
        </p>
      ) : null}
      <div className="cda-prd-cabeca__acoes">
        <span className="cda-prd-cabeca__chave" data-inv="8.ligar L5">
          {editar ? (
            <ChaveDeVenda nome={praca.name} ligado={praca.isActive} modo="sozinha" gravacao={venda.gravacao} rotulos={rotulos} aoTrocar={trocar} />
          ) : (
            <span className={praca.isActive ? "cda-prd-estado cda-prd-estado--ligada" : "cda-prd-estado"}>{praca.isActive ? rotulos.vendendo : rotulos.pausado}</span>
          )}
        </span>
        {editar ? (
          <Button
            variant="ghost"
            className="cda-prd-cabeca__editar"
            aria-expanded={aberta}
            aria-label={aberta ? t("cardapio.casa.producao.bandeja.fechar", { nome: praca.name }) : t("cardapio.casa.producao.bandeja.abrir", { nome: praca.name })}
            data-inv="8.renomear L7"
            onClick={() => aoAbrir(!aberta)}
          >
            {t("cardapio.casa.producao.bandeja.editar")}
          </Button>
        ) : null}
      </div>
      {erroDaVenda ? <RecusaDaProducao texto={erroDaVenda} tentar={venda.tentar} /> : null}
      {recusaDaOrdem ? <RecusaDaProducao texto={recusaDaOrdem} tentar={temTentativa ? tentarOrdem : null} /> : null}
      {caixaDaPergunta}
      {aberta && editar ? (
        <PracaAberta praca={praca} produtos={produtos} indice={indice} total={total} aoMover={mover} movendo={movendo} aoFechar={() => aoAbrir(false)} />
      ) : null}
    </header>
  );
}

type PracaAbertaProps = {
  praca: KitchenStation;
  produtos: readonly Product[];
  indice: number;
  total: number;
  aoMover: (passo: -1 | 1) => void;
  movendo: boolean;
  aoFechar: () => void;
};

/** A cabeca aberta no lugar: Nome, Tipo, Ordem, "Pausar os 34 produtos da praca", a impressora (2a onda) e "Fechar". */
function PracaAberta({ praca, produtos, indice, total, aoMover, movendo, aoFechar }: PracaAbertaProps) {
  const { t } = useTranslation();
  const { historico } = useCasa();
  const acoes = useAcoesDaProducao();
  const textos = useTextosDoCampo();
  const idDoTipo = useId();
  const idDaOrdem = useId();
  const nome = useGravacao(acoes.errorOf("station", praca.id, "name"), `catalogo:station:${praca.id}:name`);
  const tipo = useGravacao(acoes.errorOf("station", praca.id, "type"), `catalogo:station:${praca.id}:type`);
  const [nomeGravado, setNomeGravado] = useState<number | null>(null);
  const [tipoGravado, setTipoGravado] = useState<number | null>(null);
  const [lote, setLote] = useState<{ desde: number; ids: readonly string[]; frase: string; acao: "pause" | "resume" } | null>(null);
  const [recusaDoLote, setRecusaDoLote] = useState<{ texto: string; tentar: () => void } | null>(null);
  const [rodando, setRodando] = useState(false);

  const vendendo = produtos.filter((produto) => produto.isAvailable);
  const pausados = produtos.filter((produto) => !produto.isAvailable);
  const acao: "pause" | "resume" | null = vendendo.length ? "pause" : pausados.length ? "resume" : null;
  const alvos = acao === "pause" ? vendendo : pausados;

  const rodarLote = async (qual: "pause" | "resume", lista: readonly Product[]) => {
    if (rodando) return;
    setLote(null);
    setRecusaDoLote(null);
    const desde = historico.entries[0]?.id ?? 0;
    setRodando(true);
    try {
      const saida = await acoes.pausarOuVoltar(qual, lista);
      if (!saida) return;
      const manter = new Set(saida.keepIds);
      const feitos = lista.filter((produto) => !manter.has(produto.id));
      const razao = saida.lines.find((linha) => linha.tone === "bad")?.params?.reason;
      const motivo = typeof razao === "string" ? razao : textos.naoSalvo;
      if (feitos.length) {
        const chave = qual === "pause" ? "cardapio.casa.producao.aberta.pausou" : "cardapio.casa.producao.aberta.voltou";
        setLote({ desde, ids: feitos.map((produto) => produto.id), frase: t(chave, { count: feitos.length, nome: praca.name }), acao: qual });
      }
      if (manter.size) {
        const restantes = lista.filter((produto) => manter.has(produto.id));
        setRecusaDoLote({
          texto: feitos.length
            ? t("cardapio.casa.producao.aberta.loteParcial", { count: feitos.length, total: lista.length, motivo })
            : t("cardapio.casa.producao.aberta.loteFalhou", { motivo }),
          tentar: () => void rodarLote(qual, restantes),
        });
      }
    } finally {
      setRodando(false);
    }
  };

  const tipos = tiposDoSegmentado(praca.type).map((valor) => ({ valor, rotulo: t(TIPO[valor]) }));
  /* Cada selo e frase com a entrada do proprio pedido: o tipo gravado depois do nome nao toma o Desfazer do nome. */
  const entradaDoNome = nomeGravado !== null ? entradaDepoisDe(historico.entries, nomeGravado, praca.id, CAMPOS_DO_NOME) : null;
  const entradaDoTipo = tipoGravado !== null ? entradaDepoisDe(historico.entries, tipoGravado, praca.id, CAMPOS_DO_TIPO) : null;
  const entradaDoLote = lote ? loteDepoisDe(historico.entries, lote.desde, lote.ids, lote.acao) : null;

  return (
    <div
      className="cda-prd-aberta"
      role="group"
      aria-label={t("cardapio.casa.producao.aberta.rotulo", { nome: praca.name })}
      data-inv="8.renomear L7 L4.nome.minimo"
      data-simetria="livre"
    >
      <div className="cda-prd-aberta__campo">
        <CasaCampoTexto
          rotulo={t("cardapio.casa.producao.aberta.nome")}
          valor={praca.name}
          max={40}
          chave={`producao.nome:${praca.id}`}
          gravacao={nome.gravacao}
          textos={textos}
          aviso={(rascunho) => (rascunho.trim().length < 2 ? t("cardapio.casa.producao.aberta.nomeCurto") : null)}
          aposSalvo={entradaDoNome ? <SalvoDaProducao nome={praca.name} entrada={entradaDoNome} /> : undefined}
          onGravar={(valor) => {
            if (valor.trim().length < 2) return;
            const desde = historico.entries[0]?.id ?? 0;
            void nome.gravar(() => acoes.renomear(praca, valor), () => !acoes.isPending(praca.id)).then((ok) => {
              if (ok) setNomeGravado(desde);
            });
          }}
        />
      </div>
      <div className="cda-prd-aberta__campo">
        <CasaCampo
          id={idDoTipo}
          rotulo={t("cardapio.casa.producao.aberta.tipo")}
          gravacao={tipo.gravacao}
          textos={textos}
          onTentar={tipo.tentar}
          aposSalvo={entradaDoTipo ? <SalvoDaProducao nome={praca.name} entrada={entradaDoTipo} /> : undefined}
        >
          <CasaSegmentado<KitchenStationType>
            rotulo={t("cardapio.casa.producao.aberta.tipo")}
            opcoes={tipos}
            valor={praca.type}
            chave={`producao.tipo:${praca.id}`}
            onEscolher={(valor) => {
              if (valor === praca.type) return;
              const desde = historico.entries[0]?.id ?? 0;
              void tipo.gravar(() => acoes.mudarTipo(praca, valor), () => !acoes.isPending(praca.id)).then((ok) => {
                if (ok) setTipoGravado(desde);
              });
            }}
          />
        </CasaCampo>
      </div>
      <div className="cda-prd-aberta__campo" role="group" aria-labelledby={idDaOrdem}>
        <span className="cda-prd-aberta__rotulo" id={idDaOrdem}>
          {t("cardapio.casa.producao.aberta.ordem")}
        </span>
        <span className="cda-prd-aberta__ordem">
          <Button variant="ghost" aria-disabled={indice === 0 || movendo ? true : undefined} onClick={() => indice > 0 && !movendo && aoMover(-1)}>
            {t("cardapio.casa.producao.aberta.esquerda")}
          </Button>
          <Button variant="ghost" aria-disabled={indice >= total - 1 || movendo ? true : undefined} onClick={() => indice < total - 1 && !movendo && aoMover(1)}>
            {t("cardapio.casa.producao.aberta.direita")}
          </Button>
        </span>
      </div>
      <div className="cda-prd-aberta__acoes">
        {acao ? (
          <Button variant="secondary" className="cda-prd-aberta__lote" data-inv="N.pausar-categoria" state={rodando ? "loading" : "idle"} onClick={() => void rodarLote(acao, alvos)}>
            {acao === "pause" ? t("cardapio.casa.producao.aberta.pausarOs", { count: alvos.length }) : t("cardapio.casa.producao.aberta.voltarOs", { count: alvos.length })}
          </Button>
        ) : null}
        <Button variant="ghost" className="cda-prd-aberta__fechar" onClick={aoFechar}>
          {t("cardapio.casa.producao.aberta.fechar")}
        </Button>
      </div>
      {lote ? <FraseDaProducao frase={lote.frase} entrada={entradaDoLote} /> : null}
      {recusaDoLote ? <RecusaDaProducao texto={recusaDoLote.texto} tentar={recusaDoLote.tentar} /> : null}
      <SegundaOnda rotulo={t("cardapio.casa.producao.aberta.impressora")} frase={t("cardapio.casa.producao.aberta.impressoraFrase")} selo={t("cardapio.casa.comum.segundaOnda")} />
    </div>
  );
}
