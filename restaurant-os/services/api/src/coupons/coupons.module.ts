import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DatabaseModule } from '../database/database.module';
import { CouponsAdminController } from './coupons-admin.controller';
import { CouponsAdminService } from './coupons-admin.service';
import { CouponsService } from './coupons.service';

/**
 * Cupom e frete gratis acima de X (D1).
 *
 * SEM ROTA ANONIMA, e isso e a decisao mais importante deste modulo. Cupom NAO
 * ganha rota publica propria: ele entra no `POST /quote` que ja existe e sai
 * dentro do token assinado, pelo mesmo motivo da taxa de entrega. Uma rota
 * `POST /coupon/validate` anonima seria um oraculo de enumeracao com resposta
 * binaria — um dicionario e um laco revelariam o catalogo inteiro de promocoes
 * da loja. Alem disso o contrato de CI compara o CONJUNTO de rotas anonimas:
 * uma setima deixa o build vermelho e exige justificativa propria.
 *
 * A ADMINISTRACAO, PROMETIDA AQUI DESDE O PRIMEIRO DIA, AGORA EXISTE. Este
 * cabecalho dizia que ela "mora onde as outras configuracoes da filial ja
 * moram" — e por meses ela nao morou em lugar nenhum: sem controller, a unica
 * forma de um cupom nascer era um INSERT a mao no banco, e a frente inteira
 * (cotacao, desconto, debito por CAS, livro de resgates) era codigo pronto e
 * inalcancavel para o restaurante. `CouponsAdminController` fecha esse buraco
 * em `v1/storefront/coupons`, ao lado de `v1/storefront/config`, inteiramente
 * atras de `JwtAuthGuard` + `PermissionGuard`.
 */
@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [CouponsAdminController],
  providers: [CouponsService, CouponsAdminService],
  exports: [CouponsService],
})
export class CouponsModule {}
