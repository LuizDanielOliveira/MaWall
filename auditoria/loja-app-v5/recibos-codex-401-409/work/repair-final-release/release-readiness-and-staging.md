# Revisão independente — reparo Loja App v5

Registro em 01/10/2026 UTC, no checkout compartilhado `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, HEAD `736d2c870a086d73a0084616b53172025450fdf2`. A referência local `origin/main` observada era `0afce5fb0b301ddf0a731dc534109e071f308241`; esta revisão não fez fetch, commit, merge, deploy, stage ou mutação de variáveis. O coordenador realizou o stage separadamente.

## Manifesto proposto e index observado

`prepare-staging-manifest.cjs` produz a lista explícita em `staging-proposal.paths.nul`/`.txt`, classificação e SHA-256 LF em `staging-proposal.json`. A lista deve ser regenerada e revista se os agentes alterarem o candidato. Não usar `git add .`.

A versão regenerada pelo coordenador contém **202 arquivos: 150 modificados e 52 novos**. Distribuição: 89 de menu, 16 de web, 85 da API, dois de money-core e dez de documentação/contratos/scripts/deploy. Os novos incluem telas e transportes privados de conta, carteira/Clube, histórias, preferências, testes e quatro migrações novas. Entram também as atualizações revisadas dos hashes do trilho de pagamento e da capacidade de senha. O SQL Verify já havia sido versionado antes deste lote.

Ficam fora **348 artefatos históricos não rastreados** de ondas anteriores e o `pnpm-lock.yaml` da raiz do repositório. O lockfile real do workspace fica em `restaurant-os` e não mudou. Os helpers e recibos desta sessão ficam no workspace de trabalho, fora do repositório.

As quatro migrações novas deste lote são:

- `20261001000500_customer_password_auth`
- `20261001002000_builder_size_pricing`
- `20261001003000_loyalty_reward_product`
- `20261001004000_customer_payment_profile`

Há **291 diretórios de migração** na fonte; isto não é uma consulta `COUNT(*)` ao banco. O manifesto de rollout inclui também Verify, totalizando cinco migrações exigidas por nome/checksum e pelo strict. `README.md`, `wave5-schema-contract.json` e os helpers descrevem a exigência da prova no deployment novo; 53 testes offline dos helpers passaram.

`scan-staged-local.cjs snapshot` leu os blobs do index com `git cat-file`, sem alterar o index. A prova inicial foi preservada em `security-staged` (hash `7d7747bcc625b434887fe2023d866f7cae534eef85b9a11f10bb4c19e3f80719`). Depois que o coordenador re-adicionou o orçamento e sua documentação, foi criado **`security-staged-final`**, também com 202 arquivos, hash do conjunto **`70043ad39a50faf9933d64e4d5c47c8f1872ef96070e1dfdeadca64077a1332a`**. A conferência às 00:27:24Z confirmou index, working tree e cópia iguais. Alterações posteriores exigem nova conferência; não atribuir a varredura antiga a conteúdo novo.

## Ativação: configuração preparada, ainda sem prova de processo

`activation-config-readonly.json` foi obtido em 01/10 às 00:15:05Z por leitura limitada do control-plane Railway de produção. Segredos ficaram somente na RAM; o recibo contém presença/formato/igualdade, nunca valores.

| Item | Estado observado | Consequência |
|---|---|---|
| `PUBLIC_STOREFRONT` | `true` nos cinco processos | Loja pública já permitida; não prova compra real |
| `PUBLIC_CUSTOMER_PASSWORD_LOGIN` | `false` nos cinco | Conta por telefone + senha preparada, ainda não liberada |
| `PUBLIC_CUSTOMER_LOGIN` | `false` nos cinco | OTP/SMS permanece desligado |
| `CUSTOMER_SAVED_CARDS_ENABLED` | Ausente nos cinco | Código exige `true`; carteira fica desligada por padrão |
| `PUBLIC_TABLE` | `false` nos cinco | Mesa/QR permanece desligado |
| Turnstile | Provider, secret, sitekey e hostnames preparados e consistentes | Exige recarga no deployment novo e prova real de siteverify |
| `PUBLIC_CHECKOUT_CAPTCHA_SEND_IP` | `false` nos cinco | Sem envio adicional de IP por essa opção |
| E-mail API | `MAIL_ENABLED=true`, provider Resend, referência sealed/scoped e remetente presentes | Configuração real preparada; entrega/recuperação ainda precisam prova |
| `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN` | Origem HTTPS válida na API | Conferir link recebido, consumo e volta à loja publicada |

As variáveis de mail não estão nos workers. O caminho de conta usa `MailService.send` diretamente na API; isto não depende do worker para emitir o e-mail. A origem/secret presentes não provam domínio do remetente, chave válida, entrega na caixa nem recuperação fim a fim. Nenhum SMS ou e-mail foi enviado por esta revisão.

A conta não pode ser autenticada só pelo número digitado. O identificador telefone é normalizado e único no tenant, mas a autorização vem da senha/sessão privada. Pedidos anteriores de visitante, CRM ou outra conta não são adotados por coincidência do telefone. A verificação de e-mail, reset de senha, expiração/revogação, falhas de restauração e troca de conta têm caminhos explícitos; os fluxos visitantes continuam disponíveis quando os gates estiverem desligados.

## Gates adicionais executados nesta revisão

| Gate | Resultado local |
|---|---|
| Deploy contract | PASS; roster/triggers/readiness e migrações |
| Release capability inventory | PASS; 20 capacidades em cinco processos |
| Registro de integration specs | PASS; 867 specs em sete suites |
| Emissão/compilação de specs | PASS; 876 specs compilam |
| Web security baseline | PASS; CSP declarada sem inline/sourcemaps |
| Tenant isolation | PASS; 190 modelos, 90 relações compostas, 177 constraints |
| Public-store isolation | PASS; 85 arquivos, 335 queries, zero violações, 32 autotestes |
| Catálogo da flag senha | PASS; dois testes da API e 22 da normalização web |

Logs `readiness-*.log` e `password-capability-catalog-rerun.log`. Estes checks não foram reruns da suíte completa da API. A suíte web ampla já passou em 3.838 de 3.839 inicialmente; o único teste antigo de seletor foi corrigido e a suíte afetada passou 21/21, depois 22/22 com a flag. Typecheck/build e gates web de i18n/tokens/design/acessibilidade/segredos/bundle foram concluídos nos recibos anteriores da mesma fonte.

O orçamento total do menu teve revisão **explicitamente aprovada pelo coordenador** pela extensão de escopo conta/senha/carteira/Clube: medição 238.333 B + margem 8.192 B = teto 246.525 B. O teto da entrada Home segue 93.715 B e as telas continuam lazy. A justificativa, mapa de chunks e economia de 262 B precisam constar do documento final. O teto anterior não é tratado aqui como bloqueio remanescente depois dessa decisão.

## Bloqueios de merge e de ativação

**Merge ainda depende de fechar as provas em andamento**, sem afirmar verde a partir do resultado inicial vermelho: o PostgreSQL integral encerrou com 142/144 suítes e 1.141/1.144 testes, restando os reruns dos casos de timeout/409 sob máquina quieta; lint amplo final; SAST e varredura local de segredos sobre o index final; frescor dos blobs após re-stage. Os nove arquivos de suítes unitárias inicialmente vermelhas já foram comparados aos caminhos dos reruns: quatro estão nos 151 testes verdes do backend, três nos 124 de config, freeze em 23 e catálogo em dois. O coordenador controla os recibos e a validação CUA final. Nenhum novo defeito funcional P0/P1 foi identificado nesta rodada de manifesto/configuração.

**Ativação/deploy são outra etapa:** sete serviços no SHA correto, strict dos cinco processos com as cinco migrações obrigatórias e readiness/fleet; Turnstile real, criação/login/restauração de conta, e-mail recebido/verificação/reset, pedido visitante e autenticado e Pix/cartão precisam prova no ambiente publicado. Manter SMS, mesa e carteira OFF conforme combinado até seus critérios próprios. A ativação de senha exige flag consistente e nenhuma liberação de acesso por telefone apenas.

**Carteira OFF é uma fronteira deliberada:** a revisão fechou autorização v5/contexto do cliente, merchant, replay sem PSP, issuer sem fallback e rotação dos perfis pendentes. Resta dependência operacional do PSP se criar/buscar customer falhar de modo incerto antes de persistir o ID e houver anonimização posterior; o marcador fica pendente e exige reconciliação. Não ativar carteira com essa janela sem prova/rotina de recuperação. A fixture da prova de 101 perfis foi corrigida pelo backend e precisa do recibo PG final para ser marcada aprovada.

## SAST e segredos: preparo, sem resultado presumido

Docker.exe está presente, mas o daemon Linux está parado. O runtime Semgrep **1.162.0** existente no WSL foi confirmado; serão usadas as seis regras locais sem alterações e os fixtures positivo/negativo extraídos do workflow. TruffleHog **3.95.2** veio da release oficial GitHub, com SHA-256 do arquivo conferido contra o checksum publicado (`fded1c139fe4d3872d9fde65e1428d82d5556d655439e82f492d87ae8d846779`).

As duas análises usam `unshare --user --map-root-user --net`, telemetria/version-check desligados e concorrência um; TruffleHog usa `--no-verification`. Não haverá consulta a provedores ou envio de fonte para terceiros. O relatório guarda só detector/regra, arquivo, linha e fingerprint, sem segredos ou trechos encontrados. O snapshot é restrito aos blobs autorizados do index, sem evidências históricas ou root lockfile. O runtime do scan aguarda o encerramento do PG para não perturbar os ensaios de timeout.

## Fechamento dos gates deste snapshot

O rerun PostgreSQL quieto fechou as duas suítes concorrentes inteiras: **17/17 testes**, 26,48 s, sem alterar a rajada de 50, timeout de 5.000 ms ou asserções; cluster encerrado com exit 0. O lint canônico terminou com exit 0 e dívida 880, sem elevar teto (`password-wallet-api-lint-rerun.log`).

Após a última seção documental do coordenador, `security-staged-final2/snapshot.json` fixou os mesmos 202 blobs com SHA-256 de conjunto **`1045692ea323e51d2d93a48f64794a241a7be7a6f17b963b6e4921f95af41e7e`**. A conferência de 00:33:51Z confirmou index e working tree idênticos.

- `security-staged-final2/semgrep-sanitized.json`: fixtures positivo/negativo PASS; positivo atinge as seis regras, negativo zero. Código: 173 arquivos, zero achados e erros.
- `security-staged-final2/semgrep-supplemental.json`: um teste `.mjs` em `scripts/tests`, ignorado pelo padrão da ferramenta na varredura do diretório, foi explicitamente analisado com as mesmas regras e passou. **Todos os 174 arquivos JS/TS do snapshot cobertos**, sem enfraquecer regras/exclusões.
- `security-staged-final2/secrets-sanitized.json`: TruffleHog exit 183, seis ocorrências não verificadas na mesma linha de documentação. `secrets-triage.json` prova por fingerprint que todas são o ID público do projeto Railway usado em `deployment list -p`, confundido com credencial pelos detectores Railway/npm. **Zero credenciais e zero achados sem triagem**; preservado o resultado original, sem mascarar exit 183 ou contactar provedores.

O coordenador reabriu o escopo funcional após este fechamento. Estes recibos valem exclusivamente para o snapshot acima e devem ser preservados; mudanças novas no produto precisam de gates proporcionais e nova prova de segurança antes do merge.

## Revisão final dos helpers de rollout

Não existe `wave5-frontend-autodeploy-baseline.json` nesta pasta nova. A pausa cria o baseline de modo exclusivo (`wx`), captura identidade/trigger e confirma os dois frontends desativados. Recusa baseline antigo ou estado com trigger desaparecido sem uma prova original. Não copiar o baseline anterior nem repetir escrita de resultado desconhecido; consultar o estado primeiro.

A ordem operacional obrigatória é: pausar os dois frontends **antes** do merge/push; observar API e quatro workers no SHA novo; executar `wave5-schema-postdeploy-readonly.cjs read-status <SHA40>` até **PASS**, com fonte `origin/main` correta, cinco migrations/checksums exigidos, strict dos cinco processos e fleet fresco; só depois pedir deploy dos frontends; confirmar os sete deployments/sondas e restaurar exatamente o baseline original. O helper de schema não afirma COUNT SQL.

**Limitação concreta:** o wrapper `wave5-frontend-deploy-with-metrics.cjs` valida o deployment/ready/version da API, mas não chama o helper de strict/fleet nem exige o recibo dele. Portanto o PASS do schema/fleet é uma barreira do procedimento do coordenador e deve ocorrer antes de invocar `deploy-frontends`. Também a restauração do autodeploy não prova frontend SUCCESS; o coordenador deve confirmar esse estado antes da restauração. Os helpers preservam resultados desconhecidos e não repetem mutações automaticamente.
