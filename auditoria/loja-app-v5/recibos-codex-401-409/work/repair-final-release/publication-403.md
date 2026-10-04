# Publicação corretiva da Loja App — PR 403

Atualizado em 30/09/2026, horário de São Paulo. Este recibo registra a publicação e seus limites; não substitui a matriz de prova das 25 telas.

## Código e publicação

- Repositório autoritativo: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`; arquivos versionados limpos.
- PR https://github.com/LuizDanielOliveira/MaWall/pull/403 mesclado em `2026-10-01T01:56:29Z`.
- Commit de merge: `f394796ffe875050ef45f6826f1adc2f8e7083e2`, confirmado em `origin/main`.
- Os sete serviços Railway chegaram a SUCCESS nesse commit. API e quatro workers passaram pela verificação estrita de configuração, schema e disponibilidade; depois foram promovidos loja e painel.
- Os frontends responderam HTTP 200 em `/version.json`, com o commit esperado. O autodeploy original de ambos foi restaurado após a promoção.
- O monitor externo foi marcado com o novo commit às 02:16 UTC. A leitura final às 02:30:29 UTC retornou `PASS_CURRENT_RELEASE_PROBES_OBSERVED`: API, frota, painel e loja saudáveis, com identidade correta e observações posteriores à marcação. Os frontends foram observados às 02:30:00 UTC, no seu intervalo próprio de 15 minutos; API/frota às 02:20. O recibo incompleto anterior foi preservado em `watchdog-before-front-slot.json`; não era prova de indisponibilidade atual.
- Nenhuma execução de GitHub Actions foi disparada manualmente. Validação local e publicação Railway não são prova de CI remoto.

## Correções verificadas

1. Inicialização do CAPTCHA: o leitor aceita timeout numérico produzido pela validação do ambiente. As configurações inválidas continuam recusadas. Testes, compilação e inicialização do código compilado passaram; não houve alteração de migrações ou da rotina de pagamento.
2. Foco dos inputs: um único contorno nos campos simples e no contêiner dos compostos, preservando erros e navegação por teclado. Conferido localmente e no painel publicado.
3. Gaveta de endereço: o formulário rola em uma área própria e a barra de ação ocupa outra linha. A prova local percorreu endereço → sacola → checkout com a mesma taxa; não criou pedido ou pagamento real.
4. Na produção, a gaveta foi conferida em 390 × 844: conteúdo termina em y=775 e barra começa em y=775, terminando em y=844; largura total 390, sem sobreposição ou overflow horizontal. Captura: `../repair-public-proof/production-address-footer-390.png`.

## Conta Design e bloqueio comercial

- A opção de conta do cliente foi ativada na configuração autenticada da Design. A consulta pública declara `customerPasswordLogin=true` e `customerOtpLogin=false`; a tela publicada apresenta telefone, senha, criação de conta e recuperação.
- SMS continua desligado. Não foram criadas credenciais, aceitos termos, concluído CAPTCHA ou enviado e-mail nesta prova de produção.
- A cotação do endereço público da loja (CEP 18070-230, número 111) retornou HTTP 409 `PUBLIC_STORE_UNAVAILABLE`. Logs confirmaram StoreAccountGate na mesma requisição; não se trata da falha 503 de inicialização nem do horário de atendimento.
- O painel mostrou LEGACY_FULL ativo no rótulo, mas com período contratado vencido em 30/09/2026 e acesso fechado. Dados preservados.
- O usuário confirmou que Design é uma conta interna de testes que deve continuar ativa. A sessão atual não possui acesso ao centro de comando: a UI exige super-admin.
- Em seguida, o usuário instruiu explicitamente: **“Deixe a reativação pendente por enquanto.”** Nenhuma assinatura, fatura, permissão, gate global ou dado de cliente foi alterado para contornar esse bloqueio.
- Antes de uma futura reativação, conferir faturamento no painel administrativo: a operação canônica não cobra diretamente, mas pode tornar uma fatura OPEN novamente elegível ao ciclo de cobrança.

## Evidências e limites

Recibos de publicação nesta pasta: `hotfix403-seven-observation-20260930-231434.json`, `hotfix403-final-strict-20260930-231448.json`, `hotfix403-public-versions.json`, `retag-watchdog.json`, `watchdog-readonly.json` e `design-quote-account-gate-readonly.json`.

Provas visuais: `../repair-public-proof/production-address-footer-390.png`, `production-phone-password-login-390.png`, `production-password-account-enabled.png` e `production-design-subscription-expired.png`.

Consultar `design-final-proof-boundary.md` para separar teste local com API/PSP simulados de produção. Não há homologação real de Pix, cartão/ACS, entrega de e-mail, CAPTCHA completo ou carteira salva. Carteira, SMS, mesa piloto e Clube comercial da Design permanecem desligados. Push com navegador fechado não está implementado. A reativação adiada impede a nova prova de cotação/pedido da Design.
