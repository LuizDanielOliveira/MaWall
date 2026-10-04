# Matriz final de prova — 25 estados da loja

Consolidação dos recibos do coordenador; sem novos testes. **CUA = navegador local com API/PSP simulados**, exceto produção expressamente indicada. Capturas em `../repair-public-proof/`; componentes em `apps/menu/src`. Não é recibo de rollout nem certificação de todas as combinações.

| Estado | Implementação | Prova atual |
|---|---|---|
| 1a Capa | MenuScreen/StoreIdentity | CUA: capa/rail/sacola; `detail-quantity-390.png`. |
| 1b Promo | MenuScreen/BannerCarousel | Código/testes; sem CUA final da variante. |
| 1c Boas-vindas | WelcomeCouponPopup | CUA **produção**: BEMVINDO10/30%/R$20; `welcome-configured.jpg`. |
| 1d Filial | BranchSwitcher | Código/contratos; sem troca final comprovada. |
| 1e Fechada | MenuScreen/disponibilidade | CUA **produção** fechada às23:16: `production-home-closed-390.png`; observação válida naquele instante, ver atualização abaixo. |
| 1f Página | ProductScreen | CUA: `detail-product-page-390.png`; vídeo/fallback conferido. |
| 1g Gaveta | ProductScreen/Sheet | CUA: `detail-product-sheet-390.png`. |
| 1h Travessa | BuilderScreen/modifiers | CUA G+metades+arroz=154,70/edição; `candidate-builder-G-15470.png`. |
| 1i Sacola | CartScreen | CUA soma/edição/remover/desfazer; `cart-inline-undo.jpg`. |
| 1j Checkout único | CheckoutScreen/AddressStep | CUA: `final-checkout-320.png`, `final-checkout-390.png`. |
| 1k Mesa/agendado | TableCheckoutScreen/CheckoutScreen | Código/testes; sem CUA final desta combinação. |
| 1l Etapa1 | CheckoutScreen | CUA: `detail-checkout-step1-390.png`. |
| 1m Etapa2 | CheckoutScreen/CardPaymentForm | CUA: `detail-checkout-step2-card-390.png`. |
| 1n Revisão3 | CheckoutScreen | CUA sem envio antecipado/overflow; `detail-review-step3-final-320.png`. |
| 1o Pix | PixScreen | CUA QR/cópia/consulta mantém PENDING; `final-pix-simulated-390.png`. |
| 1p Acompanhar/aviso | TrackingScreen/NotificationBanner | CUA status/itens/total/aviso; `detail-order-notification-390.png`. |
| 1q Avaliar | RateScreen/api-review | CUA envio5/5 e F5; `detail-rate-persisted-390.png`. Bônus: testes API/PG. |
| 1r Pedidos/repetir | OrdersScreen | CUA visitante:1 pedido/2 itens/R$22; clique abriu tracking correto PAID local. `final-orders-guest-390.png`; sem prova de histórico privado/repetir. |
| 1s Cupons | CouponsScreen | CUA390: BEMVINDO10/30%/mínimoR$20, ações visíveis; `final-coupons-390.png`. Aplicar não foi clicado. |
| 1t Conta/Clube | VerifiedAccountScreen/AccountAddressManager/AccountLoyalty/AccountWallet | CUA restauração/agenda/Clube150→50; `candidate-club-390.png`, `final-address-choices-390.png`. |
| 1u Entrar | PasswordLogin/LoginScreen | CUA local login+F5; configuração **produção** habilitada: `production-password-account-enabled.png`. Não certifica login real. |
| 1v Cartão frente | CardPaymentForm/AccountCardPaymentForm/Card3D | CUA novo/salvo/consentimento/validação; `detail-card-compact-final-320.png`. |
| 1w Verso | Card3D/SavedCardPaymentForm | CUA foco CVV/retorno; `final-card-back-390.png`; eventos seguros testados. |
| 1x Banco | BankConfirmation/ponte3ds | CUA desafio/PENDING/janela local; `detail-bank-challenge-final-320.png`, `detail-bank-popup-observed.png`. |
| 1y Aprovado | PaymentApproved | CUA PAID→confete→tracking; `detail-bank-paid-receipt-final-320.png`. |

**Complementos:** “N na sacola” sincronizado entre listas/variantes (`detail-quantity-390.png`); stories com progresso/tap/hold/swipe/CTA, CUA+testes (`candidate-story-paused-320.jpg`). Rodapé do endereço aprovado320/390/487 e desktop, campos/CTA separados, endereço/taxa preservados: `address-footer-final-{320,487}.png` e `address-footer-cua-final.json`.

**Limites:** sem cobrança, Pix, ACS ou salvamento real de cartão. A janela3DS local **foi observada**; não homologa banco real. Carteira **OFF**, dependente de e-mail verificado/PSP; PAN/CVV novos ficam nos iframes e mascarados na ilustração. **Push com navegador fechado não está implementado**; avisos dependem da página aberta. SMS/WhatsApp OFF. Recuperação por e-mail tem testes, sem envio real nesta prova. Catálogo, multiplicadores, horários, QR/mesa e capacidades exigem configuração da filial. Nenhuma nova falha de implementação identificada; não apresentar estes recortes como prova visual25/25.

**Produção, atualização do root:** main `f394` e sete deployments SUCCESS; capacidade pública `customerPasswordLogin=true`, `customerOtpLogin=false`. A cotação para endereço comercial18070-230/nº111 retornou **409 PUBLIC_STORE_UNAVAILABLE por assinatura expirada**. O usuário confirmou Design como teste interno ativo, mas **adiou a reativação**; a cotação/compra permanece sem revalidação bem-sucedida. Cadastro por senha habilitado não comprova autenticação/recuperação em produção.

**Horário, leitura posterior do root:** GET público em02:26:17Z retornou `open:true`; configuração vigente da quarta-feira (`weekday=3`) era11:00–23:58, demais dias11:00–23:00. Assim, “Aberto agora” após navegar correspondia à API atual; a captura fechada anterior não prova defeito de navegação. Horários preservados. Observação UX de menor gravidade: tocar em Entrega já selecionada não reabre o endereço, pois o rádio só chama `onChange` ao mudar; alternar Retirada→Entrega reabre. Nenhuma alteração de fonte foi feita.

