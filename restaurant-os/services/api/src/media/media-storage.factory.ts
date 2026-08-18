import { Logger } from '@nestjs/common';
import { DisabledStorageAdapter } from './disabled-storage.adapter';
import { R2StorageAdapter, type R2StorageConfig } from './r2-storage.adapter';
import type { MediaStorageDriver, StorageAdapter } from './media-storage';

/** Token de injecao. Consumidores dependem da PORTA, nunca do driver. */
export const MEDIA_STORAGE = 'MEDIA_STORAGE';

/** As cinco variaveis que so existem quando o driver e `r2`. */
export const MEDIA_R2_REQUIRED_KEYS = [
  'MEDIA_R2_ACCOUNT_ID',
  'MEDIA_R2_BUCKET',
  'MEDIA_R2_ACCESS_KEY_ID',
  'MEDIA_R2_SECRET_ACCESS_KEY',
  'MEDIA_PUBLIC_BASE_URL',
] as const;

export type MediaStorageResolution =
  | { driver: 'disabled'; missing: readonly string[] }
  | { driver: 'r2'; config: R2StorageConfig };

/**
 * Resolve a configuracao SEM nunca ligar o armazenamento por acidente.
 *
 * Mesma disciplina de `resolveReleaseCapabilities`: ausencia e valor
 * desconhecido caem no estado seguro. `MEDIA_STORAGE_DRIVER=r2` sem credencial
 * ja e recusado no boot pelo `env.schema`; esta funcao repete a checagem
 * porque ela tambem roda em processos que nao passam por aquele caminho — e um
 * segundo "nao" e mais barato que um `S3Client` com credencial vazia.
 *
 * NUNCA devolve, registra ou embute valor de credencial: `missing` carrega
 * apenas o NOME da variavel ausente.
 */
export function resolveMediaStorage(
  getValue: (key: string) => unknown,
): MediaStorageResolution {
  const driver = readDriver(getValue('MEDIA_STORAGE_DRIVER'));
  if (driver !== 'r2') return { driver: 'disabled', missing: [] };

  const values = new Map<string, string>();
  const missing: string[] = [];
  for (const key of MEDIA_R2_REQUIRED_KEYS) {
    const value = getValue(key);
    if (typeof value === 'string' && value.trim() !== '') {
      values.set(key, value.trim());
    } else {
      missing.push(key);
    }
  }
  if (missing.length > 0) return { driver: 'disabled', missing };

  return {
    driver: 'r2',
    config: {
      accountId: values.get('MEDIA_R2_ACCOUNT_ID') as string,
      bucket: values.get('MEDIA_R2_BUCKET') as string,
      accessKeyId: values.get('MEDIA_R2_ACCESS_KEY_ID') as string,
      secretAccessKey: values.get('MEDIA_R2_SECRET_ACCESS_KEY') as string,
      publicBaseUrl: values.get('MEDIA_PUBLIC_BASE_URL') as string,
    },
  };
}

/**
 * Constroi o adapter. Falha de CONSTRUCAO (ex.: base publica em http) tambem
 * cai para o adapter desligado: um processo que nao sobe e pior que um upload
 * que responde 503 explicando o motivo.
 */
export function createMediaStorageAdapter(
  getValue: (key: string) => unknown,
  logger: Pick<Logger, 'log' | 'warn'> = new Logger('MediaStorage'),
): StorageAdapter {
  const resolution = resolveMediaStorage(getValue);

  if (resolution.driver === 'disabled') {
    logger.warn(
      resolution.missing.length > 0
        ? `Armazenamento de midia DESLIGADO: MEDIA_STORAGE_DRIVER=r2 sem ${resolution.missing.join(', ')}.`
        : 'Armazenamento de midia DESLIGADO (MEDIA_STORAGE_DRIVER=disabled). Upload responde 503 nomeado.',
    );
    return new DisabledStorageAdapter();
  }

  try {
    const adapter = new R2StorageAdapter(resolution.config);
    // Registra o bucket e a base publica — nenhum dos dois e segredo. A chave
    // e o secret NUNCA aparecem aqui, nem truncados.
    logger.log(
      `Armazenamento de midia em R2 (bucket ${resolution.config.bucket}).`,
    );
    return adapter;
  } catch (error) {
    logger.warn(
      `Armazenamento de midia DESLIGADO: configuracao de R2 recusada (${describe(error)}).`,
    );
    return new DisabledStorageAdapter();
  }
}

function readDriver(value: unknown): MediaStorageDriver {
  return value === 'r2' ? 'r2' : 'disabled';
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'erro desconhecido';
}
