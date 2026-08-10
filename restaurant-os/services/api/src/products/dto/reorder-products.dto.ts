import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
} from 'class-validator';

/**
 * A ordem INTEIRA de uma categoria, numa requisição só.
 *
 * O motivo de a rota ser assim — e não um `PATCH` por produto — está escrito
 * em `ProductsService.reorder`, junto do código que aplica a transação.
 */
export class ReorderProductsDto {
  /**
   * A categoria cuja ordem está sendo reescrita.
   *
   * VEM NO CORPO, e não na URL, porque `null` é um valor legítimo: o cardápio
   * público tem uma seção final com os produtos sem categoria (`Outros`), que
   * também precisa de ordem — e não existe `/categories/null`. O mesmo padrão
   * de `UpdateProductDto.categoryId`: `@IsOptional()` já aceita `null`.
   */
  @IsOptional()
  @IsString()
  categoryId?: string | null;

  /**
   * Os ids dos produtos da categoria, na ordem desejada. A posição no array
   * VIRA o `sortOrder` (0, 1, 2…) — o cliente não envia números, envia ordem.
   * Um número enviado pelo cliente seria uma segunda fonte de verdade sobre a
   * mesma coisa, e as duas divergiriam no primeiro arrasto.
   *
   * O teto existe para limitar o trabalho da transação (uma escrita por id) e é
   * folgado de propósito: nenhuma categoria real de restaurante chega perto.
   */
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsString({ each: true })
  productIds!: string[];
}
