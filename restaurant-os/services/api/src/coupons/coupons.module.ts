import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { CouponsService } from './coupons.service';

/**
 * Cupom e frete gratis acima de X (D1).
 *
 * SEM CONTROLLER, e isso e a decisao mais importante deste modulo. Cupom NAO
 * ganha rota propria: ele entra no `POST /quote` que ja existe e sai dentro do
 * token assinado, pelo mesmo motivo da taxa de entrega. Uma rota
 * `POST /coupon/validate` anonima seria um oraculo de enumeracao com resposta
 * binaria — um dicionario e um laco revelariam o catalogo inteiro de promocoes
 * da loja. Alem disso o contrato de CI compara o CONJUNTO de rotas anonimas:
 * uma setima deixa o build vermelho e exige justificativa propria.
 *
 * A administracao dos cupons (o dono cadastrando a promocao) e superficie
 * AUTENTICADA e mora onde as outras configuracoes da filial ja moram; este
 * modulo so expoe a regra de aplicacao e o debito.
 */
@Module({
  imports: [DatabaseModule],
  providers: [CouponsService],
  exports: [CouponsService],
})
export class CouponsModule {}
