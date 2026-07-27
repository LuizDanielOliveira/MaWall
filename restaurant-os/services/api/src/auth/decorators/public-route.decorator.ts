import { SetMetadata } from '@nestjs/common';

export const PUBLIC_ROUTE_KEY = 'public_route_reason';

/**
 * Libera uma rota do `JwtAuthGuard` global.
 *
 * O motivo NÃO é decorativo: ele é a documentação da exceção. Toda rota
 * pública deste sistema aparece no relatório do contrato de inventário
 * (`route-authentication-contract.spec.ts`) acompanhada deste texto, que é o
 * que um revisor lê para decidir se a exceção ainda se justifica.
 *
 * Se a rota tem autenticação PRÓPRIA (chave de parceiro, assinatura de
 * webhook, token de observabilidade), diga qual — é a diferença entre uma
 * porta aberta de propósito e uma porta esquecida aberta.
 */
export const PublicRoute = (reason: string) => {
  const trimmed = reason.trim();

  if (trimmed.length < 12) {
    throw new Error(
      '@PublicRoute exige um motivo descritivo: quem autentica esta rota, se não é o JWT?',
    );
  }

  return SetMetadata(PUBLIC_ROUTE_KEY, trimmed);
};
