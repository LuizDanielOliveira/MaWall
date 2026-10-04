Rascunho de fechamento — ainda depende da prova publicada e das configurações finais da filial.

O PR #405 foi integrado no commit `faa96e7b`. A loja agora usa conta por telefone e senha, com sessão persistente e revogável. O cadastro não exige e-mail; SMS continua desligado. O checkout retoma a compra após entrar, usa o telefone correto da conta e vincula endereço e histórico à identidade autenticada.

Nesta rodada também entraram:

- Endereço preparado antes do login preservado durante a compra e salvo na conta; entrega recalculada ao retomar o pagamento.
- Aviso de privacidade compacto, com apresentação separada do consentimento; cadastro e ofertas opcionais sem aceite fabricado.
- Carteira com controles por filial, comerciante e ambiente, remoção de cartões existentes e recuperação de criação incerta no PSP. O e-mail só é solicitado se o cliente optar por essa carteira.
- Aviso de loja fechada mais legível, controles da capa sem fundo amarelo, arte 3D original no Clube, bandeiras e apresentação do cartão melhoradas, frente/verso e cartões de pedidos consistentes.

A validação local inclui builds da API, painel e loja; 282 testes unitários de backend, 63 em PostgreSQL descartável e contratos de isolamento, retenção, revogação e continuidade. No navegador local foram conferidos cadastro, restauração e saída da sessão, endereço → login → pagamento, telefone canônico, pedidos, Clube e carteira simulada. Semgrep e TruffleHog passaram com controles positivos e negativos; os 106 arquivos auditados são idênticos ao candidato e ao merge. Os 349 caminhos não relacionados foram preservados no recibo Git anterior; a conferência deste rascunho apenas releu os 106 hashes, sem comandos Git.

O recibo de produção já confirma API e quatro processos de background no mesmo SHA, com verificação estrita de schema aprovada. Ainda faltam, para encerrar: confirmar painel e loja publicados no SHA final; conferir as configurações autenticadas da filial; executar a prova de sessão/endereço/checkout no link publicado; e concluir a observação operacional. Essas etapas pertencem ao root e não foram executadas neste rascunho.

Os testes locais de carteira, SDK e CAPTCHA foram simulados. Cartão/3DS reais e teclado em aparelho físico não estão certificados por esses recibos; também não houve trace de desempenho do navegador. A publicação não deve ser chamada de concluída antes das verificações pendentes.

Fontes locais: `pr-body.md`, `browser-local-final.json`, `customer-api-final-receipt.json`, `menu-build-final4.log`, `web-build.log`, `round3-schema-PASS-2026-10-01T07-03-32-245Z.json`, `security-final4/candidate-merge-final-proof.json`, `security-final4/freshness-and-coverage.json` e `release-final-draft-source-check.json`.
