/*
 * AS PECAS COMPARTILHADAS DA CASA (plano 2.6), num ponto so. Nenhuma peca
 * tem texto proprio: tudo chega por prop, ja traduzido (os textos de uso
 * comum moram no ramo `cardapio.casa.comum`, e os ganchos de texto em
 * `use-gravacao.ts`). As variantes de campo (dinheiro compacto, passo que
 * aceita digitar, a foto com as tres fases) moram em `casa-campos.tsx`; o
 * movimento (a pagina que vira, o voo, o veredito, o pavio, a guarda do
 * polegar e os vaos harmonicos) mora em `movimento/`.
 * Importe daqui ou do arquivo da peca; nunca do barril de `ui/components`.
 * Comentario sem acento (catraca de i18n).
 */

export { Bandeja, type BandejaProps } from "./Bandeja";
export { BarraDoLote, type BarraDoLoteProps } from "./BarraDoLote";
export { BuscaDoDestino, type BuscaDoDestinoProps } from "./BuscaDoDestino";
export { CartaoDeEscolha, type CartaoDeEscolhaProps } from "./CartaoDeEscolha";
export { CascaDoCelular, type CascaDoCelularProps, type DestinoDoCelular } from "./CascaDoCelular";
export { ChaveDeVenda, type ChaveDeVendaProps, type TextosDaChave } from "./ChaveDeVenda";
export { DesfazerNoLugar, type DesfazerNoLugarProps, type TextosDoDesfazer } from "./DesfazerNoLugar";
export { BlocoDaCasa, EditorDaCasa, type BlocoDaCasaProps, type EditorDaCasaProps } from "./EditorDaCasa";
export { FaltaIsto, type FaltaIstoProps } from "./FaltaIsto";
export { FolhaDaCategoria, type FolhaDaCategoriaProps } from "./FolhaDaCategoria";
export { FotoMini, type FotoMiniProps } from "./FotoMini";
export { IrPara, type IrParaProps } from "./IrPara";
export { LinhaDaCasa, type EstadoDaLinha, type LinhaDaCasaProps } from "./LinhaDaCasa";
export { LinhaDeCriacao, type LinhaDeCriacaoProps } from "./LinhaDeCriacao";
export { LinkParaFora, type LinkParaForaProps } from "./LinkParaFora";
export { LugarGuardado, type FormaGuardada, type LugarGuardadoProps } from "./LugarGuardado";
export { ItemDoPainel, PainelPreso, type ItemDoPainelProps, type PainelPresoProps } from "./PainelPreso";
export { PartesDoProduto, type ParteDoProduto, type PartesDoProdutoProps } from "./PartesDoProduto";
export { PerguntaNoLugar, type PerguntaNoLugarProps } from "./PerguntaNoLugar";
export { Pilulas, type Pilula, type PilulasProps } from "./Pilulas";
export { PrecoMontado, type PrecoMontadoProps } from "./PrecoMontado";
export { RodapeDaCasa, type RodapeDaCasaProps } from "./RodapeDaCasa";
export { SegundaOnda, type SegundaOndaProps } from "./SegundaOnda";
export { SemFoto, type SemFotoProps } from "./SemFoto";

/* As variantes de campo da tabela 2.6 (moram em casa-campos.tsx). */
export { CasaCampoDinheiro, CasaPasso } from "../casa-campos";

/* O movimento da tabela 2.6 (moram em movimento/). */
export {
  COLUNAS_DA_GRADE,
  LIMIAR_DE_3_LADRILHOS,
  LIMIAR_DE_4_LADRILHOS,
  colunasDoLadrilho,
  estiloDoVao,
  fileirasHarmonicas,
  iniciosDasFileiras,
  vaosHarmonicos,
  type ItensPorLinha,
} from "../movimento/harmonia";
export { GUARDA_DO_POLEGAR_MS, useGuardaDoPolegar } from "../movimento/guarda-do-polegar";
export { usePaginaQueVira, virarParaEntrar, virarParaSair, type OpcoesDaPaginaQueVira } from "../movimento/pagina-que-vira";
export { ESTILO_DO_PAVIO, VIDA_DO_DESFAZER_MS, estiloDoPavio, usePavio, useSegundosDoPavio } from "../movimento/pavio";
export {
  ANEL_DA_FALTA_MS,
  VEREDITO_MS,
  acenderAnelDaFalta,
  anelQuandoOCampoChegar,
  useVeredito,
} from "../movimento/veredito";
export { CLASSE_DO_VOO, semMovimento, voar } from "../movimento/voo";
