import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChannelPriceRow } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { formatMoney } from "../../../model/dinheiro";
import { CasaCampoDinheiro, type CasaTentarDeNovo } from "../../casa-campos";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { chaveDoErroDoDinheiro } from "../../casa-dinheiro";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { Pilulas } from "../../pecas/Pilulas";
import { useTextosDoCampo } from "../../use-gravacao";
import { decididoEm } from "./conexoes";
import { LinhaDaRecusa, LinhaDeAviso, Nota } from "./pecas-dos-canais";
import { aceitaDecisao, contagensDoPreco, linhasDoPreco, type ChannelPriceFilter } from "./precos";
import { useCampoDoPreco, type PrecoNoCanal } from "./use-preco-no-canal";

/*
 * PRECO SO NO iFOOD (conceito 4.8; a grade editavel do GUIA 3.11, uso
 * "canal"): uma linha por produto da loja da conexao, com Produto, Loja (so
 * leitura), o campo do iFood e "Voltar ao preco da loja" (fantasma, so com
 * preco proprio).
 *   - o campo vazio herda o preco da loja ("Igual a loja (R$ 60,90)"); apagar
 *     volta ao preco da loja (`clearChannelPrice`), zero e um preco decidido;
 *   - "Decidido em 28/11, 18:02." em cada linha decidida; zero avisa que o
 *     iFood recusa preco zero ao publicar;
 *   - os filtros "Todos - Usando o preco da loja (58) - Com preco proprio
 *     (3)", contados da lista;
 *   - conexao desconectada: o campo vira leitura e sobra "Voltar ao preco da
 *     loja"; sem a permissao do cardapio dos canais, tudo vira leitura (a
 *     frase de so leitura e neutra: falta de permissao nao impede vender);
 *   - a recusa do servidor fica na linha, com "Tentar de novo" que repete o
 *     envio recusado: o do campo (o valor digitado) pelo proprio campo; o do
 *     "Voltar ao preco da loja", e qualquer um sem o campo, pelo gancho
 *     (`useCampoDoPreco`), que lembra o ultimo envio. Ela e falha da casa (o
 *     selo diz "Nao foi salvo" e a pergunta de saida tenta de novo) e
 *     sobrevive a sair da pagina: volta a linha ate um envio passar.
 * O celular da coluna segue a linha que a pessoa mexe (a ficha do canal).
 * Comentario sem acento (catraca de i18n).
 */

export function PrecoSoNoIfood({
  conexao,
  status,
  precos,
  filtroInicial,
}: {
  conexao: ConexaoDaCasa;
  /** O status da conexao (a desconectada nao aceita decisao nova). */
  status: string | null;
  precos: PrecoNoCanal;
  filtroInicial: ChannelPriceFilter;
}) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const [filtro, setFiltro] = useState<ChannelPriceFilter>(filtroInicial);
  const contagens = contagensDoPreco(precos.lista);
  const linhas = linhasDoPreco(precos.lista, filtro);
  const decide = pode.canais && aceitaDecisao(status);

  if (precos.lendo) return <LugarGuardado forma="linhas" quantos={4} />;
  if (precos.falhou) {
    return (
      <LinhaDaRecusa
        texto={t("cardapio.casa.canais.preco.falhou")}
        tentar={{ rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: precos.reler }}
      />
    );
  }

  return (
    <div className="cda-can-preco" data-inv="11.preco F5 V7.preco-do-ifood">
      <Pilulas
        rotulo={t("cardapio.casa.canais.preco.filtro.rotulo")}
        ativo={filtro}
        aoEscolher={(id) => setFiltro(id === "house" || id === "channel" ? id : "all")}
        itens={[
          { id: "all", rotulo: t("cardapio.casa.canais.preco.filtro.todos"), contagem: contagens.todos },
          { id: "house", rotulo: t("cardapio.casa.canais.preco.filtro.casa"), contagem: contagens.casa },
          { id: "channel", rotulo: t("cardapio.casa.canais.preco.filtro.proprio"), contagem: contagens.proprio },
        ]}
      />
      <p className="cdk-note">
        <span className="cdk-note__text">
          <span>{t("cardapio.casa.canais.preco.regra")}</span>
        </span>
      </p>
      {!pode.canais ? <Nota>{t("cardapio.casa.estado.canaisSoLeitura")}</Nota> : !decide ? <LinhaDeAviso texto={t("cardapio.casa.canais.preco.desconectada")} /> : null}
      {linhas.length ? (
        <div className="cda-can-grade-preco">
          <div className="cda-can-grade-preco__cabeca" aria-hidden="true">
            <span>{t("cardapio.casa.canais.preco.col.produto")}</span>
            <span>{t("cardapio.casa.canais.preco.col.loja")}</span>
            <span>{t("cardapio.casa.canais.preco.col.canal")}</span>
          </div>
          <ul className="cda-can-grade-preco__lista" data-simetria="livre" aria-label={t("cardapio.casa.canais.preco.tabela", { conexao: conexao.nome })}>
            {linhas.map((linha) => (
              <LinhaDoPreco key={linha.productId} conexao={conexao} linha={linha} precos={precos} decide={decide} edita={pode.canais} />
            ))}
          </ul>
        </div>
      ) : (
        <Nota>{t("cardapio.casa.canais.preco.vazio")}</Nota>
      )}
    </div>
  );
}

/** A situacao do produto na loja, so quando ele nao esta a venda ("Fora do cardapio", "Pausado"). */
function situacaoDa(linha: Pick<ChannelPriceRow, "isActive" | "isAvailable">): CasaTexto | null {
  if (!linha.isActive) return { key: "cardapio.casa.canais.preco.fora" };
  if (!linha.isAvailable) return { key: "cardapio.casa.comum.venda.pausado" };
  return null;
}

function LinhaDoPreco({
  conexao,
  linha,
  precos,
  decide,
  edita,
}: {
  conexao: ConexaoDaCasa;
  linha: ChannelPriceRow;
  precos: PrecoNoCanal;
  /** Aceita decisao nova (permissao e conexao ligada). */
  decide: boolean;
  /** Pode voltar ao preco da loja (so a permissao: apagar vale tambem na desconectada). */
  edita: boolean;
}) {
  const { t } = useTranslation();
  const { coluna } = useCasa();
  const textos = useTextosDoCampo();
  const campo = useCampoDoPreco(conexao.publicId, { id: linha.productId, nome: linha.name }, precos.gravar, decide);
  const [erroLocal, setErroLocal] = useState<string | null>(null);
  const [tentar, setTentar] = useState<CasaTentarDeNovo | null>(null);
  const daLoja = formatMoney(linha.housePriceCents);
  const decidido = linha.channelPriceCents !== null;
  const situacao = situacaoDa(linha);
  const quando = decidido ? decididoEm(linha.decidedAt) : null;
  /* A frase do campo (formato, ou a recusa do valor digitado, com o tentar
     dele) so vale com o campo na tela; a recusa da volta, e a de quando o
     campo nao esta, vem do gancho, com o tentar que repete aquele envio. */
  const doCampo = decide ? erroLocal : null;
  const recusa = campo.recusa;
  const erro = doCampo ?? recusa?.texto ?? null;
  const rotuloDoTentar = t("cardapio.casa.comum.tentarDeNovo");
  const tentarDaLinha = doCampo
    ? tentar
      ? { rotulo: rotuloDoTentar, aoTentar: tentar.tentar }
      : null
    : recusa
      ? { rotulo: rotuloDoTentar, aoTentar: recusa.tentar }
      : null;
  const { marcar } = coluna;

  return (
    <li
      className="cda-can-grade-preco__linha"
      data-produto={linha.productId}
      data-erro={erro ? "" : undefined}
      onFocusCapture={() => marcar({ tipo: "produto", produto: linha.productId })}
    >
      <span className="cda-can-grade-preco__produto">
        <span className="cda-can-grade-preco__nome">{linha.name}</span>
        <span className="cda-can-grade-preco__sub">
          {linha.categoryName ?? t("cardapio.casa.canais.preco.semCategoria")}
          {situacao ? ` ${t("cardapio.casa.comum.separador")} ${t(situacao.key)}` : ""}
        </span>
      </span>
      <span className="cda-can-grade-preco__loja">
        <span className="cda-can-grade-preco__rotulo">{t("cardapio.casa.canais.preco.col.loja")}</span> {daLoja}
      </span>
      <span className="cda-can-grade-preco__canal">
        {decide ? (
          <CasaCampoDinheiro
            variante="compacto"
            rotuloAcessivel={t("cardapio.casa.canais.preco.campoDe", { nome: linha.name, canal: t("cardapio.casa.conexao.canal.ifood") })}
            centavos={linha.channelPriceCents}
            permitirVazio
            zero="aceita"
            placeholder={formatMoney(linha.housePriceCents).replace(/^\D+/, "")}
            gravacao={campo.gravacaoDoCampo}
            textos={textos}
            erroDe={(codigo) => t(chaveDoErroDoDinheiro(codigo))}
            chave={`canais.preco:${conexao.publicId}:${linha.productId}`}
            vizinho={`canais.preco:${conexao.publicId}`}
            onGravar={(centavos) => void campo.enviar(centavos)}
            aoErro={setErroLocal}
            aoTentar={setTentar}
          />
        ) : (
          <span className="cda-can-grade-preco__lido">{decidido ? formatMoney(linha.channelPriceCents ?? 0) : daLoja}</span>
        )}
      </span>
      <span className="cda-can-grade-preco__acao">
        {decidido && edita ? (
          <Button
            variant="ghost"
            aria-label={t("cardapio.casa.canais.preco.voltarDe", { nome: linha.name })}
            onClick={() => void campo.voltar()}
          >
            {t("cardapio.casa.canais.preco.voltar")}
          </Button>
        ) : !decidido ? (
          <span className="cda-can-grade-preco__herda">{t("cardapio.casa.canais.preco.marcador", { preco: daLoja })}</span>
        ) : null}
      </span>
      {quando || linha.channelPriceCents === 0 || erro ? (
        <span className="cda-can-grade-preco__pe">
          {quando ? <span className="cda-can-grade-preco__quando">{t(quando.key, quando.params)}</span> : null}
          {linha.channelPriceCents === 0 ? <span className="cda-can-aviso">{t("cardapio.casa.canais.preco.zero")}</span> : null}
          <LinhaDaRecusa texto={erro} tentar={tentarDaLinha} />
        </span>
      ) : null}
    </li>
  );
}
