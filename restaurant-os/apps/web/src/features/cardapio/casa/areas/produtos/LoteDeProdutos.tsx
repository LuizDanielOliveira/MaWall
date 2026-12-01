import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Category, KitchenStation, Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { ConfirmDialog } from "../../../../../ui/components/ConfirmDialog";
import { sortCategories } from "../../../model/agrupar";
import { joinList } from "../../../model/texto";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { conexoesQuePublicam, nomeCurto } from "../../coluna/alcance";
import { BarraDoLote } from "../../pecas/BarraDoLote";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useTextosDoDesfazer } from "../../use-gravacao";
import { formatTime } from "../../../../../ui/formatters";
import { irAoResultado, VerSeChegou } from "../canais/publico";
import { impactoDoLote } from "./filtros";
import { REGUA_VAZIA } from "./regua";
import { ReguaDoPreco } from "./ReguaDoPreco";
import { FEITO_DO_LOTE, motivoDoImpacto } from "./textos";
import { vaiAoCanal, type AcaoDoLote, type Lote, type ResultadoDoLote } from "./use-lote";
import type { ListaDeProdutos } from "./use-produtos";

/*
 * A BARRA DO LOTE (conceito 4.2, "Selecionar"; B1 a B7 de antes): no lugar
 * da barra, "3 selecionados", "Pausar", "Voltar a vender", "Mudar preco",
 * "Mudar categoria", "Mudar praca" e "Tirar do cardapio", e "Limpar selecao".
 * Em "Fora do cardapio", so "Por de volta (N)". Embaixo, a linha de impacto
 * que muda com a selecao ("8 produtos - Cozinha e Bar - 1 continua sem vender:
 * a praca Bar esta desligada.") e, depois do gesto, o resultado no lugar dela
 * ("Mudou 3 precos. - Desfazer (5s)"; "2 de 3 feitos. Kuat 2 litros: alguem
 * mudou agora; confira."), com "Ver se chegou >" quando o lote foi ao iFood
 * (o "ir" de Canais: a pagina da conexao no resultado da publicacao). O iFood
 * do "Ver se chegou" e o que recebeu os produtos DO LOTE (a loja deles, a
 * regra da coluna), nunca o primeiro da lente: em "Todas as marcas", o lote
 * da Dom Vitorio vai ao iFood da Dom Vitorio, e o lote com produtos de duas
 * lojas pergunta "Qual iFood?". So
 * "Tirar do cardapio" pede confirmacao (`ConfirmDialog`); o resto, o Desfazer
 * basta. "Mudar preco" abre a regua embaixo (`ReguaDoPreco`).
 * O aviso da lista (`AvisoNaLinha`: "Por de volta", a recusa dele e o lote da
 * praca) mora aqui para o palco e o celular dizerem a mesma coisa.
 * Comentario sem acento (catraca de i18n).
 */

type Painel = { tipo: "categoria" | "praca"; ancora: HTMLElement } | null;

export type LoteDeProdutosProps = {
  lista: ListaDeProdutos;
  lote: Lote;
};

/** "Kuat 2 litros" ou "Kuat 2 litros e +2". */
function nomesDosFalhos(nomes: readonly string[], t: (chave: string, opcoes?: Record<string, unknown>) => string): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return t("cardapio.casa.produtos.lote.nomes", { nome: nomes[0], count: nomes.length - 1 });
}

/**
 * "Ver se chegou >" do resultado do lote: direto ao iFood que recebeu os
 * produtos do lote; com mais de um, o painel preso "Qual iFood?" com o nome
 * de cada conexao (o mesmo pedido do "Ver se chegou" de Canais).
 */
function VerSeChegouDoLote({ destinos }: { destinos: readonly ConexaoDaCasa[] }) {
  const { t } = useTranslation();
  const { ir } = useCasa();
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const [aberto, setAberto] = useState(false);
  if (destinos.length === 1) return <VerSeChegou conexao={destinos[0].publicId} />;
  return (
    <>
      <button type="button" ref={setAncora} className="cdk-go" aria-haspopup="menu" aria-expanded={aberto} onClick={() => setAberto((antes) => !antes)}>
        {t("cardapio.casa.canais.verSeChegou")}
      </button>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => setAberto(false)} rotulo={t("cardapio.casa.produtos.lote.qualIfood")}>
        {destinos.map((conexao) => (
          <ItemDoPainel
            key={conexao.publicId}
            escolhido={false}
            aoEscolher={() => {
              setAberto(false);
              irAoResultado(ir, conexao.publicId);
            }}
          >
            {conexao.nome}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </>
  );
}

/** O resultado de um lote no lugar (a barra do lote, ou o aviso do palco no "Pausar os 12" da praca). */
export function ResultadoNaLinha({ resultado, lista }: { resultado: ResultadoDoLote; lista: ListaDeProdutos }) {
  const { t } = useTranslation();
  const { historico, conexoes } = useCasa();
  const textos = useTextosDoDesfazer();
  const entrada = historico.entries.find((item) => item.kind === "bulk" && item.bulk?.action === resultado.acao && item.at >= resultado.desde) ?? null;
  /* Para onde o lote foi de fato: os iFood que publicam e vendem os produtos que ele mudou (a entrada dele no historico). */
  const destinos =
    resultado.feitos > 0 && vaiAoCanal(resultado.acao)
      ? conexoesQuePublicam(
          (entrada?.bulk?.items ?? []).flatMap((item) => lista.fatos.get(item.productId)?.produto ?? []),
          conexoes,
        )
      : [];
  const feito = t(FEITO_DO_LOTE[resultado.acao], { count: resultado.feitos, alvo: resultado.alvo ?? "" });
  const falhou = resultado.falhos.length > 0;
  /* Quem falhou e mudou no servidor desde antes do lote: alguem mexeu agora. */
  const mexeram = resultado.falhos.some((falho) => {
    const agora = lista.fatos.get(falho.id)?.produto.updatedAt;
    return Boolean(agora && falho.antes && agora !== falho.antes);
  });
  const motivo = mexeram ? t("cardapio.casa.produtos.lote.mudouAgora") : (resultado.motivo ?? t("cardapio.casa.produtos.lote.semMotivo"));
  /* Retorno no lugar: o nome curto (`nomeCurto`, regua unica 11), como a Producao. */
  const nomes = nomesDosFalhos(
    resultado.falhos.map((falho) => nomeCurto(falho.nome)),
    t,
  );
  const separador = t("cardapio.casa.comum.separador");

  let principal: ReactNode;
  if (!resultado.total) {
    principal = <span className="cda-pro-lote__texto">{t("cardapio.casa.produtos.lote.nada")}</span>;
  } else if (!falhou) {
    principal = entrada ? (
      <DesfazerNoLugar entrada={entrada} hora={formatTime(entrada.at)} textos={{ ...textos, salvoAs: () => feito, separador }} />
    ) : (
      <span className="cda-pro-lote__texto">{feito}</span>
    );
  } else {
    const frase = resultado.feitos
      ? t("cardapio.casa.produtos.lote.parcial", { feitos: resultado.feitos, total: resultado.total, nomes, motivo })
      : t("cardapio.casa.produtos.lote.falhou", { nomes, motivo });
    principal = entrada ? (
      <DesfazerNoLugar entrada={entrada} hora={formatTime(entrada.at)} textos={{ ...textos, salvoAs: () => frase, separador }} />
    ) : (
      <span className="cda-pro-lote__texto" data-inv="B7.falha-nomeada">
        {frase}
      </span>
    );
  }
  return (
    <span className="cda-pro-lote__resultado" data-inv="B7 B7.contagem B7.falha-nomeada Q2">
      <span className="cda-pro-lote__linha">
        {principal}
        {destinos.length ? (
          <span className="cda-pro-lote__canal">
            <VerSeChegouDoLote destinos={destinos} />
          </span>
        ) : null}
      </span>
      {falhou ? (
        <span className="cda-pro-lote__linha cda-pro-lote__linha--aviso" data-inv="B7.falhos-marcados">
          {t("cardapio.casa.produtos.lote.falhosMarcados")}
        </span>
      ) : null}
      {resultado.pulados ? <span className="cda-pro-lote__linha">{t("cardapio.casa.produtos.lote.pulados", { count: resultado.pulados })}</span> : null}
    </span>
  );
}

/** O aviso da lista no lugar (o palco e o celular): "Por de volta", a recusa dele e o resultado do lote da praca. */
export type AvisoDaLista =
  | { tipo: "deVolta"; produto: string }
  | { tipo: "recusado"; texto: string }
  | { tipo: "lote"; resultado: ResultadoDoLote };

export function AvisoNaLinha({ aviso, lista }: { aviso: AvisoDaLista; lista: ListaDeProdutos }) {
  const { t } = useTranslation();
  const { historico } = useCasa();
  const textos = useTextosDoDesfazer();
  if (aviso.tipo === "lote") return <ResultadoNaLinha resultado={aviso.resultado} lista={lista} />;
  if (aviso.tipo === "recusado") {
    return (
      <span className="cda-pro-aviso__texto cda-pro-aviso__texto--erro" role="alert">
        {aviso.texto}
      </span>
    );
  }
  const frase = t("cardapio.casa.produtos.voltouAoCardapio");
  /* A volta do "Por de volta" e a entrada mais nova deste produto (o historico vem do mais novo). */
  const entrada = historico.entries.find((item) => item.kind === "active" && item.productId === aviso.produto) ?? null;
  return (
    <span className="cda-pro-aviso__texto" data-inv="C10.volta-pausado">
      {entrada ? <DesfazerNoLugar entrada={entrada} hora={formatTime(entrada.at)} textos={{ ...textos, salvoAs: () => frase }} /> : frase}
    </span>
  );
}

/** A linha de impacto antes do gesto: quantos, para que pracas e quem continua sem vender. */
function Impacto({ lote }: { lote: Lote }) {
  const { t, i18n } = useTranslation();
  const { data } = useCasa();
  const impacto = impactoDoLote(lote.fatosMarcados, data.stations);
  const partes = [t("cardapio.casa.produtos.lote.impacto", { count: impacto.quantos })];
  if (impacto.pracas.length) partes.push(joinList(i18n.language, impacto.pracas));
  let travados: string | null = null;
  if (impacto.travados) {
    const motivo = impacto.motivo ? motivoDoImpacto(impacto.motivo) : null;
    travados = motivo
      ? t("cardapio.casa.produtos.lote.travados", { count: impacto.travados, motivo: t(motivo.key, motivo.params) })
      : t("cardapio.casa.produtos.lote.travadosSemMotivo", { count: impacto.travados });
  }
  const separador = ` ${t("cardapio.casa.comum.separador")} `;
  return (
    <span className="cda-pro-lote__impacto" data-inv="B6 B6.impacto B6.ja-bloqueado">
      {partes.join(separador)}
      {travados ? `${separador}${travados}` : null}
    </span>
  );
}

export function LoteDeProdutos({ lista, lote }: LoteDeProdutosProps) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { data } = ctx;
  const [painel, setPainel] = useState<Painel>(null);
  const [perguntar, setPerguntar] = useState(false);
  const [rodando, setRodando] = useState<AcaoDoLote | null>(null);
  const fora = lista.pilula === "fora";
  const marcados = lote.fatosMarcados;
  const produtos = useMemo(() => marcados.map((fato) => fato.produto), [marcados]);
  const nenhum = produtos.length === 0;

  const rodar = async (acao: AcaoDoLote, opcoes?: { valor?: (produto: Product) => number | string | null; alvo?: string }) => {
    if (nenhum || rodando) return;
    setRodando(acao);
    try {
      await lote.rodar(acao, produtos, opcoes);
    } finally {
      setRodando(null);
    }
  };
  const estado = (acao: AcaoDoLote) => (rodando === acao ? "loading" : "idle");

  const escolherCategoria = (categoria: Category) => {
    setPainel(null);
    void rodar("category", { valor: () => categoria.id, alvo: categoria.name });
  };
  const escolherPraca = (praca: KitchenStation) => {
    setPainel(null);
    void rodar("station", { valor: () => praca.id, alvo: praca.name });
  };

  const acoes = fora ? (
    <Button variant="secondary" data-inv="1.ativo C10.volta-pausado" disabled={nenhum} state={estado("restore")} onClick={() => void rodar("restore")}>
      {t("cardapio.casa.produtos.lote.porDeVolta", { count: produtos.length })}
    </Button>
  ) : (
    <>
      <Button variant="secondary" data-inv="B2 K4 6.pausar" disabled={nenhum} state={estado("pause")} onClick={() => void rodar("pause")}>
        {t("cardapio.casa.produtos.lote.pausar")}
      </Button>
      <Button variant="secondary" data-inv="B3" disabled={nenhum} state={estado("resume")} onClick={() => void rodar("resume")}>
        {t("cardapio.casa.produtos.lote.voltar")}
      </Button>
      <Button
        variant="secondary"
        data-inv="B4 F6"
        disabled={nenhum}
        state={estado("price")}
        aria-expanded={lote.regua !== null}
        onClick={() => lote.setRegua(lote.regua ? null : { ...REGUA_VAZIA })}
      >
        {t("cardapio.casa.produtos.lote.mudarPreco")}
      </Button>
      <Button
        variant="secondary"
        data-inv="T12 T12.mudar-categoria"
        disabled={nenhum}
        state={estado("category")}
        aria-haspopup="menu"
        aria-expanded={painel?.tipo === "categoria"}
        onClick={(evento) => setPainel(painel?.tipo === "categoria" ? null : { tipo: "categoria", ancora: evento.currentTarget })}
      >
        {t("cardapio.casa.produtos.lote.mudarCategoria")}
      </Button>
      <Button
        variant="secondary"
        data-inv="T12 T12.mudar-praca"
        disabled={nenhum}
        state={estado("station")}
        aria-haspopup="menu"
        aria-expanded={painel?.tipo === "praca"}
        onClick={(evento) => setPainel(painel?.tipo === "praca" ? null : { tipo: "praca", ancora: evento.currentTarget })}
      >
        {t("cardapio.casa.produtos.lote.mudarPraca")}
      </Button>
      <Button variant="secondary" className="cda-pro-lote__tirar" data-inv="B5 B5.confirmar" disabled={nenhum} state={estado("deactivate")} onClick={() => setPerguntar(true)}>
        {t("cardapio.casa.produtos.lote.tirar")}
      </Button>
    </>
  );

  let impacto: ReactNode = null;
  if (lote.resultado) impacto = <ResultadoNaLinha resultado={lote.resultado} lista={lista} />;
  else if (lote.sairam) impacto = <span data-inv="A13">{t("cardapio.casa.produtos.lote.saiuDaSelecao", { count: lote.sairam })}</span>;
  else if (!nenhum) impacto = <Impacto lote={lote} />;

  return (
    <div className="cda-pro-lote" data-inv="12.acoes B1 K4">
      <BarraDoLote
        quantos={nenhum ? t("cardapio.casa.produtos.lote.nenhum") : t("cardapio.casa.produtos.lote.quantos", { count: produtos.length })}
        acoes={acoes}
        impacto={impacto}
        aoLimpar={lote.sair}
        limpar={t("cardapio.casa.comum.limparSelecao")}
      />
      {lote.regua ? <ReguaDoPreco lote={lote} /> : null}
      <PainelPreso
        ancora={painel?.ancora ?? null}
        aberto={painel !== null}
        aoFechar={() => setPainel(null)}
        rotulo={painel?.tipo === "praca" ? t("cardapio.casa.produtos.lote.paraQualPraca") : t("cardapio.casa.produtos.lote.paraQualCategoria")}
      >
        {painel?.tipo === "praca"
          ? [...data.stations]
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((praca) => (
                <ItemDoPainel key={praca.id} escolhido={false} aoEscolher={() => escolherPraca(praca)}>
                  {praca.isActive ? praca.name : t("cardapio.casa.produtos.lote.desligada", { nome: praca.name })}
                </ItemDoPainel>
              ))
          : sortCategories(data.categories).map((categoria) => (
              <ItemDoPainel key={categoria.id} escolhido={false} aoEscolher={() => escolherCategoria(categoria)}>
                {categoria.isActive ? categoria.name : t("cardapio.casa.produtos.lote.desligada", { nome: categoria.name })}
              </ItemDoPainel>
            ))}
      </PainelPreso>
      {perguntar ? (
        <ConfirmDialog
          title={t("cardapio.casa.produtos.lote.tirarPergunta", { count: produtos.length })}
          description={t("cardapio.casa.produtos.lote.tirarConsequencia", { count: produtos.length })}
          confirmLabel={t("cardapio.casa.produtos.lote.simTirar", { count: produtos.length })}
          cancelLabel={t("cardapio.casa.produtos.lote.manterNoCardapio")}
          tone="danger"
          onClose={() => setPerguntar(false)}
          onConfirm={() => {
            setPerguntar(false);
            void rodar("deactivate");
          }}
        />
      ) : null}
    </div>
  );
}
