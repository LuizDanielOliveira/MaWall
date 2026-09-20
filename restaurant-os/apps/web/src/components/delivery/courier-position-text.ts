/**
 * A IDADE DA ULTIMA POSICAO, NA UNIDADE EM QUE UMA PESSOA A DIRIA.
 *
 * FOTO DO DONO, 19/09/2026: as fichas do dock diziam "ultima posicao ha 244
 * min" e "ha 387 min". As duas frases eram VERDADE — e nenhuma das duas
 * informava. Passados uns sessenta minutos o numero para de informar e vira
 * conta de cabeca, e quem precisa decidir se manda mensagem para alguem nao
 * divide 387 por 60 no meio do turno.
 *
 * O FATO NAO MUDA, so a unidade. Nada e arredondado para menos: `floor` em
 * cada degrau mantem a leitura conservadora, que e a direcao certa para uma
 * informacao que envelhece — dizer "ha 1 h" quando faz 1h59 erra menos que o
 * contrario, porque o oposto faz o operador desistir de alguem que acabou de
 * dar sinal.
 *
 * Acima de um dia a ficha para de contar horas. "Ha 51 h" tem o mesmo defeito
 * de "ha 387 min", um degrau acima.
 *
 * POR QUE ARQUIVO PROPRIO, e nao uma funcao solta no `RoutesDeliveries.tsx`:
 * `react-refresh/only-export-components` reprova exportar algo que nao e
 * componente de um arquivo que exporta componentes — o Fast Refresh para de
 * funcionar no arquivo inteiro. O portao pegou na primeira passagem.
 */
export function lastPositionText(
  minutes: number,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  if (minutes < 60) {
    return t("delivery.routes.courierLastPosition", { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return t("delivery.routes.courierLastPositionHours", { count: hours });
  }
  return t("delivery.routes.courierLastPositionDays", {
    count: Math.floor(hours / 24),
  });
}
