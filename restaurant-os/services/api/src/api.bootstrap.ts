import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';

function parseTrustProxy(value: string) {
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === 'false') return false;
  if (normalized === 'true') return 1;

  const numeric = Number(normalized);
  if (Number.isInteger(numeric) && numeric >= 0) return numeric;

  return value;
}

export async function bootstrapApi() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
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
