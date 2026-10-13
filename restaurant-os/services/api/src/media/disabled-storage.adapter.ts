import {
  MEDIA_ERROR,
  MediaStorageError,
  type PresignedUpload,
  type StorageAdapter,
  type StoredObjectFacts,
} from './media-storage';

/**
 * O adapter que EXISTE para dizer "nao ha credencial", em voz alta.
 *
 * Espelha o espirito de `config/release-capabilities.ts`: capacidade sem a
 * dependencia real resolve DESLIGADA, e desligada e um estado nomeado — nunca
 * um sucesso silencioso, nunca um 500 que parece bug. Sem ele, a alternativa
 * seria um `S3Client` construido com credencial `undefined`: o boot passaria,
 * o dono clicaria em "enviar logo" e receberia um erro de rede da AWS tres
 * segundos depois, sem nome e sem culpado.
 *
 * Todo metodo falha com o MESMO codigo, porque a causa e a mesma e o conserto
 * tambem: configurar `MEDIA_STORAGE_DRIVER=r2` com as cinco variaveis.
 */
export class DisabledStorageAdapter implements StorageAdapter {
  readonly driver = 'disabled' as const;

  createUploadUrl(): Promise<PresignedUpload> {
    return Promise.reject(notConfigured());
  }

  headObject(): Promise<StoredObjectFacts | null> {
    return Promise.reject(notConfigured());
  }

  readObjectHeader(): Promise<Uint8Array> {
    return Promise.reject(notConfigured());
  }

  deleteObject(): Promise<void> {
    return Promise.reject(notConfigured());
  }

  promoteObject(): Promise<void> {
    return Promise.reject(notConfigured());
  }

  publicUrlFor(): string {
    throw notConfigured();
  }
}

function notConfigured() {
  return new MediaStorageError(
    MEDIA_ERROR.STORAGE_NOT_CONFIGURED,
    'O armazenamento de imagens ainda nao foi configurado nesta instalacao. ' +
      'Enquanto isso, endereco de imagem continua sendo colado a mao.',
  );
}
