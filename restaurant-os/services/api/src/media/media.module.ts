import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseModule } from '../database/database.module';
import { UsersModule } from '../users/users.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import {
  MEDIA_STORAGE,
  createMediaStorageAdapter,
} from './media-storage.factory';

/**
 * Armazenamento de imagem da loja.
 *
 * `UsersModule` entra porque `PermissionGuard` depende de `UsersService`.
 * SEM `JwtModule.register({})` aqui — ver `jwt.constants.ts`.
 *
 * O adapter e escolhido UMA VEZ, no boot, a partir da env. Sem credencial o
 * container recebe `DisabledStorageAdapter` e a rota responde 503 nomeado; o
 * processo sobe igual, porque um sistema inteiro nao para de servir pedido por
 * causa de uma logo que nao pode ser trocada.
 */
@Module({
  imports: [DatabaseModule, UsersModule],
  controllers: [MediaController],
  providers: [
    MediaService,
    {
      provide: MEDIA_STORAGE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createMediaStorageAdapter((key) => config.get(key)),
    },
  ],
  exports: [MediaService, MEDIA_STORAGE],
})
export class MediaModule {}
