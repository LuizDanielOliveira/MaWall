import { BadRequestException } from '@nestjs/common';
import { assertHttpsUrl, MediaStorageError } from '../media/media-storage';

export const STOREFRONT_IMAGE_ORIGIN_REJECTED =
  'STOREFRONT_IMAGE_ORIGIN_REJECTED';
export const STOREFRONT_IMAGE_STORAGE_UNAVAILABLE =
  'STOREFRONT_IMAGE_STORAGE_UNAVAILABLE';

/**
 * A REGRA DE ORIGEM DE TODA IMAGEM DA LOJA — logo, capa, banner, story,
 * complemento, recompensa (plano §2, S-12).
 *
 * O QUE ESTAVA ERRADO. `logoUrl`/`coverUrl` eram `@IsString @MaxLength(500)` e
 * iam para o banco VERBATIM (`storefront-admin.service.ts`, `identidadePatch`).
 * O valor sai numa rota ANONIMA dentro de um `<img src>`: qualquer URL que o
 * dono (ou quem tiver a sessao dele) gravasse virava um pedido do navegador de
 * TODO cliente da loja para um host de terceiro — um rastreador de IP gratis
 * com a marca do restaurante em cima, ou um `http://` que o navegador bloqueia
 * como mixed content e a imagem simplesmente nao aparece.
 *
 * A REGRA: `https:` E a MESMA origem de `MEDIA_PUBLIC_BASE_URL` — o dominio do
 * nosso armazenamento, para onde o uploader (`POST /v1/media/uploads` →
 * `/confirm`) ja devolve `asset.publicUrl`. Nada fora dele grava.
 *
 * CONSEQUENCIA ENQUANTO O R2 NAO ESTIVER ATIVO (plano §7): sem
 * `MEDIA_PUBLIC_BASE_URL` configurada, NENHUM campo de imagem pode ser escrito
 * — nem o legado. Limpar (`null`) continua permitido. A alternativa (aceitar
 * qualquer https "enquanto nao ha armazenamento") reabriria o buraco acima com
 * um prazo de validade que ninguem controla.
 *
 * O `assertHttpsUrl` e o de `media-storage.ts`, e nao uma copia: uma regra de
 * URL segura por arquivo e como duas regras passam a discordar.
 */
export function assertMediaOriginUrl(
  value: string,
  label: string,
  mediaPublicBaseUrl: string | null | undefined,
): string {
  const base = mediaPublicBaseUrl?.trim();
  if (!base) {
    throw new BadRequestException({
      statusCode: 400,
      code: STOREFRONT_IMAGE_STORAGE_UNAVAILABLE,
      message:
        `${label}: o armazenamento de imagens ainda nao esta ativo nesta ` +
        'instalacao, entao nenhuma imagem pode ser gravada. Limpar o campo ' +
        'continua permitido.',
    });
  }

  let normalized: string;
  let origin: string;
  try {
    normalized = assertHttpsUrl(value, label);
    origin = new URL(base).origin;
  } catch (error) {
    if (error instanceof MediaStorageError) {
      throw new BadRequestException({
        statusCode: 400,
        code: STOREFRONT_IMAGE_ORIGIN_REJECTED,
        message: error.message,
      });
    }
    throw error;
  }

  if (new URL(normalized).origin !== origin) {
    throw new BadRequestException({
      statusCode: 400,
      code: STOREFRONT_IMAGE_ORIGIN_REJECTED,
      message:
        `${label} precisa apontar para o armazenamento de imagens da ` +
        'plataforma. Envie a imagem pelo botao de upload em vez de colar um ' +
        'endereco.',
    });
  }
  return normalized;
}

/**
 * `null` limpa; ausente nao mexe; texto passa pela regra. Um `""` conta como
 * limpar — a tela manda vazio quando o dono apaga o campo.
 */
export function normalizeImageUrlInput(
  value: string | null | undefined,
  label: string,
  mediaPublicBaseUrl: string | null | undefined,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return assertMediaOriginUrl(trimmed, label, mediaPublicBaseUrl);
}
