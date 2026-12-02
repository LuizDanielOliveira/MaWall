import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { effectiveCostOf } from "../../../../../lib/menu-product-state";
import { Button } from "../../../../../ui/components/Button";
import { precoNaLoja } from "../../../model/a-partir-de";
import { formatMoney } from "../../../model/dinheiro";
import { CasaCampoDinheiro } from "../../casa-campos";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { chaveDoErroDoDinheiro } from "../../casa-dinheiro";
import { IrPara } from "../../pecas/IrPara";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { useTextosDoCampo } from "../../use-gravacao";
import {
  NOME_MAX_99FOOD,
  NOME_MAX_IFOOD,
  conexoesDoProduto,
  decididoEm,
  focoDaConexao,
  letrasDoNome,
  margemNoCanal,
  publicaNoIfood,
  recebeNa99Food,
} from "./conexoes";
import { LinhaDaRecusa, LinhaDeAviso, Nota } from "./pecas-dos-canais";
import { aceitaDecisao } from "./precos";
import { useNomeDaPagina } from "./use-canais";
import { useCampoDoPreco, usePrecoNoCanal } from "./use-preco-no-canal";
import "./canais.css";

/*
 * O BLOCO CANAIS DO PRODUTO ABERTO (conceito 5.2, "Como chega no iFood e na
 * 99Food?"), so o corpo: a cabeca que gruda (o olho e a pergunta) e da pagina
 * do produto. Com o bloco a vista, a coluna troca para a ficha do canal.
 *   - Preco por conexao: uma linha por conexao do iFood que recebe o produto
 *     ("iFood - Caserita") com o campo de dinheiro (vazio = igual a loja, com
 *     o marcador "Igual a loja (R$ 60,90)"), "Decidido hoje, 18:02.", o aviso
 *     do zero ("R$ 0,00 no iFood: o iFood recusa preco zero ao publicar.") e
 *     "Voltar ao preco da loja" (fantasma, so com preco proprio). Apagar volta
 *     ao preco da loja (`clearChannelPrice`); zero e preco decidido. Conexao
 *     desconectada: o campo vira leitura e sobra "Voltar ao preco da loja".
 *     A recusa do "Voltar" (e qualquer uma sem o campo) aparece embaixo, com
 *     o "Tentar de novo" que repete a volta; a do valor digitado, no campo.
 *     A recusa e falha da casa (a parte "Canais" diz "nao salvo" e a pergunta
 *     de saida tenta de novo) e sobrevive ao bloco: "Proximo" e "Anterior"
 *     nao a soltam, e ela volta embaixo quando o bloco monta de novo.
 *   - A margem no canal, so com custo e comissao: "No iFood, a margem e
 *     R$ 14,10 (35 %) depois da taxa estimada."
 *   - As letras por canal: "iFood: 36 de 100 letras - 99Food: 36 de 50".
 *   - O atalho de publicar ("Nome, foto e descricao chegam ao iFood quando
 *     voce publica em Canais"), que abre a pagina da conexao no Publicar. O
 *     pedido fecha o produto (`produto: null`): sem isso o endereco
 *     normalizado volta ao produto e a pagina da conexao nunca abre.
 *   - Sem a permissao do cardapio dos canais, a frase de so leitura e neutra
 *     (a nota da casa): falta de permissao nao impede vender.
 *   - 2a onda (so na bancada): "Pausar so no iFood" e a situacao por canal.
 * Nada aqui le o iFood: o preco do canal e do nosso banco (a mesma consulta
 * da grade e da ficha), e nenhuma previa sai ao abrir o produto.
 * Comentario sem acento (catraca de i18n).
 */

export default function BlocoCanaisDoProduto({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { pode, conexoes, ir } = useCasa();
  const nomeDaPagina = useNomeDaPagina();

  if (!pode.editarConfig) {
    return (
      <div className="cda-can-bloco" data-produto={produto.id}>
        <Nota>{t("cardapio.casa.estado.semConfigCanais")}</Nota>
      </div>
    );
  }
  const recebem = conexoesDoProduto(produto, conexoes);
  if (!recebem.length) {
    return (
      <div className="cda-can-bloco" data-produto={produto.id}>
        <Nota>{t("cardapio.casa.canais.bloco.nenhuma")}</Nota>
        <LinkParaFora id="conectarCanal" rotulo={t("cardapio.casa.fora.conectarCanal.rotulo")} />
      </div>
    );
  }
  const ifoods = recebem.filter((conexao) => conexao.provedor === "ifood");
  const publica = ifoods.find(publicaNoIfood) ?? null;
  const noventa = recebem.some(recebeNa99Food);
  const letras = letrasDoNome(produto.name);
  const partesDasLetras = [
    publica ? { texto: t("cardapio.casa.canais.bloco.letrasIfood", { letras, limite: NOME_MAX_IFOOD }), passa: letras > NOME_MAX_IFOOD } : null,
    noventa ? { texto: t("cardapio.casa.canais.bloco.letras99", { letras, limite: NOME_MAX_99FOOD }), passa: letras > NOME_MAX_99FOOD } : null,
  ].filter((parte): parte is { texto: string; passa: boolean } => parte !== null);
  const separador = ` ${t("cardapio.casa.comum.separador")} `;

  return (
    <div className="cda-can-bloco" data-produto={produto.id}>
      {!pode.canais ? <Nota>{t("cardapio.casa.estado.canaisSoLeitura")}</Nota> : null}
      {ifoods.length ? (
        <div className="cda-can-bloco__campos">
          {ifoods.map((conexao) => (
            <PrecoDaConexao key={conexao.publicId} produto={produto} conexao={conexao} />
          ))}
        </div>
      ) : null}
      {partesDasLetras.length ? (
        <p className={partesDasLetras.some((parte) => parte.passa) ? "cda-can-letras cda-can-letras--passa" : "cda-can-letras"} data-inv={noventa ? "11.99food Q5" : undefined}>
          {partesDasLetras.map((parte) => parte.texto).join(separador)}
        </p>
      ) : null}
      {publica ? (
        <p className="cda-can-nota" data-inv="11.publicar">
          {t("cardapio.casa.canais.bloco.publicarFrase")}{" "}
          <IrPara
            rotulo={t("cardapio.casa.canais.bloco.publicarIr")}
            descricao={t("cardapio.casa.canais.bloco.publicarRotulo", { conexao: nomeDaPagina(publica) })}
            aoIr={() =>
              ir(
                { area: "canais", pagina: "conexao", conexao: publica.publicId, produto: null },
                { modo: "push", chegada: { foco: focoDaConexao("publicar", publica.publicId) } },
              )
            }
          />
        </p>
      ) : null}
      <SegundaOnda rotulo={t("cardapio.casa.canais.bloco.situacao")} selo={t("cardapio.casa.comum.segundaOnda")} />
    </div>
  );
}

function PrecoDaConexao({ produto, conexao }: { produto: Product; conexao: ConexaoDaCasa }) {
  const { t } = useTranslation();
  const { pode, data } = useCasa();
  const textos = useTextosDoCampo();
  const precos = usePrecoNoCanal(conexao.publicId);
  const decide = pode.canais && aceitaDecisao(conexao.papel === "desconectada" ? "DISCONNECTED" : null);
  const campo = useCampoDoPreco(conexao.publicId, { id: produto.id, nome: produto.name }, precos.gravar, decide);
  const linha = precos.lista?.products.find((item) => item.productId === produto.id) ?? null;
  const daLoja = precoNaLoja(produto, data.groupsById).centavos;
  const proprio = linha ? linha.channelPriceCents : null;
  const decidido = proprio !== null;
  const noCanal = proprio ?? daLoja;
  const quando: CasaTexto | null = decidido ? decididoEm(linha?.decidedAt) : null;
  const margem = margemNoCanal(noCanal, effectiveCostOf(produto), conexao);
  const recusa = campo.recusa;
  const marcador = t("cardapio.casa.canais.preco.marcador", { preco: formatMoney(daLoja) });

  if (precos.lendo) {
    return (
      <div className="cda-can-preco-do-canal">
        <LugarGuardado forma="linhas" quantos={1} />
      </div>
    );
  }
  if (precos.falhou) {
    return (
      <div className="cda-can-preco-do-canal">
        <LinhaDaRecusa texto={t("cardapio.casa.canais.preco.falhou")} tentar={{ rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: precos.reler }} />
      </div>
    );
  }

  return (
    <div className="cda-can-preco-do-canal" data-inv="11.preco F5 V7.preco-do-ifood" data-simetria="propria">
      {decide ? (
        <CasaCampoDinheiro
          rotulo={conexao.nome}
          centavos={proprio}
          permitirVazio
          zero="aceita"
          placeholder={marcador}
          ajuda={quando ? t(quando.key, quando.params) : undefined}
          gravacao={campo.gravacaoDoCampo}
          textos={textos}
          erroDe={(codigo) => t(chaveDoErroDoDinheiro(codigo))}
          chave={`canais.preco:${conexao.publicId}:${produto.id}`}
          onGravar={(centavos) => void campo.enviar(centavos)}
        />
      ) : (
        <div className="cdf-field">
          <div className="cdf-field__top">
            <span className="cdf-field__label">{conexao.nome}</span>
          </div>
          <p className="cda-can-preco-do-canal__lido">
            {decidido ? t("cardapio.casa.coluna.ficha.precoProprio", { preco: formatMoney(noCanal) }) : marcador}
          </p>
          {quando ? <p className="cdf-field__hint">{t(quando.key, quando.params)}</p> : null}
          {conexao.papel === "desconectada" ? <p className="cdf-field__hint">{t("cardapio.casa.canais.preco.desconectada")}</p> : null}
        </div>
      )}
      {proprio === 0 ? <LinhaDeAviso texto={t("cardapio.casa.canais.preco.zero")} /> : null}
      {decidido && pode.canais ? (
        <div className="cda-can-acoes">
          <Button variant="ghost" aria-label={t("cardapio.casa.canais.preco.voltarDe", { nome: produto.name })} onClick={() => void campo.voltar()}>
            {t("cardapio.casa.canais.preco.voltar")}
          </Button>
        </div>
      ) : null}
      <LinhaDaRecusa texto={recusa?.texto ?? null} tentar={recusa ? { rotulo: t("cardapio.casa.comum.tentarDeNovo"), aoTentar: recusa.tentar } : null} />
      {margem ? (
        <p className="cda-can-nota">
          {t("cardapio.casa.canais.bloco.margem", {
            canal: t("cardapio.casa.conexao.canal.ifood"),
            margem: formatMoney(margem.margem),
            porcento: margem.porcento,
          })}
        </p>
      ) : null}
      <SegundaOnda rotulo={t("cardapio.casa.canais.bloco.pausarSo")} selo={t("cardapio.casa.comum.segundaOnda")} />
    </div>
  );
}
