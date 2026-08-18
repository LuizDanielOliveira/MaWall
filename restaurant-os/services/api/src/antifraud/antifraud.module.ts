import { Module } from '@nestjs/common';
import { CaptchaService } from './captcha.service';

/**
 * Antifraude que não conhece o storefront.
 *
 * Só o captcha mora aqui, e de propósito: ele é uma pergunta genérica ("é
 * gente?") que qualquer superfície anônima futura — um formulário de reserva,
 * uma pesquisa pública — vai querer fazer com a mesma configuração e a mesma
 * política de indisponibilidade.
 *
 * O que é ESPECÍFICO do link público (limite de tentativa de pagamento por
 * origem, detecção de recusa em série, alerta para a central) mora em
 * `public-store/checkout-attempt-guard.service.ts`, junto do resto do
 * storefront. Trazer aquilo para cá obrigaria este módulo a conhecer o contador
 * de cota da loja e o barramento de sinais do link — e um módulo "antifraude"
 * que precisa de metade do storefront para existir não é uma camada, é um
 * nome novo para o mesmo lugar.
 */
@Module({
  providers: [CaptchaService],
  exports: [CaptchaService],
})
export class AntifraudModule {}
