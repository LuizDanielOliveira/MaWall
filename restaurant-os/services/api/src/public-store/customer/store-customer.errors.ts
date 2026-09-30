import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';

/**
 * OS CODIGOS DA CONTA DO CLIENTE, num lugar so.
 *
 * A tela decide o que mostrar pelo `code`, nunca pela frase: a frase muda
 * quando alguem melhora o texto, o codigo nao. Toda recusa deste modulo passa
 * por aqui para que "o que o cliente ve" seja auditavel numa leitura.
 */
export const STORE_CUSTOMER_CODES = {
  /** Codigo errado, vencido, consumido, substituido ou desafio desconhecido — UM so codigo (S-02). */
  OTP_INVALID: 'CUSTOMER_OTP_INVALID',
  /** Conta NOVA (ou reativada apos 180 d) exige o aceite do aviso no `verify` (S-11). */
  PRIVACY_NOTICE_REQUIRED: 'CUSTOMER_PRIVACY_NOTICE_REQUIRED',
  /** Bearer ausente, desconhecido, de outra loja, revogado ou vencido — UM so 401 (S-07). */
  SESSION_INVALID: 'CUSTOMER_SESSION_INVALID',
  /** Cinco enderecos e o teto. */
  ADDRESS_LIMIT: 'CUSTOMER_ADDRESS_LIMIT',
  /** O `quoteToken` nao vale, e de outra loja, venceu ou e de retirada (S-17). */
  ADDRESS_QUOTE_INVALID: 'CUSTOMER_ADDRESS_QUOTE_INVALID',
  /** A filial preferida nao existe nesta rede ou nao esta publicada. */
  PREFERRED_BRANCH_UNKNOWN: 'CUSTOMER_PREFERRED_BRANCH_UNKNOWN',
  /** Teto por conta das rotas Bearer (S-18). */
  ACCOUNT_RATE_LIMITED: 'CUSTOMER_ACCOUNT_RATE_LIMITED',
  /** Redis fora do ar numa escrita por conta: recusa, nunca conta por processo. */
  ACCOUNT_RATE_LIMIT_UNAVAILABLE: 'CUSTOMER_ACCOUNT_RATE_LIMIT_UNAVAILABLE',
} as const;

/**
 * O 404 UNIFORME da conta desligada.
 *
 * Mesma frase do `ReleaseCapabilityGuard` (`RELEASE_CAPABILITY_NOT_FOUND_MESSAGE`)
 * de proposito: "capacidade desligada no release", "filial com o login
 * desligado" e "rota inexistente" precisam ser indistinguiveis de fora — um
 * corpo diferente por causa seria um oraculo de qual restaurante ligou o login.
 */
export function customerLoginUnavailable() {
  return new NotFoundException('Recurso indisponivel');
}

/** O 400 unico do `verify`: nenhuma variante explica QUAL parte falhou. */
export function otpInvalid() {
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: STORE_CUSTOMER_CODES.OTP_INVALID,
    message: 'Codigo invalido ou vencido. Peça um novo codigo.',
  });
}

export function privacyNoticeRequired(reactivated: boolean) {
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: STORE_CUSTOMER_CODES.PRIVACY_NOTICE_REQUIRED,
    message: reactivated
      ? 'Conta reativada: por seguranca, aceite o aviso de privacidade de novo. Seus enderecos antigos foram apagados.'
      : 'Para criar sua conta, aceite o aviso de privacidade.',
    reactivated,
  });
}

export function sessionInvalid() {
  return new UnauthorizedException({
    statusCode: HttpStatus.UNAUTHORIZED,
    code: STORE_CUSTOMER_CODES.SESSION_INVALID,
    message: 'Entre de novo para continuar.',
  });
}

export function addressLimitReached(max: number) {
  return new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: STORE_CUSTOMER_CODES.ADDRESS_LIMIT,
    message: `Voce pode guardar ate ${max} enderecos. Apague um para adicionar outro.`,
  });
}

export function addressQuoteInvalid() {
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: STORE_CUSTOMER_CODES.ADDRESS_QUOTE_INVALID,
    message: 'Confirme o endereco de novo antes de salvar.',
  });
}

export function preferredBranchUnknown() {
  return new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: STORE_CUSTOMER_CODES.PREFERRED_BRANCH_UNKNOWN,
    message: 'Essa loja nao esta disponivel.',
  });
}

export class StoreCustomerRateLimitedException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: STORE_CUSTOMER_CODES.ACCOUNT_RATE_LIMITED,
        message: 'Muitas tentativas. Aguarde um instante e tente de novo.',
        retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export function accountRateLimitUnavailable() {
  return new HttpException(
    {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      code: STORE_CUSTOMER_CODES.ACCOUNT_RATE_LIMIT_UNAVAILABLE,
      message: 'Nao foi possivel concluir agora. Tente de novo em instantes.',
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );
}
