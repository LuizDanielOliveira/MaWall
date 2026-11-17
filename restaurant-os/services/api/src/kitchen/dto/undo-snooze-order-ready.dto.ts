import { IsISO8601 } from 'class-validator';

/**
 * O desfazer do "+5 min" (pronto pelo tempo, 15/11/2026). O `snoozeToken` e o
 * instante do +5 que a resposta dele devolveu (`readySnoozedAt` gravado nas
 * comandas). So desfaz se nenhum outro +5 passou por cima e dentro da janela.
 */
export class UndoSnoozeOrderReadyDto {
  @IsISO8601({ strict: true })
  snoozeToken!: string;
}
