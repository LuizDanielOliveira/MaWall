import { json, type RequestHandler } from 'express';

/**
 * LIMITE DE CORPO PROPRIO para o import do relatorio de liberacoes.
 *
 * O parser do Nest fica em 100 KB, e um mes real de loja passa disso: o CSV
 * inteiro viaja como texto dentro do JSON. Sem este handler a rota responderia
 * 413 para exatamente o arquivo que ela existe para receber. Seis MiB cobrem o
 * teto do parser (5 MiB de texto) mais o envelope JSON com escapes; o resto da
 * API — inclusive os webhooks assinados — continua com o limite original.
 *
 * Mesmo mecanismo de `floor-maps/studio-layout-body-parser.ts`: casa metodo e
 * caminho, e so entao troca o parser.
 */
export const SETTLEMENT_BODY_LIMIT_BYTES = 6 * 1024 * 1024;

const parseSettlementJson = json({ limit: SETTLEMENT_BODY_LIMIT_BYTES });

export const settlementImportBodyParser: RequestHandler = (
  request,
  response,
  next,
) => {
  if (
    request.method === 'POST' &&
    /^\/api\/payments\/settlements\/mercadopago\/imports\/?$/u.test(
      request.path,
    )
  ) {
    return parseSettlementJson(request, response, next);
  }
  next();
};
