/**
 * O PRAZO EM HORA DE RELOGIO (fechamento por etapas, 20/11/2026): "21:10–21:30" no lugar de
 * "70–90 min". A pessoa nao faz conta. Cada ponta arredonda PARA CIMA em 5 minutos: prometer
 * 21:07 seria uma precisao que a cozinha nao tem, e arredondar para baixo prometeria cedo demais.
 */
export function clockWindow(minMinutes: number, maxMinutes: number, now: number, locale = "pt-BR"): string {
  const at = (minutes: number) => {
    const date = new Date(now + minutes * 60_000);
    date.setMinutes(Math.ceil(date.getMinutes() / 5) * 5, 0, 0);
    return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  };
  return `${at(minMinutes)}–${at(maxMinutes)}`;
}
