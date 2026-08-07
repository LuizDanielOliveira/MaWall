import { Global, Module } from '@nestjs/common';
import { NuvemFiscalSecretsPreflight } from './nuvem-fiscal-secrets.preflight';
import { SecretResolverService } from './secret-resolver.service';
import { SecretRewrapService } from './secret-rewrap.service';

@Global()
@Module({
  providers: [
    SecretResolverService,
    SecretRewrapService,
    NuvemFiscalSecretsPreflight,
  ],
  exports: [SecretResolverService, SecretRewrapService],
})
export class SecretsModule {}
