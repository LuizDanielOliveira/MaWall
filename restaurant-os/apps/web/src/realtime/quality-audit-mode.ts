/**
 * Costura para a auditoria de regressao visual, e SO para ela.
 *
 * O gate de navegador (scripts/check-web-browser-quality.mjs) roda o app de
 * verdade num Chromium com o backend inteiro dublado — ele substitui `fetch`.
 * O que ele nao consegue dublar e o WebSocket: reimplementar o protocolo do
 * socket.io a ponto de manter a conexao viva seria manter um servidor de
 * mentira sempre alinhado com a versao da biblioteca.
 *
 * Sem servidor de realtime, o transporte entra em ciclo permanente de tentar,
 * falhar e tentar de novo a cada 300ms (`reconnectionAttempts: Infinity`, que e
 * o comportamento CERTO para um tablet de garcom que perde o wifi). Cada
 * tentativa muda o estado da conexao, e cada mudanca mexe em algo na tela: o
 * rotulo do selo, a largura dele, a contagem de um chip. Resultado medido: duas
 * rodadas identicas do gate devolviam listas de falhas DIFERENTES — o que e pior
 * que reprovar, porque ensina quem mexe a rodar de novo ate passar.
 *
 * Por que `sessionStorage` e nao uma variavel de build: o gate audita o bundle
 * de PRODUCAO, o mesmo artefato que vai para o ar. Uma flag de build criaria um
 * segundo binario e a auditoria deixaria de provar o que sera publicado.
 *
 * Por que isto e seguro: a chave morre ao fechar a aba, nao viaja em URL, nao
 * viaja em cookie e nao ha tela que a escreva. Para se prejudicar com ela, uma
 * pessoa precisa abrir o console e digitar exatamente este valor — e o efeito e
 * apenas perder atualizacao ao vivo ate recarregar.
 */
const QUALITY_AUDIT_KEY = "ros-quality-audit";
const QUALITY_AUDIT_VALUE = "realtime-off";

export function isQualityAuditMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.sessionStorage.getItem(QUALITY_AUDIT_KEY) === QUALITY_AUDIT_VALUE
    );
  } catch {
    // Armazenamento bloqueado (aba anonima com restricao, iframe sem permissao)
    // nunca pode derrubar o transporte real: na duvida, conecta.
    return false;
  }
}
