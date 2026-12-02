import { useCallback, useState } from "react";
import { ChevronDown, RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { linhaDaPendencia, maisMotivos, rotuloDoConserto, type Pendencia } from "../../../model/completude";
import { useCasa, useSegundaOnda, type CasaBlocoId } from "../../casa-contexto";
import { CabecaDaCasa } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { anelQuandoOCampoChegar } from "../../movimento/veredito";
import { ChaveDeVenda } from "../../pecas/ChaveDeVenda";
import { IrPara } from "../../pecas/IrPara";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import type { ParteDoProduto } from "../../pecas/PartesDoProduto";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useGravacao, useGravacaoDoCampo, useLigarNoLugar, useTextosDaChave } from "../../use-gravacao";
import { useNomeAoVivo } from "./ao-vivo";
import { LinhaDaRecusa } from "./pecas-do-produto";
import { campoDoConserto, fraseDasLojas, quandoMudou, RELOGIO_DA_FILIAL } from "./regras-do-produto";
import { useErroDoCampo, useJuntar, useLojasDoProduto, useMotivosDoProduto, useTraduzir } from "./use-produto-aberto";

/*
 * A CABECA DO PRODUTO ABERTO (conceito 4.3; regua unica 4.7): no computador
 * e a cabeca unica da casa (`CabecaDaCasa`), fora do cartao do editor.
 *   Faixa de 52: "< Produtos" (fantasma de 44 com o rotulo a vista, que diz
 *   de onde se veio: "< Inicio", "< Sabores"), o nome (T, Space Grotesk
 *   xl/700, que acompanha o campo enquanto a pessoa digita e quebra em 2
 *   linhas sem cortar; pausado, riscado) e a direita "Mudou hoje, 19:41" (de
 *   `updatedAt`, no calendario da filial; so fora do estreito) e a chave de
 *   venda sozinha ("Vendendo" em verde).
 *   Linha de baixo (nunca some): a meta ("Partes" quando a lista de partes
 *   nao cabe na coluna da foto, o olho com a categoria e onde o produto vende,
 *   "Vende na Caserita e na Dom Vitorio, pela categoria Pizzas Tradicionais.
 *   Preco e pausa valem nas duas.", com "Mudar"; no estreito, "Mudou hoje" no
 *   comeco da frase), os selos da 2a onda, a recusa da chave e o "Nao vende".
 *   Nao vende: uma linha a mais em aviso forte com o triangulo e o primeiro
 *   motivo ("Nao vende: Bordas nao tem opcao a venda - Ver Bordas"); com mais
 *   motivos, "e mais 2 motivos" abre a lista no lugar. A chave sai da faixa
 *   ate o conserto (cada informacao uma vez: nada de um segundo "Nao vende").
 * Os lugares da 2a onda (conceito 8.1, secao 6; K7 e K8), so na bancada e no
 * prototipo, numa fileira so de selos de 24: "Quem mudou" (fora do estreito),
 * "Volta quando?" (a pausa com hora para voltar, so onde ha chave) e "Pausar
 * so numa loja" (a pausa por loja, quando ha a frase das lojas).
 * Fora do cardapio, a chave vira a frase "Ponha de volta para vender". Sem
 * permissao de mudar, a palavra do estado sem chave.
 * Comentario sem acento (catraca de i18n).
 */

export type CabecaDoProdutoProps = {
  produto: Product;
  /** Editor ate 1000 (1366): "Mudou hoje" desce para a linha 3. */
  estreito: boolean;
  /** As partes, quando moram na cabeca ("Partes"); null quando estao na coluna da foto. */
  partes: readonly ParteDoProduto[] | null;
  parteAVista: CasaBlocoId | null;
  aoIrParte: (parte: CasaBlocoId) => void;
  aoVoltar: () => void;
  /** O id do titulo (o editor e nomeado por ele). */
  tituloId: string;
  /**
   * Camada 3 do celular: o voltar e o nome moram na cabeca da casca do
   * celular; aqui ficam a chave, "Mudou hoje", a frase curta das lojas (cabe
   * em 2 linhas a 360) e o "Nao vende".
   */
  celular?: boolean;
};

export function CabecaDoProduto({ produto, estreito, partes, parteAVista, aoIrParte, aoVoltar, tituloId, celular = false }: CabecaDoProdutoProps) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { pode, chegada, lugar, data, campos } = ctx;
  const traduzir = useTraduzir();
  const juntar = useJuntar();
  const segundaOnda = useSegundaOnda();
  const motivos = useMotivosDoProduto(produto.id);
  const impedem = motivos.filter((motivo) => motivo.nivel === "naoVende");
  const lojas = useLojasDoProduto(produto);
  const vivo = useNomeAoVivo(produto.id);
  const [motivosAbertos, setMotivosAbertos] = useState(false);
  const [partesAbertas, setPartesAbertas] = useState(false);
  const [ancoraDasPartes, setAncoraDasPartes] = useState<HTMLButtonElement | null>(null);
  const guardarAncora = useCallback((caixa: HTMLSpanElement | null) => setAncoraDasPartes(caixa?.querySelector<HTMLButtonElement>("button") ?? null), []);

  /* O nome ao vivo so vale enquanto o campo tem rascunho na casa. */
  const nome = vivo !== null && campos.lerRascunho(`produto.nome:${produto.id}`) !== undefined ? vivo : produto.name;
  const categoria = (produto.categoryId ? data.allCategories.find((item) => item.id === produto.categoryId)?.name : null) ?? produto.category?.name ?? null;
  const origem = areaDe(chegada.veioDe ?? lugar.area);
  const mudou = traduzir(quandoMudou(produto.updatedAt, RELOGIO_DA_FILIAL));
  const comLojas = data.lens.enabled;
  const frase = comLojas
    ? traduzir(fraseDasLojas(lojas, (nomes) => juntar(nomes.map((loja) => t("cardapio.casa.produto.cabeca.naLoja", { loja }))), celular))
    : null;
  const pausado = produto.isActive && !produto.isAvailable;
  const primeiro = impedem[0] ?? null;
  const mais = maisMotivos(ctx.prontidao, produto.id);
  /* Os lugares da 2a onda que mudam a venda: so para quem muda o cardapio, e a pausa com hora so onde ha chave. */
  const ondaDaVolta = segundaOnda && pode.editar && produto.isActive && !primeiro;
  const ondaDaLoja = segundaOnda && pode.editar && Boolean(frase);
  const selo = t("cardapio.casa.comum.segundaOnda");
  /* Os selos da 2a onda numa fileira so de 24 (forma "selo"), na linha de baixo: "Quem mudou" fora do estreito, "Volta quando?" e "Pausar so numa loja". */
  const quemMudou = segundaOnda && !estreito ? <SegundaOnda forma="selo" rotulo={t("cardapio.casa.produto.cabeca.quemMudou")} selo={selo} /> : null;
  const voltaQuando = ondaDaVolta ? <SegundaOnda forma="selo" rotulo={t("cardapio.casa.produto.cabeca.voltaQuando")} selo={selo} /> : null;
  const pausaPorLoja = ondaDaLoja ? <SegundaOnda forma="selo" rotulo={t("cardapio.casa.produto.cabeca.pausaPorLoja")} selo={selo} /> : null;
  /* A chave mora na faixa (52); a recusa dela (pausar ou voltar a vender que
     o servidor nao aceitou) fica escrita na linha de baixo, com "Tentar de novo":
     a chave volta sozinha e, sem a frase, a pessoa nao saberia. */
  const venda = useGravacaoDoCampo(useErroDoCampo(produto.id, "availability"), `produto:${produto.id}:availability`);
  const recusaDaVenda =
    !primeiro && venda.gravacao?.estado === "erro" ? (venda.gravacao.mensagem ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : null;

  const olho = <span className="cda-ed-olho cda-ed-cabeca__olho">{categoria ?? t("cardapio.casa.produto.cabeca.semCategoria")}</span>;
  const chave = primeiro ? null : <ChaveDoProduto produto={produto} venda={venda} />;
  const botaoDasPartes = partes ? (
    <span ref={guardarAncora} className="cda-ed-ancora">
      <Button
        variant="ghost"
        className="cda-ed-partes-botao"
        aria-haspopup="menu"
        aria-expanded={partesAbertas}
        data-inv="C3 C4"
        iconRight={<ChevronDown size={16} aria-hidden="true" />}
        onClick={() => setPartesAbertas((antes) => !antes)}
      >
        {t("cardapio.casa.produto.partes.botao")}
      </Button>
    </span>
  ) : null;
  const linhaDasLojas =
    frase || (estreito && mudou) ? (
      <p className="cda-ed-lojas" data-inv="F7 S5">
        {estreito && mudou ? <span className="cda-ed-mudou">{mudou}</span> : null}
        {estreito && mudou && frase ? <span aria-hidden="true">{` ${t("cardapio.casa.comum.separador")} `}</span> : null}
        {frase}
        {frase && pode.editar && produto.categoryId ? (
          <>
            {" "}
            <IrPara
              rotulo={t("cardapio.casa.produto.cabeca.mudar")}
              descricao={t("cardapio.casa.produto.cabeca.mudarRotulo", { categoria: categoria ?? "" })}
              aoIr={() => ctx.ir({ area: "categorias", categoria: produto.categoryId }, { chegada: { foco: `categorias.marcas:${produto.categoryId}` } })}
            />
          </>
        ) : null}
      </p>
    ) : null;
  const ondas =
    quemMudou || voltaQuando || pausaPorLoja ? (
      <div className="cda-ed-cabeca__ondas cdk-wave2-fileira">
        {quemMudou}
        {voltaQuando}
        {pausaPorLoja}
      </div>
    ) : null;
  const recusa = <LinhaDaRecusa texto={recusaDaVenda} tentar={t("cardapio.casa.comum.tentarDeNovo")} aoTentar={venda.tentar} />;
  const naoVende = primeiro ? (
    <div className="cda-ed-naovende" data-inv="C5 C5.ordem">
      <p className="cda-ed-naovende__linha">
        <TriangleAlert className="cda-ed-naovende__ic" size={16} aria-hidden="true" />
        <span>{traduzir(linhaDaPendencia(primeiro))}</span>
        <ConsertoDaPendencia produto={produto} pendencia={primeiro} />
        {mais ? (
          <button type="button" className="cda-ed-naovende__mais" aria-expanded={motivosAbertos} onClick={() => setMotivosAbertos((antes) => !antes)}>
            {t(mais.key, mais.params)}
          </button>
        ) : null}
      </p>
      {motivosAbertos && impedem.length > 1 ? (
        <ul className="cda-ed-naovende__lista" aria-label={t("cardapio.casa.produto.cabeca.motivos", { nome: produto.name })}>
          {impedem.slice(1).map((motivo) => (
            <li key={motivo.id} className="cda-ed-naovende__item">
              <span>{traduzir(linhaDaPendencia(motivo))}</span>
              <ConsertoDaPendencia produto={produto} pendencia={motivo} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  ) : null;
  const painelDasPartes = partes ? (
    <PainelPreso ancora={ancoraDasPartes} aberto={partesAbertas} aoFechar={() => setPartesAbertas(false)} rotulo={t("cardapio.casa.produto.partes.titulo")}>
      {partes.map((parte) => (
        <ItemDoPainel
          key={parte.id}
          escolhido={parte.id === parteAVista}
          detalhe={parte.estado === "rascunho" ? t("cardapio.casa.comum.naoSalvo") : (parte.valor ?? undefined)}
          aoEscolher={() => {
            setPartesAbertas(false);
            aoIrParte(parte.id as CasaBlocoId);
          }}
        >
          {parte.nome}
        </ItemDoPainel>
      ))}
    </PainelPreso>
  ) : null;

  /* Camada 3 do celular: o voltar e o nome moram na cabeca da casca; aqui, a fileira do olho e da chave e o resto embaixo. */
  if (celular) {
    return (
      <div className="cda-ed-cabeca cda-ed-cabeca--celular" data-inv="D2 C2">
        <div className="cda-ed-cabeca__linha">
          {olho}
          {chave ? <span className="cda-ed-cabeca__direita">{chave}</span> : null}
        </div>
        {linhaDasLojas}
        {ondas}
        {recusa}
        {naoVende}
      </div>
    );
  }

  /* No computador, a cabeca unica da casa (regua unica 4.7): na faixa de 52, o voltar com o rotulo a vista, o nome e as acoes; embaixo, a linha que nunca some. */
  const direita = (!estreito && mudou) || chave ? (
    <span className="cda-ed-cabeca__direita">
      {!estreito && mudou ? (
        <span className="cda-ed-mudou" data-inv="C4">
          {mudou}
        </span>
      ) : null}
      {chave}
    </span>
  ) : null;
  return (
    <>
      <CabecaDaCasa
        id={tituloId}
        titulo={nome}
        tituloClasse={pausado ? "cda-ed-nome cda-ed-nome--pausado" : "cda-ed-nome"}
        classe="cda-ed-cabeca"
        voltar={{ rotulo: t("cardapio.casa.voltarPara", { lugar: t(origem.rotulo) }), aoVoltar, classe: "cda-ed-voltar" }}
        acoes={direita}
        abaixo={
          <>
            <div className="cda-ed-cabeca__meta" data-inv="D2 C2">
              {botaoDasPartes}
              {olho}
              {linhaDasLojas}
            </div>
            {ondas}
            {recusa}
            {naoVende}
          </>
        }
      />
      {painelDasPartes}
    </>
  );
}

/**
 * A chave de venda da cabeca (sozinha), a frase de quem esta fora do cardapio
 * ou a palavra so de leitura. O produto que nao vende nao tem chave: a linha a
 * mais da cabeca ja diz o motivo (quem chama nem monta esta peca). A gravacao
 * vem da cabeca, que escreve a recusa no fim dela.
 */
function ChaveDoProduto({ produto, venda }: { produto: Product; venda: ReturnType<typeof useGravacao> }) {
  const { t } = useTranslation();
  const { pode, actions } = useCasa();
  const rotulos = useTextosDaChave(produto.name);
  const { gravacao, gravar } = venda;
  if (!produto.isActive) {
    return (
      <span className="cda-ed-chave-lida" data-inv="C9">
        {t("cardapio.casa.produto.cabeca.ponhaDeVolta")}
      </span>
    );
  }
  if (!pode.editar) {
    return (
      <span className="cda-ed-chave-lida" data-inv="C9">
        {produto.isAvailable ? rotulos.vendendo : rotulos.pausado}
      </span>
    );
  }
  return (
    <span className="cda-ed-chave" data-inv="C9">
      <ChaveDeVenda
        nome={produto.name}
        ligado={produto.isAvailable}
        modo="sozinha"
        gravacao={gravacao}
        rotulos={rotulos}
        aoTrocar={(ligado) => {
          void gravar(() => actions.setAvailability(produto, ligado), () => !actions.isPending(produto.id));
        }}
      />
    </span>
  );
}

/**
 * O conserto ao lado do motivo (o rotulo da prontidao: "Ver Bordas", "Por
 * numa categoria", "Ligar"): o campo deste produto recebe o foco e acende o
 * anel ambar; a categoria e a praca desligadas ligam ali mesmo, como na linha
 * de Produtos (`useLigarNoLugar`: o produto continua a vista); os outros levam
 * ao lugar onde se conserta. Sem rotulo (o preco, o tempo), o proprio campo
 * no bloco ja e o conserto.
 */
function ConsertoDaPendencia({ produto, pendencia }: { produto: Product; pendencia: Pendencia }) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const rotulo = rotuloDoConserto(pendencia, "linha");
  if (!rotulo || !ctx.pode.editar) return null;
  const conserto = pendencia.conserto;
  const separador = <span aria-hidden="true">{` ${t("cardapio.casa.comum.separador")} `}</span>;
  if (conserto.tipo === "ligar") {
    return (
      <>
        {separador}
        <LigarNaCabeca entidade={conserto.entidade} id={conserto.id} rotulo={t(rotulo.key, rotulo.params)} />
      </>
    );
  }
  const consertar = () => {
    if (conserto.tipo === "campo") {
      const campo = campoDoConserto(conserto.campo, produto.id);
      anelQuandoOCampoChegar(campo);
      ctx.campos.focar(campo);
    } else {
      ctx.ir(conserto.destino, conserto.foco ? { chegada: { foco: conserto.foco } } : undefined);
    }
  };
  return (
    <>
      {separador}
      <IrPara rotulo={t(rotulo.key, rotulo.params)} aoIr={consertar} />
    </>
  );
}

/**
 * "Ligar" na linha de nao vende: liga a categoria ou a praca no lugar; a
 * recusa fica na propria linha com "Tentar de novo" (o alvo de 44 desce e
 * sobe 13 por fora: a linha nao cresce), o mesmo que a pergunta de saida roda.
 */
function LigarNaCabeca({ entidade, id, rotulo }: { entidade: "categoria" | "praca"; id: string; rotulo: string }) {
  const { t } = useTranslation();
  const { ligar, recusa, tentar } = useLigarNoLugar(entidade, id);
  if (!recusa) return <IrPara rotulo={rotulo} aoIr={ligar} />;
  return (
    <span className="cda-ed-naovende__recusa" role="alert">
      {recusa}{" "}
      <button type="button" className="cdf-field__retry cda-ed-naovende__tentar" onClick={tentar}>
        <RefreshCw size={16} aria-hidden="true" />
        {t("cardapio.casa.comum.tentarDeNovo")}
      </button>
    </span>
  );
}
