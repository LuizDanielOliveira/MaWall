import {
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { APPROVAL_ACTIONS } from '../approval-grant.service';

/** O gerente confirma um ajuste na tela do caixa (ver `ApprovalGrantService`). */
export class ApproveAdjustmentDto {
  @IsUUID()
  approverUserId!: string;

  /** Codigo de 6 digitos do app autenticador do GERENTE. */
  @IsString()
  @Matches(/^\d{6}$/)
  code!: string;

  @IsIn(APPROVAL_ACTIONS)
  action!: string;

  /** Desconto: teto em centavos. Taxa: a taxa exata. Servico: o percentual. */
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  amountCents!: number;
}
