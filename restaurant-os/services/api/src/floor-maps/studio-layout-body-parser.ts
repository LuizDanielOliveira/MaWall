import { json, type RequestHandler } from 'express';

const parseStudioJson = json({ limit: 800 * 1024 });

export const studioLayoutBodyParser: RequestHandler = (
  request,
  response,
  next,
) => {
  if (
    request.method === 'PUT' &&
    /^\/api\/floor-maps\/[^/]+\/studio\/?$/.test(request.path)
  ) {
    return parseStudioJson(request, response, next);
  }
  next();
};
