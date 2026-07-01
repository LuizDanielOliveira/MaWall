import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const configService = app.get(ConfigService);

  const port = configService.get<number>('PORT', 3333);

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

  await app.listen(port, '0.0.0.0');

  console.log(`API running on http://localhost:${port}/api`);
}

bootstrap();
