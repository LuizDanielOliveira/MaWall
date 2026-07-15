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

function parseTrustProxy(value: string) {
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

  app.use(helmet());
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
