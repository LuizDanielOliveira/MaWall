import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

type HttpResponse = {
  type?: (contentType: string) => unknown;
};

/**
 * `null` de handler vira o literal JSON `null` no fio, nunca um corpo vazio.
 *
 * O adapter Express do Nest responde `res.send()` (corpo VAZIO, sem
 * content-type) quando o handler devolve `null` — e leituras legitimamente
 * nulas existem no contrato: `GET /cash-registers/current` e
 * `GET /shifts/current` significam "nao ha caixa/turno aberto" numa conta
 * recem-provisionada. Um 200 sem corpo e indistinguivel de um proxy que
 * truncou a resposta, entao o cliente web (fail-closed por contrato,
 * `empty_success_body` em apps/web/src/lib/http-contract.ts) classifica como
 * malformed/availability e as telas de Caixa e Conta inteiras degradam para
 * "Dados indisponiveis" com a API 100% saudavel.
 *
 * A correcao e na raiz do fio: `null` legitimo trafega como JSON valido e o
 * cliente deriva `ready-empty` PELOS DADOS. O fail-closed do cliente continua
 * intacto para corpo vazio real (que segue sendo sinal de truncamento).
 *
 * Registrado como o interceptor mais EXTERNO: mapeia o valor final ja
 * produzido pelos demais (idempotencia inclusive), sem tocar receipts.
 * `undefined` (handlers void / 204) passa intocado; Express ja suprime corpo
 * em 204/304.
 */
@Injectable()
export class JsonNullResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    return next.handle().pipe(
      map((data: unknown) => {
        if (data !== null) return data;
        const response = context
          .switchToHttp()
          .getResponse<HttpResponse | undefined>();
        response?.type?.('application/json');
        // String nao-objeto: o adapter Express envia via `res.send('null')`,
        // preservando o content-type JSON definido acima.
        return 'null';
      }),
    );
  }
}
