import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';

const PUBLIC_FRONTEND_ORIGIN = 'https://restaurante-os.up.railway.app';
const CORS_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const CORS_ALLOWED_HEADERS = [
  'Origin',
  'X-Requested-With',
  'Content-Type',
  'Accept',
  'Authorization',
  'X-CSRF-Token',
  'Idempotency-Key',
];

function parseTrustProxy(value: string) {
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === 'false') return false;
  if (normalized === 'true') return 1;

  const numeric = Number(normalized);
  if (Number.isInteger(numeric) && numeric >= 0) return numeric;

  return value;
}

function normalizeOrigin(value: string) {
  try {
    return new URL(value).origin;
  } catch {
    return value.trim().replace(/\/+$/, '');
  }
}

const parseOrigins = (...values: Array<string | undefined>) => {
  return values
    .filter(Boolean)
    .flatMap((value) => String(value).split(','))
    .map((origin) => normalizeOrigin(origin.trim()))
    .filter(Boolean);
};

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  const configService = app.get(ConfigService);

  const port = configService.get<number>('PORT', 3333);
  const trustProxy = configService.get<string>('TRUST_PROXY', '');
  if (trustProxy.trim()) {
    app.set('trust proxy', parseTrustProxy(trustProxy));
  }

  const allowedOrigins = Array.from(
    new Set([
      ...parseOrigins(
        process.env.CORS_ORIGIN,
        process.env.CORS_ORIGEM,
        process.env.FRONTEND_URL,
      ),
      PUBLIC_FRONTEND_ORIGIN,
    ]),
  );

  app.setGlobalPrefix('api');

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }

      if (allowedOrigins.includes(normalizeOrigin(origin))) {
        return callback(null, true);
      }

      return callback(
        new Error(`Origin not allowed by CORS: ${origin}`),
        false,
      );
    },
    credentials: true,
    methods: CORS_METHODS,
    allowedHeaders: CORS_ALLOWED_HEADERS,
    exposedHeaders: ['Content-Length'],
    optionsSuccessStatus: 204,
    preflightContinue: false,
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

  console.log('[BOOT] CORS allowed origins:', allowedOrigins);
  console.log('[BOOT] NODE_ENV:', process.env.NODE_ENV);
  console.log('[BOOT] PORT:', process.env.PORT);

  await app.listen(port, '0.0.0.0');

  console.log(`API running on http://localhost:${port}/api`);
}

void bootstrap();
