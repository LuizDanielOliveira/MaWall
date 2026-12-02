/*
 * O NOME DO EVENTO DA PLACA DO TITULO (01/12/2026). Mora sozinho porque a
 * casca (`AppShell.tsx`) so precisa dele para ouvir: quem toca a placa de
 * novo (`replayPageIcon`, em `page-icon-replay.ts`) e o Cardapio, e o codigo
 * dele chega com o pedaco do Cardapio, nunca no pedaco da casca que toda rota
 * do painel baixa (portao de bytes por rota, teto de 400 KiB).
 * Comentario sem acento (catraca de i18n).
 */
export const PAGE_ICON_REPLAY_EVENT = "ros:page-icon-replay";
