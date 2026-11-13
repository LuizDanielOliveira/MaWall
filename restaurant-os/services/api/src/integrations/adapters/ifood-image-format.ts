import sharp from 'sharp';

/**
 * O UPLOAD DE IMAGEM DO IFOOD SO ACEITA JPG E PNG (medido em 12/11/2026).
 *
 * A resposta do parceiro para qualquer outro formato e literal:
 * `HTTP 400: Invalid image type. Image type must be jpg,jpeg,png`.
 *
 * O navegador do MaWall converte toda foto enviada do aparelho para WebP
 * (`product-media-upload.ts`), porque e o que a loja publica carrega mais
 * rapido. Sem esta conversao, nenhuma foto enviada do aparelho chegava ao
 * iFood: o item subia, a foto virava aviso e o cardapio la ficava sem imagem.
 *
 * A decisao e pelo CONTEUDO, nunca pelo `Content-Type`: a URL e texto livre do
 * operador e o cabecalho de um CDN qualquer nao e prova do formato. JPEG e PNG
 * passam intactos (mesmos bytes, mesmo hash de cache); todo o resto e
 * reencodado em JPEG, com fundo branco onde havia transparencia — JPEG nao tem
 * canal alfa e o preto padrao estragaria foto de produto recortada.
 */
export type IfoodImage = { bytes: Buffer; contentType: string };

const JPEG_QUALITY = 88;

function sniff(bytes: Buffer): 'image/jpeg' | 'image/png' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8)
    return bytes[2] === 0xff ? 'image/jpeg' : null;
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'image/png';
  return null;
}

export async function toIfoodAcceptedImage(bytes: Buffer): Promise<IfoodImage> {
  const native = sniff(bytes);
  if (native) return { bytes, contentType: native };
  try {
    const converted = await sharp(bytes, { failOn: 'error' })
      .rotate()
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
      .toBuffer();
    return { bytes: converted, contentType: 'image/jpeg' };
  } catch {
    // Mensagem propria: o erro do libvips cita buffers e nao ajuda o operador.
    throw new Error(
      'A foto nao esta em um formato de imagem que possa ser convertido para JPG.',
    );
  }
}
