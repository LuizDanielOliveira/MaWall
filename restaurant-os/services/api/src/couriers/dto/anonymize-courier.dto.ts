import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * O corpo da ANONIMIZACAO de um entregador (LGPD art. 18, VI).
 *
 * Mesma forma de `EraseCustomerDto` e de `AnonymizeUserDto`, e aqui `reason`
 * carrega um peso a mais. Nos outros dois o titular tem como se apresentar — o
 * cliente na loja, o funcionario com login. O entregador NAO TEM caminho
 * autenticado neste sistema (ver `courier-data-subject.service.ts`): quem
 * executa e um operador do restaurante, por um pedido que chegou por fora.
 *
 * Entao o motivo escrito e o unico lugar onde fica registrado COMO o pedido
 * chegou — "pediu por telefone em 30/08", "pediu na saida do turno". Sem ele, a
 * trilha diria quem apertou o botao e nada sobre quem pediu.
 */
export class AnonymizeCourierDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  confirmation!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}
