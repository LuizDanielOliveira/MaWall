# Ambiente local — 7 de outubro de 2026

Base analisada: checkout `C:\Users\Luiz\Documents\GitHub\MaWall`, branch original
`codex/otimizacao-20261004`, HEAD `fb55ec1e53c5f8185394831306c1b6b1287972b7`.
Depois de atualizar `origin/main` para `57b63db2df8ed485451d69935dada2f7e9ca248b`,
o código de produto dos dois commits era idêntico. A diferença estava em 28
arquivos de comprovantes/documentação de auditoria. As alterações locais do
Login V5 foram preservadas durante a preparação. A publicação dos commits no
Git e a implantação em produção são verificações separadas da instalação local.

## Instalação

- fnm 1.39.0, Node 22.23.3 e pnpm 11.26.0, conforme as versões do repositório.
- Perfis do PowerShell e Windows PowerShell configurados para encontrar o
  Node instalado pelo fnm. Abra um novo terminal para carregar esse ajuste.
- Dependências dos 11 projetos instaladas com `pnpm install --frozen-lockfile`.
- Docker Desktop iniciado; PostgreSQL 16 e Redis 7 usam os volumes existentes.
- Prisma Client gerado e `prisma migrate deploy` executado, sem migrations
  pendentes. O banco existente tinha dez restaurantes; nenhum seed/reset foi
  executado.
- Runtime Electron instalado pelo comando `setup:runtime` do aplicativo desktop.
- Pacotes compartilhados, API, painel e cardápio compilados localmente.

## Uso

Abra o atalho **MaWall Local** na área de trabalho ou execute
`Iniciar MaWall Local.cmd`, na raiz do checkout. Também é possível usar, a partir
de `restaurant-os`:

```powershell
pnpm local:open
pnpm local:up
pnpm local:status
pnpm local:stop
```

| Serviço                         | Endereço                               |
| ------------------------------- | -------------------------------------- |
| Painel e Login V5               | http://localhost:5173                  |
| Cardápio e portal de entregador | http://localhost:5176                  |
| Prontidão da API                | http://localhost:3333/api/health/ready |

O iniciador prepara Docker, Prisma, migrations e o build antes de iniciar API,
worker, painel e cardápio. O backend usa o build Nest, que preserva os metadados
de injeção de dependência; o modo `tsx watch` do worker falhou na inicialização
neste checkout. Para aplicar uma alteração no backend, pare e inicie novamente.
Painel e cardápio usam Vite com atualização automática. Os logs e o registro
dos processos ficam em `.local/dev`, ignorados pelo Git.

O atalho usa `local:open`: inicia os serviços em segundo plano, aguarda a API,
o painel e o cardápio responderem e verifica os quatro processos antes de abrir
o painel no navegador padrão e o checkout no Visual Studio Code. O editor abre
depois do build, reduzindo o pico de memória durante a preparação. Se os
serviços já estiverem ligados, a sessão existente é reutilizada. Cliques
repetidos durante a preparação compartilham uma abertura. O build inicial pode
levar alguns minutos; o iniciador informa o progresso e mantém o diagnóstico
em `.local/dev/launcher.log`. Em caso de falha, a janela mostra o erro.

O comando de parada identifica o supervisor deste checkout antes de encerrar
sua árvore de processos. Uma porta ocupada por outro processo causa uma mensagem
de erro; o iniciador não encerra esse processo. Parar os aplicativos mantém
PostgreSQL, Redis e os dados disponíveis.

## Configuração e dados

`services/api/.env`, `apps/web/.env.local` e `apps/menu/.env.local` são locais e
ignorados pelo Git. Foram criadas chaves aleatórias exclusivas deste ambiente,
sem copiar segredos ou banco de produção. A API escuta apenas em loopback;
`TRUST_PROXY=false` é adequado para o acesso direto local.

API e worker usam o mesmo prefixo de fila `mawall-local-luiz`. Isso separa esta
instalação das filas antigas de desenvolvimento, que continham mais de 43 mil
dead letters e jobs de nomes incompatíveis. Os registros antigos do Redis
foram preservados. Os limites de heap se aplicam somente ao compilador Nest;
Prisma e os aplicativos usam processos independentes.

O backup anterior aos ajustes está em
`.local/environment-update-20261007/database-before-update.dump`, no formato
custom do PostgreSQL. Preserve esse arquivo para recuperação. Não restaure
sobre o banco existente sem decidir explicitamente qual estado recuperar.

E-mail, pagamentos online, IA externa e escritas em integrações ficam desligados
na configuração local sem credenciais. A recuperação de senha informa a
indisponibilidade de envio. Esses provedores precisam de configuração própria
para testes reais; instalar dependências não reproduz a infraestrutura externa
de produção.

## Evidência

Builds e instalação foram verificados localmente. API, painel e cardápio
responderam com sucesso; a fila informou um worker ativo, nenhum dead letter e
atraso zero nos oito agendadores. Os comandos de parada e nova subida foram
executados preservando os volumes e os dez restaurantes existentes.

O atalho da área de trabalho foi executado após a parada dos aplicativos.
Uma nova sessão iniciou API, worker, painel e cardápio; os três endereços HTTP
ficaram prontos, o navegador e o VS Code abriram e a janela do iniciador encerrou
normalmente. A abertura seguinte manteve o mesmo supervisor. O controller usa
um caminho absoluto para identificar também a abertura em andamento. O registro
da prova fica em `.local/environment-update-20261007/shortcut-ready-proof.json`.

Cinco verificações no Chromium com API e PostgreSQL reais passaram e foram
repetidas após essa partida pelo atalho: renderização
V5, desafio MFA da conta administrativa existente, login e `/auth/me` da conta
gerente demo, cookie de acesso HTTP-only e logout com CSRF seguido de sessão
revogada. O segundo fator administrativo foi preservado; a prova não consumiu
seu código TOTP. O relatório fica em
`.local/environment-update-20261007/browser/report.json` e não contém tokens,
senhas ou códigos MFA. Os vinte cenários de design com respostas HTTP sintéticas
são uma verificação separada. Essas provas são locais; implantação e homologação
em produção precisam ser verificadas no respectivo ambiente.
