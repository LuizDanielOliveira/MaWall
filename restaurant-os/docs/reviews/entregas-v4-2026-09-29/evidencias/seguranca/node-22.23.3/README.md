# Correção do runtime Node — 29/09/2026

Os pins ativos foram atualizados de Node 22.23.2 para **22.23.3**. A release
oficial inclui Undici **6.28.1**, corrigindo a versão embarcada 6.28.0 do runtime
anterior. A atualização das dependências Undici/Multer do lockfile tem evidência
separada; mudar apenas o lockfile não corrigiria o `fetch` nativo do Node.

Fontes: [release oficial do Node](https://nodejs.org/en/blog/release/v22.23.3)
e [checksums oficiais](https://nodejs.org/dist/v22.23.3/SHASUMS256.txt).

## Escopo e identidade

- Dois `engines.node`, treze pins em quatro workflows e quatro imagens Docker.
- Gates, contratos e fixtures que exigem versão exata; a versão anterior
  22.23.2 passa a ser o controle negativo dos testes de preflight.
- Instruções operacionais atuais de deploy, backup e release; documentos
  históricos, ferramentas congeladas e resultados de desempenho preservados.
- Os hashes de confiança de CI/security acompanham somente os pins de Node.
  `runtime-proof.json` confirma que todos os demais bytes LF dos quatro
  workflows são idênticos ao HEAD usado na comparação.

A imagem é presa ao índice OCI oficial multiarch:
`node:22.23.3-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c`.
O ZIP Windows foi comparado com o SHA-256 oficial antes da extração. A instalação
fica ao lado da antiga em `C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64`;
não houve substituição da pasta antiga nem mudança do PATH global.

## Validação local

- `runtime-contracts.tap`: **129 testes aprovados**, zero falhas/skips, incluindo
  toolchain exata, preflight/rehearsal, GO, workflow de watchdog e imagem backup.
- `deploy-contract.log`: contrato de deploy aprovado.
- `docker-runtime.log`: execução da imagem oficial com `--rm --network=none`
  confirma Node 22.23.3, Undici 6.28.1 e OpenSSL 3.5.8.
- `runtime-proof.json`: checksum do ZIP/executável, versões executadas,
  equivalência dos workflows e hashes LF. `official-SHASUMS256.txt` e
  `docker-official-manifest.txt` preservam as fontes usadas na verificação.
- `workflow-lint-docker.log`: **quatro workflows aprovados**, actionlint 1.7.12
  e ShellCheck 0.11.0, pelo fallback explícito já existente no repositório,
  com checkout somente leitura e sem rede no container. A tentativa nativa
  não terminou e foi encerrada pelo PID próprio verificado; permanece
  **inconclusiva** em `workflow-lint-native-attempt.json` e `workflow-lint.log`.

Os testes de API e watchdog sob o novo Node e a auditoria do lockfile são
registrados pela frente de dependências. Esta prova local não afirma que os
serviços remotos já executem o novo runtime: **não houve deploy nem alteração de
variáveis de ambiente remotas**. Os benchmarks preservados continuam atribuídos
ao Node 22.23.2 que os executou; desempenho permanece adiado pelo usuário.
