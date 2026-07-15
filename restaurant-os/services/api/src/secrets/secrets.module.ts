import { Global, Module } from '@nestjs/common';
import { NuvemFiscalSecretsPreflight } from './nuvem-fiscal-secrets.preflight';
import { SecretResolverService } from './secret-resolver.service';

@Global()
@Module({
  providers: [SecretResolverService, NuvemFiscalSecretsPreflight],
  exports: [SecretResolverService],
})
export class SecretsModule {}
