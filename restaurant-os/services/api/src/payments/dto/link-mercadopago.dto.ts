import { IsIn, ValidateIf } from 'class-validator';
import type { MercadoPagoOAuthEnvironment } from '../mercadopago-oauth-state';

export class LinkMercadoPagoDto {
  // Omissao preserva clientes antigos; null nao e uma escolha de ambiente.
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn(['production', 'sandbox'])
  environment?: MercadoPagoOAuthEnvironment;
}
