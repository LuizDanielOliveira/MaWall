import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * A busca do encarregado: UM telefone, exato. Sem prefixo, sem LIKE (S-11,
 * item 4): a rota existe para atender o titular que ligou, e nao para listar
 * clientes. O formato e normalizado no servico; o que nao vira celular
 * brasileiro responde 400.
 */
export class SearchStoreCustomerAccountsDto {
  @IsString()
  @MinLength(8)
  @MaxLength(32)
  search!: string;
}

/**
 * A eliminacao exige a confirmacao DIGITADA (o telefone da conta, como a tela
 * o mostra mascarado: os 4 ultimos digitos) e a razao do pedido — no CORPO,
 * pelo mesmo motivo de `EraseCustomerDto`: na query string o telefone iria
 * para o log de acesso de todo proxy no caminho, no pedido cujo proposito e
 * faze-lo sumir.
 */
export class EraseStoreCustomerAccountDto {
  @IsString()
  @MinLength(4)
  @MaxLength(32)
  confirmation!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(280)
  reason!: string;
}

/**
 * "REDEFINIR ACESSO" (X9) com o mesmo cuidado da eliminacao (M2, revisao de
 * seguranca da R1+R2): o atendente digita os 4 ULTIMOS DIGITOS do telefone da
 * conta, que a pessoa confirma, e o MOTIVO, que vai para a trilha. No corpo,
 * nunca na URL. O servico confere os digitos contra a conta.
 */
export class StaffResetAccessDto {
  @IsString()
  @Matches(/^\d{4}$/)
  phoneLast4!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(280)
  reason!: string;
}
