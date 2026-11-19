import { IsUUID } from 'class-validator';

/**
 * O CONVITE DO MEIO A MEIO A DOIS (loja publica 2.0, prototipo v7).
 *
 * So ids do catalogo, e todos UUID como os da cotacao (`PublicQuoteItemDto`).
 * Nenhum nome, preco ou texto livre: o convite nao carrega nada que a tela nao
 * possa reler do cardapio publico, e o preco continua saindo do servidor no
 * envio do pedido. Campo a mais e recusado pelo `forbidNonWhitelisted` do pipe
 * global.
 */
export class CreateHalfInviteDto {
  @IsUUID()
  productId!: string;

  @IsUUID()
  firstOptionId!: string;
}

export class AnswerHalfInviteDto {
  @IsUUID()
  secondOptionId!: string;
}
