import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import type { Request } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { PartnerApiModule } from './partner-api/partner-api.module';
import { PARTNER_API_VERSION } from '@restaurant-os/contracts';
import { parseTrustProxy } from './config/trust-proxy';
import { BrowserOriginPolicy } from './security/browser-origin-policy';
import { SafeStructuredLogger } from './observability/structured-logger';
import { studioLayoutBodyParser } from './floor-maps/studio-layout-body-parser';
import { settlementImportBodyParser } from './payments/settlement/settlement-body-parser';
import { resolveListenHost } from './config/listen-host';

export { parseTrustProxy } from './config/trust-proxy';

export async function bootstrapApi() {
  // Preserva o corpo exato para validação HMAC de webhooks. O parser do Nest
  // continua aplicando seus limites; apenas a cópia bruta fica disponível nas
  // rotas que explicitamente a consomem.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: new SafeStructuredLogger(),
  });
  const configService = app.get(ConfigService);

  const port = configService.get<number>('PORT', 3333);
  const listenHost = resolveListenHost(
    configService.get<string>('LISTEN_HOST'),
  );
  const trustProxy = configService.get<string>('TRUST_PROXY', '');
  const parsedTrustProxy = parseTrustProxy(trustProxy, {
    allowHopCount: configService.get<string>('NODE_ENV') !== 'production',
  });
  if (parsedTrustProxy !== false) {
    app.set('trust proxy', parsedTrustProxy);
  }

  app.setGlobalPrefix('api');
  const browserOrigins = new BrowserOriginPolicy(configService);
  app.enableCors((request: Request, callback) => {
    callback(
      null,
      browserOrigins.corsDecision(
        request.originalUrl ?? request.url,
        request.headers.origin,
      ),
    );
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
  // The optional graphic layout has its own bounded payload. Other routes,
  // including signed webhooks, retain Nest's parser and original limits.
  app.use(studioLayoutBodyParser);
  // O import do relatorio de liberacoes carrega o CSV inteiro como texto no
  // JSON; um mes real passa dos 100 KB do parser padrao. So essa rota abre.
  app.use(settlementImportBodyParser);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (
    configService.get<string>('PARTNER_API_DOCS_ENABLED', 'false') === 'true'
  ) {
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
  }

  try {
    await app.listen(port, listenHost);
  } catch (error) {
    try {
      await app.close();
    } catch {
      // Preserva a falha original de listen/bootstrap.
    }
    throw error;
  }
  // Nest's process logger fingerprints free-form strings and adds release SHA.
  // Do not print a raw origin/port outside that boundary.
  return app;
}
