import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { RELEASE_CAPABILITY_NOT_FOUND_MESSAGE } from '../config/release-capability.guard';
import { COURIER_LINK_NOT_FOUND_MESSAGE } from './courier-link.guard';

/**
 * O PORTAL DO ENTREGADOR RESPONDE UM 404 SO.
 *
 * Dois guards protegem as rotas do portal e os dois recusam com 404, mas com
 * CORPOS DIFERENTES: o `ReleaseCapabilityGuard` dizia "Recurso indisponivel"
 * (capacidade `COURIER_LINK` desligada) e o `CourierLinkGuard` diz "Link nao
 * encontrado" (token inexistente, vencido ou revogado). Quem sondasse a
 * fronteira anonima separava as duas respostas na primeira tentativa e
 * aprendia, de graca, se aquele restaurante tem o portal ligado — e um token
 * qualquer bastava para perguntar.
 *
 * ESTE FILTRO NAO MUDA O GUARD DE CAPACIDADE. Ele continua respondendo
 * "Recurso indisponivel" para o resto do sistema, onde a distincao nao entrega
 * nada: aquelas rotas ja exigem JWT. Aqui, e so aqui, o corpo da capacidade
 * desligada vira o mesmo corpo do token ruim.
 *
 * SO ESSE. O 404 de "Entrega nao encontrada" (a parada de outro entregador)
 * passa intacto: para chegar nele o cliente ja apresentou um token VALIDO, e
 * o que ele aprende ali e sobre a propria corrida.
 */
@Catch(NotFoundException)
export class CourierPortalNotFoundFilter implements ExceptionFilter {
  catch(exception: NotFoundException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const body = exception.getResponse();
    const message = typeof body === 'string' ? body : messageOf(body);
    const disguised = message === RELEASE_CAPABILITY_NOT_FOUND_MESSAGE;

    response.status(exception.getStatus()).json(
      disguised
        ? {
            statusCode: exception.getStatus(),
            message: COURIER_LINK_NOT_FOUND_MESSAGE,
            error: 'Not Found',
          }
        : body,
    );
  }
}

function messageOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const message = (body as { message?: unknown }).message;
  return typeof message === 'string' ? message : null;
}
