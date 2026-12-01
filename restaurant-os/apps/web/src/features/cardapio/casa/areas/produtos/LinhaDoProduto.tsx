import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { PRODUCT_PHOTO_ACCEPT } from "../../../../../lib/product-media-upload";
import { Button } from "../../../../../ui/components/Button";
import { formatTime } from "../../../../../ui/formatters";
import type { ActionField } from "../../../hooks/use-cardapio-actions";
import { CAMPO } from "../../../model/completude";
import { formatMoney } from "../../../model/dinheiro";
import type { HistoryEntry } from "../../../model/historico";
import { joinList } from "../../../model/texto";
import { CasaCampoDinheiro } from "../../casa-campos";
import { useCasa, type CasaChegada, type CasaContexto } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { limiteDaLente } from "../../coluna/ficha";
import { useGuardaDoPolegar } from "../../movimento/guarda-do-polegar";
import { estiloDoPavio, usePavio, useSegundosDoPavio } from "../../movimento/pavio";
import { anelQuandoOCampoChegar, useVeredito } from "../../movimento/veredito";
import { semMovimento } from "../../movimento/voo";
import { ChaveDeVenda } from "../../pecas/ChaveDeVenda";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { FotoMini } from "../../pecas/FotoMini";
import { IrPara } from "../../pecas/IrPara";
import { LinhaDaCasa, type EstadoDaLinha } from "../../pecas/LinhaDaCasa";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { PrecoMontado } from "../../pecas/PrecoMontado";
import {
  type EnvioEmCurso,
  useFotoDoProduto,
  useGravacao,
  useGravacaoDoCampo,
  useLigarNoLugar,
  useTextoDaFase,
  useTextosDaChave,
  useTextosDaFoto,
  useTextosDoCampo,
  useTextosDoDesfazer,
} from "../../use-gravacao";
import {
  fatosDosProdutos,
  listaDeSaboresDoProduto,
  RASCUNHO_DO_ABERTO,
  type AchadoDaBusca,
  type FatoDoProduto,
} from "./filtros";
import { segundaLinha, type ConsertoDaLinha, type ParteDaSegunda, type PrecoNoCanal, type SegundaLinha } from "./segunda-linha";
import { chaveDoErroDoDinheiro, palavrasDaVolta } from "./textos";
import "./produtos.css";

/*
 * A LINHA DO PRODUTO (conceito 4.2): a linha da casa (`LinhaDaCasa`, 72 =
 * 8 + a foto de 56 + 8) ligada as acoes de verdade. Da esquerda para a
 * direita: a foto (tocar abre o arquivo; arquivo solto e Ctrl+V tambem
 * valem), o nome (que abre o produto) e a 2a linha, o preco (o campo
 * compacto de 148; no produto montado, "a partir de R$ 60,90" que abre
 * Sabores na lista dele), a chave de venda com a palavra e "Editar". A foto
 * de 56 ja e o botao de trocar a foto, com o selo da camera (decisao 2 do
 * dono: nome em 1 linha e a 2a linha em 2 cabem nos 72); "Trocar foto" escrito
 * fica so no celular.
 *   - Nao vende: a 2a linha vira o motivo e o conserto, e a chave sai ("Nao
 *     vende" com o triangulo): bloqueio nao ganha botao.
 *   - Pausado: o nome riscado e a foto a 55% (a peca desenha).
 *   - Fora do cardapio: o preco e a chave viram "Fora do cardapio" e "Por de
 *     volta"; a foto e "Editar" ficam.
 *   - Sem `product.manage`: "Ver", o preco em leitura e so a palavra da chave.
 *   - O retorno mora na propria linha: "Salvo as 19:41 - Desfazer" (o preco, a
 *     chave), "Foto nova - Desfazer", "Enviando a foto nova - Cancelar" e, na
 *     volta do produto, "Mudou preco e descricao - Desfazer".
 * `encurtada` e a linha do Inicio: a foto, o nome com a seta, a 2a linha e
 * UMA acao a direita (a chave, se nada for pedido).
 * A linha nao tem embrulho: as linhas sao irmas dentro da folha (o fio de 1
 * px entre elas e da peca). Quem quer saber da linha tocada ouve o toque na
 * lista (`data-produto`).
 * Comentario sem acento (catraca de i18n).
 */

export type LinhaDoProdutoProps = {
  produto: Product;
  /** A linha curta do Inicio: foto, nome, 2a linha e uma acao de 44 a direita. */
  encurtada?: boolean;
  /** A 2a linha pedida por quem usa (o motivo, a categoria); sem isto, a 2a linha de Produtos. */
  segunda?: ReactNode;
  /** Curta: a acao a direita (o campo de preco, "Por foto"); sem isto, a chave de venda. */
  acao?: ReactNode;
  /* ---- o que so Produtos passa ---- */
  fato?: FatoDoProduto;
  /** O que a busca achou neste produto (o sabor). */
  achado?: AchadoDaBusca | null;
  /** As lojas onde vende (so em "Todas as marcas"). */
  lojas?: readonly string[];
  precosNoCanal?: readonly PrecoNoCanal[];
  /** A caixa de marcar do lote ("Selecionar"). */
  marcando?: { marcado: boolean; aoMarcar: (marcado: boolean) => void } | null;
  /** A regua do lote aberta: o antes e o depois no lugar do campo. */
  previa?: { antes: number; depois: number } | null;
  atual?: boolean;
  /** A serie do "Proximo (4 de 12)" ao abrir o produto. */
  serie?: CasaChegada["serie"];
  /** As mudancas feitas no produto que acabou de fechar (o veredito da volta). */
  realce?: readonly number[] | null;
  /** O produto que acabou de nascer na linha de criacao (o veredito de 1400 ms). */
  recemCriado?: boolean;
  /**
   * A troca veio de um lote: sem movimento (o risco do nome e a foto trocam
   * secos, pela `cdk-prow--seco` da peca). Vale tambem na curta: o Inicio a
   * passa depois de um gesto de varias linhas (o teto de 3).
   */
  trocaSeca?: boolean;
  /** "Por de volta" respondeu (o palco diz a frase: a linha sai de "Fora do cardapio"). */
  aoPorDeVolta?: (produto: Product, voltou: boolean, motivo: string | null) => void;
  /**
   * A linha do celular (conceito 9): em cima a foto, o nome e o preco em
   * leitura (o preco muda dentro do produto); embaixo a chave a esquerda e,
   * a direita, "Trocar foto" e "Editar".
   */
  celular?: boolean;
};

/** A mudanca mais nova deste produto que tem o Desfazer no lugar (preco, venda, foto). */
function mudancaRecente(entradas: readonly HistoryEntry[], produtoId: string): HistoryEntry | null {
  const entrada = entradas.find((item) => item.productId === produtoId);
  if (!entrada) return null;
  return entrada.kind === "price" || entrada.kind === "availability" || entrada.kind === "image" ? entrada : null;
}

/** A recusa que mora na linha: a frase e, quando o que falhou pode ir de novo, o "Tentar de novo". */
type ErroDaLinha = { texto: string; tentar: (() => void) | null };

/**
 * A frase do servidor para um campo deste produto, ou null: o 403 vira a frase
 * da conceito 4.11 ("Seu perfil nao pode mudar isto."); o resto fica como o
 * servidor disse (a casa ja traduz a recusa).
 */
function useRecusaDoCampo(produtoId: string, campo: ActionField): string | null {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const texto = actions.errorOf(produtoId, campo);
  if (!texto) return null;
  return actions.shortErrorOf(produtoId, campo) === t("cardapio.errors.short.permission") ? t("cardapio.casa.estado.semPermissao") : texto;
}

/**
 * Registra como tentar de novo a falha a vista desta chave ("produto:ID:price"),
 * para o "Tentar de novo" da pergunta de saida (o contrato de
 * `gravacao.registrarTentativa`); tira o registro quando a falha some.
 */
function useTentativaNoLugar(chave: string, ativa: boolean, tentar: () => void) {
  const { gravacao } = useCasa();
  const registrar = gravacao.registrarTentativa;
  useEffect(() => {
    if (!ativa) return;
    return registrar(chave, tentar);
  }, [registrar, chave, ativa, tentar]);
}

export function LinhaDoProduto(props: LinhaDoProdutoProps) {
  const { produto, encurtada = false } = props;
  const ctx = useCasa();
  const { t, i18n } = useTranslation();
  const { data, prontidao, conexoes, pode, actions, historico } = ctx;
  const nome = produto.name;

  /* O fato chega pronto da lista; o Inicio (sem a lista) calcula o deste
     produto, com o limite do nome da lente (o mesmo da lista e do cartao de
     Canais, `limiteDaLente`). */
  const limite = limiteDaLente(conexoes, ctx.lojaDaLente, data.lens.enabled);
  const fatoProprio = useMemo(
    () =>
      props.fato
        ? null
        : (fatosDosProdutos({
            produtos: [produto],
            views: data.views,
            porProduto: prontidao.porProduto,
            gruposPorId: data.groupsById,
            pracas: data.stations,
            limiteDoNome: limite,
          }).get(produto.id) ?? null),
    [props.fato, produto, data.views, prontidao.porProduto, data.groupsById, data.stations, limite],
  );
  const fato = props.fato ?? fatoProprio;
  const segunda = useMemo<SegundaLinha | null>(
    () =>
      fato
        ? segundaLinha({ fato, pracas: data.stations, lojas: props.lojas ?? [], precosNoCanal: props.precosNoCanal ?? [], achado: props.achado ?? null })
        : null,
    [fato, data.stations, props.lojas, props.precosNoCanal, props.achado],
  );

  const rotuloDaRemocao = useMemo(() => ({ key: "cardapio.casa.produtos.historico.foto", params: { name: nome } }), [nome]);
  const foto = useFotoDoProduto(produto, actions, rotuloDaRemocao);
  const fase = useTextoDaFase();
  const precoGravacao = useGravacao(useRecusaDoCampo(produto.id, "price"));
  const vendaGravacao = useGravacao(useRecusaDoCampo(produto.id, "availability"));
  const textosDoCampo = useTextosDoCampo();
  const textosDaChave = useTextosDaChave(nome);
  const temFoto = Boolean(produto.imageUrl);
  const textosDaFoto = useTextosDaFoto(nome, temFoto);
  const [erroDoPreco, setErroDoPreco] = useState<string | null>(null);
  const entradaDeArquivo = useRef<HTMLInputElement | null>(null);
  const fotoDaLinha = useRef<HTMLSpanElement | null>(null);
  const veredito = useVeredito();
  const { acender } = veredito;

  /* O "Tentar de novo" da pergunta de saida ("1 mudanca nao foi salva: preco
     de Kuat 2 litros.") refaz o que esta linha gravou. A foto se registra na
     casa ("foto:produto:ID"). */
  const precoFalhou = precoGravacao.gravacao?.estado === "erro";
  const vendaFalhou = vendaGravacao.gravacao?.estado === "erro";
  useTentativaNoLugar(`produto:${produto.id}:price`, precoFalhou, precoGravacao.tentar);
  useTentativaNoLugar(`produto:${produto.id}:availability`, vendaFalhou, vendaGravacao.tentar);

  /* A recusa mora na 2a linha, na ordem: o preco (o formato daqui ou a frase
     do servidor), a venda que nao pegou e a foto que nao subiu ou nao gravou.
     "Tentar de novo" so onde mandar de novo pode dar certo. */
  const naoSalvo = textosDoCampo.naoSalvo;
  /* O campo de preco so mora na linha comprida, no cardapio, sem a previa do lote e fora do produto montado. */
  const campoDePreco = !encurtada && !props.celular && pode.editar && Boolean(fato?.noCardapio) && !props.previa && !fato?.montado;
  const erroDoPrecoAVista = campoDePreco ? erroDoPreco : null;
  let erroDaLinha: ErroDaLinha | null = null;
  if (erroDoPrecoAVista) {
    const doServidor = precoGravacao.gravacao?.estado === "erro" ? (precoGravacao.gravacao.mensagem ?? naoSalvo) : null;
    erroDaLinha = {
      texto: erroDoPrecoAVista,
      tentar: doServidor !== null && doServidor === erroDoPrecoAVista ? precoGravacao.tentar : null,
    };
  } else if (vendaGravacao.gravacao?.estado === "erro") {
    erroDaLinha = { texto: vendaGravacao.gravacao.mensagem ?? naoSalvo, tentar: vendaGravacao.tentar };
  } else if (foto.erroDoEnvio) {
    const tentavel = foto.erroDoEnvio === "rede" || foto.erroDoEnvio === "muitos";
    erroDaLinha = { texto: textosDaFoto.erro(foto.erroDoEnvio), tentar: tentavel ? foto.tentar : null };
  } else if (foto.gravacao?.estado === "erro") {
    erroDaLinha = { texto: foto.gravacao.mensagem ?? naoSalvo, tentar: foto.tentar };
  }

  /* O veredito verde: o produto novo que pousou e a linha que voltou do produto. */
  const temRealce = Boolean(props.realce?.length);
  useEffect(() => {
    if (props.recemCriado || temRealce) acender();
  }, [props.recemCriado, temRealce, acender]);

  const envio = foto.envio;
  const rotuloDaFoto = temFoto ? t("cardapio.casa.comum.foto.trocarDe", { nome }) : t("cardapio.casa.comum.foto.porEm", { nome });

  /* A lista guarda quem ela abriu: a volta rola ate esta linha (o Inicio, encurtado, nao). */
  const abrir = () => {
    if (!encurtada) ctx.campos.guardarRascunho(RASCUNHO_DO_ABERTO, produto.id);
    ctx.abrirProduto(produto.id, { serie: props.serie ?? null, miniatura: fotoDaLinha.current });
  };
  const preCarregar = () => ctx.preCarregar("produto");
  const escolherArquivo = () => {
    if (!envio) entradaDeArquivo.current?.click();
  };

  /* O campo de arquivo do "Trocar foto" escrito (escondido): so o celular o tem. No computador o unico campo
     da linha e o `.cdk-ph__arquivo` da FotoMini (a foto e o botao, decisao 2). */
  const entradaDaFoto = pode.editar ? (
    <input
      ref={entradaDeArquivo}
      className="cda-pro-arquivo"
      type="file"
      accept={PRODUCT_PHOTO_ACCEPT}
      tabIndex={-1}
      hidden
      onChange={(evento) => {
        const arquivo = evento.target.files?.[0];
        evento.target.value = "";
        if (arquivo && !envio) void foto.enviar(arquivo);
      }}
    />
  ) : null;
  /* A linha de 72 (decisao 2 do dono): a FotoMini de 56 e o botao de trocar a
     foto, com o selo da camera; "Trocar foto" nao mora mais na linha, e o
     envio ("Enviando a foto nova - Cancelar") fica na 2a linha. */
  const fotoMini = (
    <span ref={fotoDaLinha} className="cda-pro-foto" data-inv="2.enviar 2.trocar">
      <FotoMini
        tamanho={56}
        url={produto.imageUrl}
        nome={nome}
        envio={envio ? { fase: fase(envio), porcento: envio.porcento } : null}
        aoArquivo={pode.editar ? (arquivo) => void foto.enviar(arquivo) : undefined}
        rotulo={rotuloDaFoto}
      />
    </span>
  );

  /* O nome abre o produto: o texto e desenho (o leitor de tela ouve o botao) e
     o botao cobre a coluna do nome, com o alvo de 44 sem crescer a linha. */
  const textoDoNome = encurtada ? t("cardapio.casa.produtos.linha.nomeComSeta", { nome }) : nome;
  const nomeDaLinha = (
    <>
      <span className="cda-pro-nome__texto" aria-hidden="true">
        {textoDoNome}
      </span>
      <button
        type="button"
        className="cda-pro-nome__abrir"
        data-inv="A8"
        aria-label={textoDoNome}
        onClick={abrir}
        onFocus={preCarregar}
        onPointerEnter={(evento) => {
          if (evento.pointerType === "mouse") preCarregar();
        }}
      />
    </>
  );

  /* A recusa vence a 2a linha pedida por quem usa (o Inicio): a falha fica no lugar. */
  const textoDaSegunda =
    erroDaLinha || !props.segunda ? (
      <SegundaDaLinha
        produto={produto}
        segunda={segunda}
        erro={erroDaLinha}
        tentar={textosDoCampo.tentar}
        envio={envio}
        aoCancelarEnvio={foto.cancelar}
        realce={props.realce ?? null}
        entradas={historico.entries}
        idioma={i18n.language}
      />
    ) : (
      props.segunda
    );

  const venda = fato?.venda ?? null;
  const bloqueio = segunda?.tipo === "motivo" ? t(segunda.frase.key, segunda.frase.params) : null;
  const gravandoVenda = vendaGravacao.gravacao?.estado === "gravando";
  const trocarVenda = (ligado: boolean) => {
    if (gravandoVenda) return;
    void vendaGravacao.gravar(
      () => actions.setAvailability(produto, ligado),
      () => !actions.isPending(produto.id),
    );
  };
  const chaveDaLinha = !pode.editar ? (
    <span className={`cdk-sale cdk-sale--lista${produto.isAvailable ? " is-on" : " is-off"}`}>
      <span className="cdk-sale__palavra">
        {venda === "naoVende" ? textosDaChave.naoVende : produto.isAvailable ? textosDaChave.vendendo : textosDaChave.pausado}
      </span>
    </span>
  ) : venda === "naoVende" ? (
    <span className="cda-pro-chave" data-inv="K3">
      <ChaveDeVenda nome={nome} ligado={produto.isAvailable} modo="lista" bloqueio={bloqueio} rotulos={textosDaChave} aoTrocar={trocarVenda} />
    </span>
  ) : (
    <span className="cda-pro-chave" data-inv="1.pausar K1 6.pausar">
      <ChaveDeVenda
        nome={nome}
        ligado={produto.isAvailable}
        modo="lista"
        gravacao={vendaGravacao.gravacao}
        rotulos={textosDaChave}
        aoTrocar={trocarVenda}
      />
    </span>
  );

  const estado: EstadoDaLinha = !fato?.noCardapio ? "normal" : venda === "naoVende" ? "naoVende" : venda === "pausado" ? "pausado" : "normal";

  if (encurtada) {
    return (
      <LinhaDaCasa
        foto={fotoMini}
        nome={nomeDaLinha}
        segunda={textoDaSegunda}
        acoes={props.acao ?? (fato?.noCardapio ? chaveDaLinha : null)}
        estado={estado}
        produto={produto.id}
        classe={`cda-pro-linha cda-pro-linha--curta ${veredito.classe}`}
        trocaSeca={props.trocaSeca}
      />
    );
  }

  let precoNaLinha: ReactNode = null;
  if (fato && !fato.noCardapio) {
    precoNaLinha = <span className="cda-pro-fora">{t("cardapio.casa.produtos.linha.foraDoCardapio")}</span>;
  } else if (fato && props.previa) {
    /* A previa no lugar do campo (144 x 44): "de R$ 34,90" pequeno em cima e o
       preco novo embaixo, numero lido (papel P: Hanken tabular 16/700),
       alinhado com os campos das outras linhas da coluna. */
    const de = formatMoney(props.previa.antes);
    const para = formatMoney(props.previa.depois);
    precoNaLinha = (
      <span className="cda-pro-previa">
        <span className="ros-sr-only">{t("cardapio.casa.produtos.linha.previa", { de, para })}</span>
        <span className="cda-pro-previa__de" aria-hidden="true">
          {t("cardapio.casa.produtos.linha.previaDe", { preco: de })}
        </span>
        <span className="cda-pro-previa__para" aria-hidden="true">
          {para}
        </span>
      </span>
    );
  } else if (fato?.montado) {
    const lista = listaDeSaboresDoProduto(produto, data.groupsById);
    precoNaLinha = (
      <PrecoMontado
        centavos={fato.preco}
        aPartirDe={t("cardapio.casa.comum.aPartirDe")}
        rotulo={t("cardapio.casa.produtos.linha.mudarNosSabores", { nome })}
        aoAbrir={() => ctx.ir({ area: "sabores", lista }, { chegada: { veioDe: "produtos" } })}
      />
    );
  } else if (fato && !pode.editar) {
    precoNaLinha = <span className="cda-pro-preco-leitura">{formatMoney(produto.priceCents)}</span>;
  } else if (fato) {
    precoNaLinha = (
      <span className="cda-pro-campo" data-inv="1.preco N.preco-zero">
        <CasaCampoDinheiro
          variante="compacto"
          rotuloAcessivel={t("cardapio.casa.comum.dinheiro.precoDe", { nome })}
          centavos={produto.priceCents > 0 ? produto.priceCents : null}
          zero="recusa"
          chave={`produtos.preco:${produto.id}`}
          vizinho="produtos.preco"
          gravacao={precoGravacao.gravacao}
          textos={textosDoCampo}
          erroDe={(codigo) => t(chaveDoErroDoDinheiro(codigo))}
          aoErro={setErroDoPreco}
          onGravar={(centavos) => {
            if (centavos === null) return;
            void precoGravacao.gravar(
              () => actions.setPrice(produto, centavos),
              () => !actions.isPending(produto.id),
            );
          }}
        />
      </span>
    );
  }

  let vendaNaLinha: ReactNode = null;
  if (fato?.noCardapio) vendaNaLinha = chaveDaLinha;
  else if (fato && pode.editar) vendaNaLinha = <PorDeVolta produto={produto} aoResponder={props.aoPorDeVolta} />;

  /* "Trocar foto" escrito so no celular (a linha de 72 do computador nao o tem: a foto e o botao). */
  const acaoDaFoto = pode.editar ? (
    <>
      <Button
        variant="ghost"
        className="cda-pro-trocar"
        data-inv="2.trocar 2.enviar"
        aria-label={rotuloDaFoto}
        aria-busy={envio ? true : undefined}
        iconLeft={<Camera size={16} aria-hidden="true" />}
        onClick={escolherArquivo}
      >
        {envio ? fase(envio) : temFoto ? t("cardapio.casa.comum.foto.trocar") : t("cardapio.casa.comum.foto.por")}
      </Button>
      {entradaDaFoto}
    </>
  ) : null;

  const editar = (
    <Button
      variant="ghost"
      className="cda-pro-editar"
      data-inv="1.editar A9"
      aria-label={pode.editar ? t("cardapio.casa.produtos.linha.editarNome", { nome }) : t("cardapio.casa.produtos.linha.verNome", { nome })}
      onClick={abrir}
      onFocus={preCarregar}
      onPointerEnter={(evento) => {
        if (evento.pointerType === "mouse") preCarregar();
      }}
    >
      {pode.editar ? t("cardapio.casa.comum.editar") : t("cardapio.casa.comum.ver")}
    </Button>
  );

  const marcar = props.marcando ? (
    <label className="cda-pro-marcar">
      <input
        type="checkbox"
        checked={props.marcando.marcado}
        aria-label={t("cardapio.casa.produtos.linha.marcar", { nome })}
        onChange={(evento) => props.marcando?.aoMarcar(evento.target.checked)}
      />
    </label>
  ) : undefined;

  if (props.celular) {
    /* Celular: o preco em leitura embaixo do nome; a chave desce para a esquerda
       do 2o andar e os dois botoes vao a direita (a 3a fileira, abaixo de 384,
       e da folha da area). */
    let precoLido: ReactNode = null;
    if (fato && !fato.noCardapio) precoLido = <span className="cda-pro-fora">{t("cardapio.casa.produtos.linha.foraDoCardapio")}</span>;
    else if (fato?.montado)
      precoLido = (
        <span className="cda-pro-mpreco">
          <span className="cda-pro-mpreco__de">{t("cardapio.casa.comum.aPartirDe")}</span>
          {formatMoney(fato.preco)}
        </span>
      );
    else if (fato) precoLido = <span className="cda-pro-mpreco">{formatMoney(produto.priceCents)}</span>;
    return (
      <LinhaDaCasa
        foto={fotoMini}
        nome={nomeDaLinha}
        segunda={
          <>
            {precoLido}
            <SegundaDaLinha
              produto={produto}
              segunda={segunda}
              erro={erroDaLinha}
              tentar={textosDoCampo.tentar}
              envio={envio}
              aoCancelarEnvio={foto.cancelar}
              realce={props.realce ?? null}
              entradas={historico.entries}
              idioma={i18n.language}
              soEstados
            />
          </>
        }
        acaoDaFoto={vendaNaLinha}
        venda={
          <span className="cda-pro-mbotoes">
            {acaoDaFoto}
            {editar}
          </span>
        }
        estado={estado}
        atual={props.atual}
        marcar={marcar}
        produto={produto.id}
        classe={`cda-pro-linha cda-pro-mlinha ${veredito.classe}`}
        trocaSeca={props.trocaSeca}
      />
    );
  }

  return (
    <LinhaDaCasa
      foto={fotoMini}
      nome={nomeDaLinha}
      segunda={textoDaSegunda}
      preco={precoNaLinha}
      venda={vendaNaLinha}
      acoes={editar}
      estado={estado}
      atual={props.atual}
      marcar={marcar}
      produto={produto.id}
      classe={`cda-pro-linha ${veredito.classe}`}
      trocaSeca={props.trocaSeca}
    />
  );
}

/* ---------- "Por de volta" ---------- */

function PorDeVolta({ produto, aoResponder }: { produto: Product; aoResponder?: LinhaDoProdutoProps["aoPorDeVolta"] }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const gravacao = useGravacaoDoCampo(actions.errorOf(produto.id, "active"), `produto:${produto.id}:active`);
  const gravando = gravacao.gravacao?.estado === "gravando";
  return (
    <Button
      variant="ghost"
      className="cda-pro-de-volta"
      data-inv="1.ativo C10.volta-pausado"
      aria-label={t("cardapio.casa.produtos.linha.porDeVoltaNome", { nome: produto.name })}
      aria-busy={gravando || undefined}
      onClick={() => {
        if (gravando) return;
        void gravacao
          .gravar(
            () => actions.restaurar(produto),
            () => !actions.isPending(produto.id),
          )
          .then((voltou) => aoResponder?.(produto, voltou, voltou ? null : actions.errorOf(produto.id, "active")));
      }}
    >
      {t("cardapio.casa.produtos.linha.porDeVolta")}
    </Button>
  );
}

/* ---------- a 2a linha ---------- */

type SegundaDaLinhaProps = {
  produto: Product;
  segunda: SegundaLinha | null;
  /** A recusa a vista (o preco, a venda ou a foto), com o "Tentar de novo" quando ha. */
  erro: ErroDaLinha | null;
  /** "Tentar de novo". */
  tentar: string;
  envio: EnvioEmCurso | null;
  aoCancelarEnvio: () => void;
  realce: readonly number[] | null;
  entradas: readonly HistoryEntry[];
  idioma: string;
  /** So os estados (o erro, o envio, o retorno e o motivo de nao vender): o celular nao tem a 2a linha inteira. */
  soEstados?: boolean;
};

function SegundaDaLinha({ produto, segunda, erro, tentar, envio, aoCancelarEnvio, realce, entradas, idioma, soEstados = false }: SegundaDaLinhaProps) {
  const { t } = useTranslation();
  /* Retorno no lugar (a recusa do Desfazer, aqui e no MudouNaVolta): o nome curto (`nomeCurto`, regua unica 11). */
  const nome = nomeCurto(produto.name);
  const textosDoDesfazer = useTextosDoDesfazer(nome);
  const recente = mudancaRecente(entradas, produto.id);
  const { vivo } = usePavio(recente?.id ?? null, recente?.at);
  const daVolta = useMemo(() => (realce?.length ? entradas.filter((entrada) => realce.includes(entrada.id)) : []), [realce, entradas]);
  const separador = t("cardapio.casa.comum.separador");

  if (erro) {
    /* O "Tentar de novo" (44 de alvo) desce e sobe 12 por fora: a 2a linha nao cresce por ele. */
    return (
      <span className="cda-pro-segunda cda-pro-segunda--erro" role="alert" data-inv="A7">
        {erro.texto}
        {erro.tentar ? (
          <>
            {" "}
            <button type="button" className="cdf-field__retry cda-pro-tentar" onClick={erro.tentar}>
              <RefreshCw size={16} aria-hidden="true" />
              {tentar}
            </button>
          </>
        ) : null}
      </span>
    );
  }
  if (envio) return <EnviandoAFoto cancelavel={!envio.gravando} aoCancelar={aoCancelarEnvio} separador={separador} />;
  if (recente && vivo && recente.status === "open") {
    const fotoNova = recente.kind === "image" && Boolean(recente.after.imageUrl);
    const textos = fotoNova ? { ...textosDoDesfazer, salvoAs: () => t("cardapio.casa.produtos.linha.fotoNova") } : textosDoDesfazer;
    return (
      <span className="cda-pro-segunda cda-pro-segunda--retorno" data-inv="A7">
        <DesfazerNoLugar entrada={recente} hora={formatTime(recente.at)} textos={textos} />
      </span>
    );
  }
  if (daVolta.length) return <MudouNaVolta entradas={daVolta} idioma={idioma} nome={nome} separador={separador} />;
  if (!segunda) return null;
  if (segunda.tipo === "motivo") {
    return (
      <span className="cda-pro-segunda cda-pro-segunda--motivo" data-inv="A7 A7.motivo">
        <MotivoDaLinha produto={produto} frase={t(segunda.frase.key, segunda.frase.params)} conserto={segunda.conserto} separador={separador} />
      </span>
    );
  }
  if (soEstados) return null;
  /* Na ordem da conta; o preco de antes vai riscado no lugar dele. */
  const partes: ReactNode[] = [];
  for (const parte of segunda.partes) {
    if (parte.tipo === "antes") {
      partes.push(<s className="cda-pro-antes">{t("cardapio.casa.produtos.linha.antes", { preco: formatMoney(parte.centavos) })}</s>);
      continue;
    }
    const texto = textoDaParte(parte, t, idioma);
    if (texto) partes.push(texto);
  }
  if (!partes.length && !segunda.falta) return null;
  const ponto = <span className="cda-pro-ponto" aria-hidden="true">{` ${separador} `}</span>;
  return (
    <span className="cda-pro-segunda" data-inv="A7">
      {partes.map((parte, indice) => (
        <span key={indice} className="cda-pro-parte">
          {indice > 0 ? ponto : null}
          {parte}
        </span>
      ))}
      {segunda.falta ? (
        <span className="cda-pro-parte cda-pro-parte--falta">
          {partes.length ? ponto : null}
          {t(segunda.falta.key, segunda.falta.params)}
        </span>
      ) : null}
    </span>
  );
}

type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string;

/** O texto de cada parte da 2a linha (o preco de antes e riscado: quem desenha cuida dele). */
function textoDaParte(parte: Exclude<ParteDaSegunda, { tipo: "antes" }>, t: Traduzir, idioma: string): string | null {
  switch (parte.tipo) {
    case "lojas":
      return joinList(idioma, parte.nomes);
    case "escolhas":
      return parte.mais
        ? t("cardapio.casa.produtos.linha.escolhasMais", { grupos: parte.grupos.join(", "), count: parte.mais })
        : joinList(idioma, parte.grupos);
    case "praca":
      if (parte.nome && parte.minutos) return t("cardapio.casa.produtos.linha.pracaETempo", { praca: parte.nome, min: parte.minutos });
      if (parte.minutos) return t("cardapio.casa.produtos.linha.tempo", { min: parte.minutos });
      return parte.nome;
    case "margem":
      return t("cardapio.casa.produtos.linha.margem", { porcento: parte.porcento });
    case "canal":
      return parte.loja
        ? t("cardapio.casa.produtos.linha.canalDaLoja", { loja: parte.loja, preco: formatMoney(parte.centavos) })
        : t("cardapio.casa.produtos.linha.canal", { preco: formatMoney(parte.centavos) });
    case "sabor":
      return parte.mais
        ? t("cardapio.casa.produtos.linha.saborMais", { nome: parte.nome, count: parte.mais })
        : t("cardapio.casa.produtos.linha.sabor", { nome: parte.nome });
    default:
      return null;
  }
}

/**
 * "Enviando a foto nova - Cancelar": o Cancelar arma 300 ms depois de
 * aparecer e some quando a foto ja subiu e o produto esta gravando (dai em
 * diante nao ha o que cancelar).
 */
function EnviandoAFoto({ cancelavel, aoCancelar, separador }: { cancelavel: boolean; aoCancelar: () => void; separador: string }) {
  const { t } = useTranslation();
  const armado = useGuardaDoPolegar(cancelavel ? "enviando" : null);
  return (
    <span className="cda-pro-segunda cda-pro-segunda--retorno" data-inv="A7">
      <span>{t("cardapio.casa.produtos.linha.enviandoFoto")}</span>
      {cancelavel ? (
        <>
          <span className="cda-pro-ponto" aria-hidden="true">{` ${separador} `}</span>
          <button
            type="button"
            className="cda-pro-acao-texto"
            aria-label={t("cardapio.casa.comum.foto.cancelar")}
            aria-disabled={armado ? undefined : true}
            onClick={() => {
              if (armado) aoCancelar();
            }}
          >
            {t("cardapio.casa.produtos.linha.cancelar")}
          </button>
        </>
      ) : null}
    </span>
  );
}

/** O fio do pavio da volta: o estilo e lido quando o fio aparece (o atraso desconta o que ja passou). */
function FioDaVolta({ desde }: { desde: number }) {
  const [estilo] = useState(() => estiloDoPavio(desde));
  return <span className="cdk-undo__fuse cdk-pavio" style={estilo} aria-hidden="true" />;
}

/**
 * "Mudou preco e descricao - Desfazer (5s)": o veredito da volta do produto
 * (conceito 4.3, rodape), no desenho do Desfazer da casa (`cdk-undo`: o texto
 * sublinhado, o pavio de 3 px; sem movimento, os segundos escritos),
 * desfazendo tudo junto. Os 5 s contam da VOLTA (a montagem), nao da
 * gravacao: a pessoa fica no produto o tempo que quiser, e a linha diz o que
 * mudou quando ela volta.
 */
function MudouNaVolta({ entradas, idioma, nome, separador }: { entradas: readonly HistoryEntry[]; idioma: string; nome: string; separador: string }) {
  const { t } = useTranslation();
  const { historico } = useCasa();
  const ultima = entradas[0] ?? null;
  const [voltou] = useState(() => Date.now());
  const { armado, vivo } = usePavio(ultima?.id ?? null, voltou);
  const segundos = useSegundosDoPavio(ultima?.id ?? null, vivo, voltou);
  const escrito = semMovimento();
  const [recusado, setRecusado] = useState(false);
  const textos = useTextosDoDesfazer(nome);
  if (!ultima || !vivo) return null;
  const lista = joinList(idioma, palavrasDaVolta(entradas).map((chave) => t(chave)));
  const abertas = entradas.filter((entrada) => entrada.status === "open" || entrada.status === "failed");
  return (
    <span className="cda-pro-segunda cda-pro-segunda--retorno" data-inv="A7">
      <span className="cdk-undo" role="status">
        <span className="cdk-undo__quando">{t("cardapio.casa.produtos.volta.mudou", { lista })}</span>
        {abertas.length && !recusado ? (
          <>
            <span className="cdk-undo__ponto" aria-hidden="true">
              {separador}
            </span>
            <button
              type="button"
              className="cdk-undo__botao"
              aria-disabled={armado ? undefined : true}
              onClick={() => {
                if (!armado) return;
                void historico.desfazerVarios(abertas).then((resultado) => {
                  if (resultado.recusadas.length || resultado.falharam.length) setRecusado(true);
                });
              }}
            >
              {escrito ? textos.desfazerEm(segundos) : textos.desfazer}
              {escrito ? null : <FioDaVolta key={ultima.id} desde={voltou} />}
            </button>
          </>
        ) : null}
        {recusado && textos.recusado ? <span className="cdk-undo__recusado">{textos.recusado}</span> : null}
      </span>
    </span>
  );
}

/* ---------- o motivo e o conserto ---------- */

function MotivoDaLinha({ produto, frase, conserto, separador }: { produto: Product; frase: string; conserto: ConsertoDaLinha | null; separador: string }) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { pode, actions } = ctx;
  const desistir = useRef<(() => void) | null>(null);
  useEffect(() => () => desistir.current?.(), []);
  const ponto = <span className="cda-pro-ponto" aria-hidden="true">{` ${separador} `}</span>;

  if (conserto?.tipo === "campo" && pode.editar) {
    /* O preco mora na linha: tocar na frase leva o foco ao campo ao lado. O
       resto dos campos mora no produto, que abre. */
    const naLinha = conserto.campo === CAMPO.preco;
    const campo = `produtos.${conserto.campo}:${produto.id}`;
    return (
      <button
        type="button"
        className="cda-pro-motivo cda-pro-motivo--botao"
        onClick={() => {
          if (!naLinha) {
            ctx.abrirProduto(produto.id);
            return;
          }
          desistir.current?.();
          desistir.current = anelQuandoOCampoChegar(campo);
          ctx.campos.focar(campo);
        }}
      >
        {frase}
      </button>
    );
  }
  const motivo = <span className="cda-pro-motivo">{frase}</span>;
  if (!conserto || conserto.tipo === "campo" || !pode.editar) return motivo;
  if (conserto.tipo === "ir") {
    const destino = conserto.destino;
    return (
      <>
        {motivo}
        {ponto}
        <IrPara rotulo={t(conserto.rotulo.key, conserto.rotulo.params)} aoIr={() => ctx.ir(destino, { chegada: { veioDe: "produtos" } })} />
      </>
    );
  }
  if (conserto.tipo === "ligar") {
    return (
      <>
        {motivo}
        {ponto}
        <LigarNaLinha entidade={conserto.entidade} id={conserto.id} rotulo={t(conserto.rotulo.key, conserto.rotulo.params)} />
      </>
    );
  }
  return (
    <>
      {motivo}
      {ponto}
      <PorNumaCategoria produto={produto} rotulo={t(conserto.rotulo.key, conserto.rotulo.params)} gravar={actions.setField} />
    </>
  );
}

/**
 * "Ligar" no lugar (`useLigarNoLugar`, o mesmo da cabeca do produto aberto):
 * liga a categoria ou a praca ali mesmo; a recusa fica na linha com "Tentar
 * de novo" (o alvo de 44 desce e sobe 12 por fora: a linha nao cresce).
 */
function LigarNaLinha({ entidade, id, rotulo }: { entidade: "categoria" | "praca"; id: string; rotulo: string }) {
  const { t } = useTranslation();
  const { ligar, recusa, tentar } = useLigarNoLugar(entidade, id);
  return (
    <>
      {recusa ? (
        <span className="cda-pro-recusado" role="alert">
          {recusa}{" "}
          <button type="button" className="cdf-field__retry cda-pro-tentar" onClick={tentar}>
            <RefreshCw size={16} aria-hidden="true" />
            {t("cardapio.casa.comum.tentarDeNovo")}
          </button>
        </span>
      ) : (
        <IrPara rotulo={rotulo} aoIr={ligar} />
      )}
    </>
  );
}

/** "Por numa categoria" (o produto sem categoria dentro de uma marca): o painel preso com as categorias da loja. */
function PorNumaCategoria({ produto, rotulo, gravar }: { produto: Product; rotulo: string; gravar: CasaContexto["actions"]["setField"] }) {
  const { t } = useTranslation();
  const { data } = useCasa();
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <button type="button" ref={setAncora} className="cdk-go" aria-expanded={aberto} aria-haspopup="menu" onClick={() => setAberto((antes) => !antes)}>
        {rotulo}
      </button>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => setAberto(false)} rotulo={t("cardapio.casa.produtos.linha.escolherCategoria")}>
        {data.categories.map((categoria) => (
          <ItemDoPainel
            key={categoria.id}
            escolhido={produto.categoryId === categoria.id}
            aoEscolher={() => {
              setAberto(false);
              void gravar(
                produto,
                "category",
                { categoryId: categoria.id },
                { key: "cardapio.casa.produtos.historico.categoria", params: { name: produto.name, categoria: categoria.name } },
              );
            }}
          >
            {categoria.isActive ? categoria.name : t("cardapio.casa.produtos.lote.desligada", { nome: categoria.name })}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </>
  );
}
