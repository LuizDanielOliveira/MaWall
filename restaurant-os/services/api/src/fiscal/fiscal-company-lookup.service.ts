import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FISCAL_ISSUER } from './emission/fiscal-emission.service';
import {
  FocusNfeError,
  type FiscalIssuerPort,
} from './emission/focus-nfe.port';
import { isValidCnpj, normalizeCnpj } from './fiscal-profile-rules';

@Injectable()
export class FiscalCompanyLookupService {
  constructor(
    @Inject(FISCAL_ISSUER) private readonly issuer: FiscalIssuerPort,
    private readonly config: ConfigService,
  ) {}

  async lookup(raw: string) {
    const cnpj = normalizeCnpj(raw);
    if (!/^[0-9]{14}$/u.test(cnpj) || !isValidCnpj(cnpj)) {
      throw new BadRequestException({
        code: 'FISCAL_COMPANY_LOOKUP_INVALID',
        message:
          'Confira o CNPJ. Para CNPJ com letras, preencha os dados manualmente.',
      });
    }
    const value = this.config.get<unknown>('FOCUS_NFE_MAIN_TOKEN');
    const token = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9_-]{8,200}$/u.test(token)) throw unavailable();
    try {
      return await this.issuer.lookupCnpj({ token }, cnpj);
    } catch (error) {
      if (error instanceof FocusNfeError && error.kind === 'NOT_FOUND') {
        throw new NotFoundException({
          code: 'FISCAL_COMPANY_NOT_FOUND',
          message:
            'CNPJ nao encontrado na consulta. Voce pode preencher os dados manualmente.',
        });
      }
      throw unavailable();
    }
  }
}

function unavailable() {
  return new ServiceUnavailableException({
    code: 'FISCAL_COMPANY_LOOKUP_UNAVAILABLE',
    message:
      'A consulta nao esta disponivel agora. Tente novamente ou preencha os dados manualmente.',
  });
}
