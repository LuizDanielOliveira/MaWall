import { Module } from '@nestjs/common';
import { CaptchaService } from './captcha.service';
import { SyntheticMonitorAdmission } from './synthetic-monitor-admission';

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
 *
 * A ADMISSAO DO CANARIO (02/10/2026) mora ao lado do captcha porque e a
 * resposta a mesma pergunta para UM chamador so — o robo de producao que nao
 * resolve desafio. Ela nao conhece o storefront: recebe slug resolvido,
 * cabecalho e duas flags. Ver `synthetic-monitor-admission.ts`.
 */
@Module({
  providers: [CaptchaService, SyntheticMonitorAdmission],
  exports: [CaptchaService, SyntheticMonitorAdmission],
})
export class AntifraudModule {}
