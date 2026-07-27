import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { PartnerApiModule } from './partner-api/partner-api.module';
import { PARTNER_API_VERSION } from '@restaurant-os/contracts';

/** Exportada para o spec provar o comportamento de `req.ip` sem subir o Nest. */
export function parseTrustProxy(value: string) {
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === 'false') return false;
  if (normalized === 'true') return 1;

  const numeric = Number(normalized);
  if (Number.isInteger(numeric) && numeric >= 0) return numeric;

  return value;
}

export async function bootstrapApi() {
  // Preserva o corpo exato para validação HMAC de webhooks. O parser do Nest
  // continua aplicando seus limites; apenas a cópia bruta fica disponível nas
  // rotas que explicitamente a consomem.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  const configService = app.get(ConfigService);

  const port = configService.get<number>('PORT', 3333);
  const trustProxy = configService.get<string>('TRUST_PROXY', '');
  if (trustProxy.trim()) {
    app.set('trust proxy', parseTrustProxy(trustProxy));
  }

  const railwayPublicDomain = configService.get<string>(
    'RAILWAY_PUBLIC_DOMAIN',
    '',
  );
  const configuredOrigins = [
    configService.get<string>('CORS_ORIGIN', ''),
    configService.get<string>('FRONTEND_URL', ''),
    railwayPublicDomain
      ? railwayPublicDomain.startsWith('http')
        ? railwayPublicDomain
        : `https://${railwayPublicDomain}`
      : '',
    // A loja publica vive em dominio PROPRIO e chama /api/public/v1 do
    // navegador do cliente: sem esta entrada o preflight reprova e o cardapio
    // nunca carrega.
    //
    // Aqui a origem entra sem ressalva. No `CsrfOriginGuard` ela entra APENAS
    // nas rotas /api/public/v1/*, e a assimetria e o ponto: aquele guarda
    // decide quem pode disparar rota de sessao com cookie, e promover a pagina
    // anonima a origem confiavel em todo o resto faria um XSS nela alcancar
    // /auth/refresh com a mesma bencao que o admin tem — exatamente o raio de
    // explosao que separar os dois apps evita.
    configService.get<string>('PUBLIC_STORE_ORIGIN', ''),
  ];
  const allowedOrigins = configuredOrigins
    .flatMap((origin) => origin.split(','))
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    exposedHeaders: ['x-request-id', 'traceparent'],
  });

  // Headers explícitos (S4): HSTS 1 ano + subdomínios e CSP restritiva.
  // A API serve JSON + Swagger UI; style-src 'unsafe-inline' é o mínimo que o
  // Swagger UI exige, o resto fica em 'self'/'none'.
  app.use(
    helmet({
      strictTransportSecurity: {
        maxAge: 31536000,
        includeSubDomains: true,
      },
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          'default-src': ["'self'"],
          'base-uri': ["'self'"],
          'font-src': ["'self'", 'data:'],
          'form-action': ["'self'"],
          'frame-ancestors': ["'none'"],
          'img-src': ["'self'", 'data:'],
          'object-src': ["'none'"],
          'script-src': ["'self'"],
          'script-src-attr': ["'none'"],
          'style-src': ["'self'", "'unsafe-inline'"],
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use(compression());
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const partnerContract = new DocumentBuilder()
    .setTitle('Restaurant OS Partner API')
    .setDescription(
      'API pública read-only, tenant-aware, paginada por cursor e autenticada por credencial de aplicação.',
    )
    .setVersion(PARTNER_API_VERSION)
    .addApiKey(
      { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      'partnerApiKey',
    )
    .build();
  const partnerDocument = SwaggerModule.createDocument(app, partnerContract, {
    include: [PartnerApiModule],
  });
  SwaggerModule.setup('openapi/v1', app, partnerDocument, {
    useGlobalPrefix: true,
    jsonDocumentUrl: 'openapi/v1.json',
  });

  try {
    await app.listen(port, '0.0.0.0');
  } catch (error) {
    try {
      await app.close();
    } catch {
      // Preserva a falha original de listen/bootstrap.
    }
    throw error;
  }
  console.info(`API running on http://localhost:${port}/api`);
  return app;
}
