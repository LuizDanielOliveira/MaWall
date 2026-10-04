# Sacola, cupons e conta — 01/10/2026

Base `f394796ffe875050ef45f6826f1adc2f8e7083e2`, checkout principal MaWall, branch `feat/loja-app-v5`. Sem commit, deploy, alteração de flags/configuração, acesso ao navegador ou chamada de provedor por este agente.

## Delta pronto para prova visual

- Sacola: o trilho de sugestões mantém scroll horizontal sem barra e o próximo cartão aparente. Mídias têm altura uniforme; nomes reservam duas linhas e preços se alinham na base. A ação “Ver cupons desta filial” tem uma linha própria, ícone, separação e espaço após o campo.
- Cupons: tickets proporcionais, recortes circulares completos sobre a separação perfurada, brilho derivado da marca, ação em pill e condições agrupadas. Valor do desconto, mínimo, modalidade, primeiro pedido, validade e decisão real da cotação preservados.
- Conta autenticada: identidade compacta seguida diretamente do Clube; endereços, pagamento e notificações vêm primeiro. Editar nome permanece acessível como item de conta. Os handlers de sessão, API, endereço, carteira, consentimento, privacidade e recuperação foram preservados.
- Clube ativo: estrutura do cartão e trilho aproxima o HTML; recompensas reais têm títulos/preços/ações alinhados. Não há saldo ou produto de exemplo.
- Clube indisponível: cartão visual explícito, sem declarar que foi “pausado” quando nunca esteve ativo. Catálogo ausente não vira saldo zero. Recibos privados existentes permanecem visíveis e copiáveis como antes.
- Visitante: convite visual do Clube. “Entrar ou criar conta” somente se a capacidade de conta real estiver ligada; navega ao fluxo existente. Nenhum dado digitado no aparelho é tratado como conta ou saldo.

Arquivos desta frente: `CouponChip.tsx`, `CouponsScreen.tsx`, `AccountScreen.tsx`, `VerifiedAccountScreen.tsx`, `AccountLoyalty.tsx`, **novo** `AccountClubInvitation.tsx`; `shop-catalog.css` somente seletores cart/upsell/coupon; `shop-coupons.css`, `shop-account.css`, `shop-loyalty-account.css`; testes `account-local.behavior.test.ts` e `loyalty-account.behavior.test.ts`.

Provas: `ui-oct01-account-coupons-focused.log` **53/53 PASS**, cobrindo cascata CSS, conta local/privada, resgates/recibos e cupons; `ui-oct01-account-coupons-typecheck.log` exit0; `git diff --check` exit0. O teste novo confirma ausência de saldo inferido para visitante e navegação para conta apenas com a capacidade ligada. Build conjunto e CUA ficam com o coordenador; este recibo não declara paridade visual já confirmada.

## Configuração real do Clube para o coordenador

Rota `/app/settings/storefront` → passo **Promoções e clientes** → **Clube de pontos** → **Editar**. O programa pertence à rede/tenant e exige gestão da rede; não é uma configuração comercial isolada da filial.

| Campo | Limites da UI |
| --- | --- |
| Habilitar Clube (`enabled`) | Bloqueado ao ligar se `customerLoginResolved=false` |
| Nome (`name`) | Obrigatório, até24 caracteres |
| Pontos por R$1 (`pointsPerReal`) | Inteiro1–100 |
| Bônus por avaliação (`ratingBonusPoints`) | Inteiro0–1000 |
| Máximo de pontos por cliente por dia (`maxPointsPerDay`) | Inteiro1–100000 |
| Meses sem ganho para expirar (`pointsExpireMonths`) | Inteiro0–36; zero significa nunca |
| Níveis (`levels`) | Até5; nome e mínimos inteiros crescentes |

**Adicionar recompensa** grava nome, produto real obrigatório, custo1–100000 pontos, emoji, foto, ativo e posição. `GET/PUT /v1/storefront/loyalty` e CRUD `/v1/storefront/loyalty/rewards` já estão conectados.

A disponibilidade global de login por senha/OTP libera a edição de `enabled`; a vitrine pública ainda depende do toggle de conta da filial. Resgate novo também exige `PUBLIC_COUPON`. Pontos nascem em pedidos entregues, produtos menos descontos, sem frete; pagamento na entrega amadurece após24h. Não mexi nessas regras.

O catálogo autenticado retorna `null` quando não há programa ativo nem benefício salvo. Se existem cupons privados emitidos, retorna `enabled=false` e os recibos da conta/filial. A UI nova representa esses dois estados sem fabricar saldo/recompensa e mantém o retry de resgate pendente. Ativar1ponto/R$1, bônus20 ou recompensa específica continua sendo uma escolha comercial a ser tratada pelo coordenador com o dono.
