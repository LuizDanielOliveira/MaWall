# Revisão independente dos reparos visuais da loja

Data: 30/09/2026. Leitura de fonte e comparação com `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html`. A revisão inicial era visual; o complemento abaixo inclui a conta em implementação. Nenhum arquivo do menu foi alterado por esta revisão.

## Resultado

Não identifiquei uma regressão de cobrança, tokenização ou cálculo de estoque nos reparos visuais lidos. Isso não certifica um pagamento real nem a geometria no navegador.

- A capa passa a ocupar toda a arte do hero, removendo os limites de altura e proporção que mantinham a foto como faixa.
- O último pedido passa para dentro do conteúdo da home, depois da área de modalidades, removendo a interferência no recuo negativo da retirada/entrega. Repetir pedido continua usando o catálogo atual, os limites e o mesmo reconstrutor da sacola.
- O carrossel usa duas unidades e parte da terceira em largura normal de celular, mantém rolagem e oculta apenas a barra. O texto completo do produto continua na tela de detalhe. A regra global de acessibilidade mantém os alvos mínimos dos botões.
- O cartão confirmado fica compacto no checkout; os iframes do PSP permanecem montados no editor oculto e falhas de validação/tokenização reabrem a tela do cartão. Não foi introduzida coleta de PAN/CVV pela interface decorativa.
- O endereço utiliza a camada existente com diálogo, isolamento do fundo, fechamento e foco. A aceitação de privacidade permanece explícita; o texto longo foi movido para uma camada e não é registrado um aceite falso.

## Pontos enviados ao responsável pelo menu

1. **Retorno da camada de endereço:** o efeito geral de troca de `step` em `App.tsx` ainda chama `window.scrollTo(0, 0)` na abertura e no fechamento. O novo sheet mantém o checkout montado, mas perde o ponto da rolagem. O `onClose` também chama `goTo('checkout')` sem substituir/voltar na entrada do endereço, permitindo que o botão Voltar reabra o sheet que acabou de fechar. Revisar a navegação da camada e validar ida, confirmação, cancelamento e Voltar.
2. **Resumo do cartão no design:** o HTML original contém uma miniatura da bandeira junto de identificação/parcelas e Trocar. O resumo novo ainda usa somente texto. Completar com uma miniatura decorativa da bandeira já retornada pelo PSP; não inventar últimos dígitos nem ler o iframe.

## Prova visual ainda necessária

Validar no CUA o hero com foto real, último pedido e sacola simultâneos; carrossel em 320/390 px e texto ampliado; abertura e retorno de endereço; cartão confirmar/editar/erro de PSP; privacidade por teclado. A leitura de CSS não substitui essas observações.

## Complemento: sessão, conta e pedido

Inspecionados `api-customer.ts`, `customer-session.ts`, `customer-context.ts`, `shop-shell.tsx`, Login/Account/VerifiedAccount/Orders, AddressStep, costuras de cotação/envio/recuperação em App, journal e transportes TABLE. Conferidos contratos do backend em PublicOrderContextService, StoreCustomerSessionResolver, PublicCustomerController e serviços de perfil/endereço/histórico.

Constatações favoráveis por fonte:

- Telefone digitado no perfil local não emite Bearer; a conta privada depende da resposta de verificação OTP. Gate desligado omite restauração privada e mantém visitante.
- Perfil privado é restaurado com GET /me, não confiando em JSON de identidade no storage. O token opaco vive em sessionStorage por tenant; o backend confere tenant, expiração e revogação.
- Histórico privado consulta o vínculo storeCustomerAccountId; não procura pedidos por telefone nem importa pedidos locais por semelhança de número.
- O snapshot congela customerContextRef, e a retomada recusa conta diferente ou ausente. Um comando visitante conserva corpo e credencial de visitante após login.
- Idempotency-Key continua sendo a chave durável original. Cartão/CAPTCHA/QR são provas efêmeras costuradas ao envio; nenhum PAN/CVV ou token PSP foi introduzido no journal.
- A autorização de conta no servidor precede o ticket/recibo; o backend mantém identidade do ticket e não faz fallback silencioso para visitante.

Achados enviados ao agente responsável e correções relidas:

1. Resposta tardia de ações da conta podia restaurar A depois de sair/trocar. Tela agora cerca respostas por token atual e lifetime; hook cerca restore/logout por revisão. O agente reportou teste React de resposta após desmontagem passando.
2. Histórico recusava branchSlug=null, embora backend permita filial sem slug ativo. Parser agora aceita null; UI não monta link inválido.
3. Logout de token já expirado/revogado deixava a identidade local presa. Hook agora limpa em 401, mantendo erro de rede explícito e respeitando revisão para não apagar login novo.
4. Cotação antiga podia sobreviver à restauração/troca de identidade. Contexto de cupom inclui identidade/token; AddressStep invalida quote/asked/attempt na mudança. Novo envio espera restauração e confirma a mesma identidade antes de persistir o snapshot.

Releitura adicional concluída:

- Login SMS usa agora phoneEntryPatch, a política existente de troca de telefone, limpando a agenda local quando B substitui A.
- Logout retorna se a revisão da sessão foi efetivamente encerrada; App limpa o perfil local nesse caso, sem depender da tela de conta continuar montada.
- VerifiedAccountScreen recebeu key de identidade/token, para descartar painel e rascunho local ao trocar de conta.

O último ponto do salvamento de endereço foi corrigido: o comando mantém uma assinatura de token, rótulo e quoteToken, reutilizando sua UUID quando a resposta se perde. O teste independente cobre duas tentativas com a mesma chave.

## Encerramento da revisão de autenticação

- GET /me indisponível mantém a prova e bloqueia um novo pedido até tentar novamente ou escolher visitante explicitamente. Uma sessão expirada marca essa decisão também após F5, usando apenas um marcador sem PII.
- Um 401 no envio encerra somente o token que participou daquela tentativa; uma conta nova não é apagada pela resposta antiga.
- A identidade é conferida novamente depois do CAPTCHA e antes de persistir a tentativa. Trocar de conta enquanto o desafio está aberto não faz POST nem altera o journal da conta anterior.
- Não encontrei P1 restante no recorte de conta, identidade do pedido, retomada e PSP relido. Isso não significa cobertura de todos os estados possíveis do produto.

Execução independente final: 43/43 testes aprovados em checkout-dispatch.behavior.test.mjs, customer-api.test.ts, customer-session.behavior.test.ts e customer-account.behavior.test.ts. Incluem transições assíncronas, restauração 503/401, 401 tardio, mesma UUID de endereço, journal durável, troca durante CAPTCHA, gate desligado e ausência de adoção por telefone. Nenhum baseline ou teto foi alterado.

Limite: nenhum SMS, provedor, cobrança ou login real foi exercitado por esta revisão. SMS permanece desligado por decisão atual do usuário. Testes do agente implementador e a inspeção visual do root são evidências separadas; não contam como validação em produção.
