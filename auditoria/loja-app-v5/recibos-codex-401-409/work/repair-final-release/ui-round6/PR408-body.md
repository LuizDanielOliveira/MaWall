Quando uma sessão administrativa era recuperada ao abrir o painel, a identidade da conta podia ficar sem confirmação até a releitura periódica. O restore agora confirma somente a resposta atual de `/me` e descarta respostas anteriores a logout, login, MFA ou mudança de contexto.

A loja pública também remove o aviso temporário e o botão Desfazer. A exclusão atualiza e persiste a sacola imediatamente; o anúncio discreto para leitores de tela funciona inclusive em duas configurações com o mesmo nome.

Validação local: 45 testes de sacola/produtos/navegação, 19 de restore, 32 de compatibilidade e revisão independente passaram. Typecheck/build do menu e build/ESLint do painel passaram com Node 22.23.3. Segurança dos oito arquivos congelados: zero findings de SAST e segredos, com cobertura e canários verificados.

O contrato de schema293 e as flags de TABLE, senha e carteira ficam preservados. O marcador aciona as sete aplicações; a promoção dos frontends exige prova estrita do schema e identidade comum da release. Deploy e monitoramento ainda aguardam o SHA de merge. Nenhum workflow do GitHub Actions foi acionado manualmente; eventos automáticos de deployment_status, se presentes, são evidência separada.
