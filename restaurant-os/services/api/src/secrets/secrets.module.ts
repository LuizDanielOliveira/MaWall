import { Global, Module } from '@nestjs/common';
import {
  EnvMasterKeyProvider,
  MASTER_KEY_PROVIDER,
} from './master-key.provider';
import { NuvemFiscalSecretsPreflight } from './nuvem-fiscal-secrets.preflight';
import { SecretResolverService } from './secret-resolver.service';
import { SecretRewrapService } from './secret-rewrap.service';

@Global()
@Module({
  providers: [
    { provide: MASTER_KEY_PROVIDER, useClass: EnvMasterKeyProvider },
    SecretResolverService,
    SecretRewrapService,
    NuvemFiscalSecretsPreflight,
  ],
  exports: [MASTER_KEY_PROVIDER, SecretResolverService, SecretRewrapService],
})
export class SecretsModule {}
