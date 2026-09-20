import { reportClientError } from "./client-error-telemetry";

/**
 * DESMONTAR NAO PODE DERRUBAR A TELA.
 *
 * Um erro lancado dentro da LIMPEZA de um `useEffect` nao fica no componente
 * que esta morrendo: o React o entrega ao limite de erro mais proximo ACIMA
 * dele — que, no instante em que a pessoa troca de secao, ja e a secao NOVA.
 * O resultado que o dono fotografou e sempre o mesmo: sai de Entregas, entra
 * em Pedidos, e a tela que aparece e a de modo seguro — de uma tela que nunca
 * chegou a falhar.
 *
 * E a demolicao e onde isso acontece com mais facilidade, porque ela fala com
 * coisas que ja podem ter morrido sozinhas: um contexto WebGL perdido (aba em
 * segundo plano, GPU reiniciada, memoria de video acabando), um estilo do
 * Mapbox em troca no exato quadro do desmonte, um no que outro dono ja tirou
 * do documento. Nenhuma dessas falhas muda o que o operador ve — a tela esta
 * indo embora de qualquer jeito.
 *
 * Por isso elas viram DIAGNOSTICO, nao tela vermelha: o carimbo continua
 * saindo por `reportClientError` (mesmo evento, mesma impressao digital, mesma
 * fronteira de privacidade), e a troca de tela termina.
 *
 * O QUE ISTO NAO E: um `catch` para engolir erro de logica. Ele so envolve
 * passos de demolicao — desligar observador, remover camada, fechar mapa. Um
 * erro em codigo que AINDA precisa funcionar continua subindo.
 */
export function safeTeardown(surface: string, step: () => void): void {
  try {
    step();
  } catch (error) {
    reportClientError(error, surface);
  }
}
