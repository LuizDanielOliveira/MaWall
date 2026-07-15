import { SetMetadata } from '@nestjs/common';
import type { PartnerScope } from './partner-api.types';

export const PARTNER_SCOPES_METADATA = 'partner-api:scopes';

export const RequirePartnerScopes = (...scopes: PartnerScope[]) =>
  SetMetadata(PARTNER_SCOPES_METADATA, scopes);
