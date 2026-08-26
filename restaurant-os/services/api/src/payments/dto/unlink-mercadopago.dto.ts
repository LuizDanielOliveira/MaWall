import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * O MOTIVO DE DESLIGAR A CONTA QUE RECEBE.
 *
 * Opcional de proposito, e a escolha e uma troca consciente. Exigir motivo
 * pareceria mais rigoroso e produziria o efeito oposto: o lojista que precisa
 * desvincular AGORA — porque autorizou com a conta errada e cada venda esta
 * caindo no lugar errado — digitaria qualquer coisa para passar da tela. Um
 * campo obrigatorio preenchido com "a" nao e trilha de auditoria; e ruido que
 * finge ser trilha.
 *
 * A prova de quem desligou nao mora aqui: mora na sessao autenticada, no
 * segundo fator exigido pela rota e no `OPERATOR:` que o controller prefixa. O
 * texto e um recado do lojista para o proximo leitor, e vale exatamente pelo
 * que ele decidir escrever.
 */
export class UnlinkMercadoPagoDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  /**
   * Cabe em `lastErrorCode`, que corta em 120. O limite aqui e menor que o da
   * coluna porque o controller ainda prefixa `OPERATOR:`: deixar os dois iguais
   * faria o prefixo comer o fim do texto de quem escreveu ate o limite.
   */
  @MaxLength(100)
  reason?: string;
}
