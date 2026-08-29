import { IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';

/**
 * O batimento carrega o MINIMO: quem esta ligado na impressora e desde quando.
 * Nenhum dado de pedido, de cliente ou de usuario entra aqui — o sinal precisa
 * dizer apenas "tem navegador consumindo o feed", e tudo que ele carregar a
 * mais vira dado exposto numa rota de altissima frequencia.
 */
export class PrintFeedHeartbeatDto {
  /**
   * Identidade opaca do APARELHO. O formato e fechado porque ela vira parte da
   * chave do registro: caractere fora disso quebraria o keyspace.
   */
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/)
  deviceId!: string;

  /** Epoch ms de quando este aparelho assumiu a impressora. */
  @IsOptional()
  @IsInt()
  @Min(0)
  watchingSinceMs?: number;
}
