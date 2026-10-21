# Monitor sintético do pedido público

O serviço `synthetic-monitor` executa, a cada 15 minutos, a menor jornada que
prova o caminho público de ponta a ponta: status autoritativo, catálogo, envio
idempotente, tracking, cancelamento idempotente e confirmação pelo tracking.
Ele nunca usa Pix, entrega, provedor externo ou uma filial comercial.

| Campo do painel     | Valor obrigatório                                              |
| ------------------- | -------------------------------------------------------------- |
| Custom Config File  | `/restaurant-os/deploy/railway/synthetic-monitor/railway.json` |
| Cron                | `*/15 * * * *` (UTC)                                           |
| Restart policy      | `NEVER`, zero retries                                          |
| Réplicas            | `1`                                                            |
| Domínio/healthcheck | nenhum                                                         |
| Volume              | montar em `/var/lib/mawall-synthetic`                          |

Railway monta o volume como `root`. O entrypoint versionado confirma
`RAILWAY_VOLUME_MOUNT_PATH`, entrega somente esse diretÃ³rio ao UID/GID 10003
com modo `0700` e derruba privilÃ©gios antes de iniciar o Node. NÃ£o configure
`RAILWAY_RUN_UID`: remover esse bootstrap faz a imagem perder a capacidade de
preparar o mount, e executar o monitor inteiro como root amplia o impacto de
qualquer falha. Mount ausente ou divergente termina com
`SYNTHETIC_REQUIRED_VOLUME_MISSING` antes de criar pedido.

## Travas antes de ativar

Crie uma filial exclusiva cujo nome público contenha claramente “Synthetic
Sandbox”. Publique nela um único produto barato, simples e sem modificadores
obrigatórios. Mantenha retirada ligada, Pix online desligado, aceite automático
desligado e horário aberto para a janela do monitor. Nenhum pedido de pessoa
real entra nessa filial.

O tenant dessa filial também precisa de uma assinatura interna com período
vigente. Um trial temporário pode expirar enquanto catálogo, status de horário,
healthcheck e deploy continuam respondendo normalmente. Registre responsável e
data de revisão do período; o monitor não renova assinatura nem contorna o
controle comercial por conta própria.

O processo fica inerte enquanto `SYNTHETIC_MONITOR_ENABLED` não for exatamente
`true`. Mesmo ligado, ele recusa criar qualquer pedido sem as duas confirmações
independentes:

- `SYNTHETIC_EFFECTS_ACK=CREATE_AND_CANCEL_SANDBOX_ORDER`;
- `SYNTHETIC_SANDBOX_PROOF`, SHA-256 v3 calculado sobre origem da API, origem
  pública reivindicada, slug, produto, nome esperado e a URL canonica do
  watchdog. Qualquer troca de alvo, identidade ou destino do bearer invalida a
  prova; provas v2 antigas (sem a origem pública) deixam de validar de
  propósito.

O journal é escrito com modo `0600` antes do primeiro POST. Ele contém somente
a identidade fixa do robô e o snapshot do comando; nunca é impresso. Se a
resposta se perder ou o processo cair, a próxima execução repete os mesmos bytes
e a mesma chave antes de criar algo novo. O arquivo só é removido depois que o
GET de tracking confirma `CANCELADO`.

## Variáveis

| Variável                        | Origem                                                                                       | Segredo                           |
| ------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------- |
| `SYNTHETIC_MONITOR_ENABLED`     | Railway; começar `false`                                                                     | não                               |
| `SYNTHETIC_API_ORIGIN`          | origem HTTPS da API                                                                          | não                               |
| `SYNTHETIC_PUBLIC_ORIGIN`       | origem HTTPS da vitrine pública; enviada como `Origin` (guarda CSRF da API) e parte da prova | não                               |
| `SYNTHETIC_STORE_SLUG`          | filial sandbox                                                                               | não, mas não registrar em alertas |
| `SYNTHETIC_EXPECTED_STORE_NAME` | nome público exato                                                                           | não                               |
| `SYNTHETIC_PRODUCT_ID`          | produto simples da sandbox                                                                   | não                               |
| `SYNTHETIC_PRODUCT_QUANTITY`    | padrão `1`                                                                                   | não                               |
| `SYNTHETIC_MAX_TOTAL_CENTS`     | teto de dano; padrão `5000`                                                                  | não                               |
| `SYNTHETIC_SANDBOX_PROOF`       | prova SHA-256 do alvo                                                                        | não                               |
| `SYNTHETIC_EFFECTS_ACK`         | literal de confirmação                                                                       | não                               |
| `SYNTHETIC_ENVIRONMENT`         | `staging`/`production`                                                                       | não                               |
| `SYNTHETIC_WATCHDOG_URL`        | HTTPS canônico, path exato `/heartbeat`                                                      | não                               |
| `SYNTHETIC_WATCHDOG_TOKEN`      | secret compartilhado com o Worker                                                            | sim                               |
| `APP_GIT_SHA`                   | SHA explícito para build fora da Railway                                                     | não                               |
| `RAILWAY_GIT_COMMIT_SHA`        | SHA injetado pela Railway; autoridade                                                        | não                               |
| `SYNTHETIC_STATE_FILE`          | `/var/lib/mawall-synthetic/pending.json`                                                     | não                               |
| `RAILWAY_VOLUME_MOUNT_PATH`     | injetada pelo volume; deve ser o mount                                                       | não                               |

Não configurar telefone, nome ou observação por variável: o código usa uma
identidade fixa que não pertence a uma pessoa. O serviço não recebe token de
operador, credencial de banco, segredo Pix ou token de tracking pré-existente.
Quando os dois SHAs existem, precisam ser idênticos; divergência falha fechada.
Na Railway, `RAILWAY_GIT_COMMIT_SHA` é a fonte registrada no heartbeat.

### Admissão própria no lugar do captcha (D6, 02/10/2026)

Desde 01/10/2026 o Turnstile guarda o `POST /public/v1/s/:slug/orders`, e o
robô não resolve desafio: sem admissão, todo ciclo morre em
`SYNTHETIC_HTTP_400` com `businessCode=PUBLIC_CHECKOUT_CAPTCHA_REQUIRED`. A
admissão é um segredo próprio, auditável, em três variáveis:

- `SYNTHETIC_MONITOR_ADMISSION_SECRET` no serviço `synthetic-monitor` (segredo,
  32+ caracteres, recomendado 64 hex; opcional, mas curto ou malformado
  derruba o boot com `SYNTHETIC_ADMISSION_SECRET_INVALID`);
- o MESMO valor em `SYNTHETIC_MONITOR_ADMISSION_SECRET` no serviço `api`;
- `SYNTHETIC_MONITOR_STORE_SLUG` no serviço `api`, igual ao
  `SYNTHETIC_STORE_SLUG` do monitor. As duas da API andam juntas: uma sem a
  outra reprova o boot e o preflight (`SYNTHETIC_MONITOR_ADMISSION_INVALID`).

O robô manda o segredo no cabeçalho `x-synthetic-monitor-admission` só no
`POST` do pedido (status, cardápio, tracking e cancelamento não têm captcha).
A API compara em tempo constante e admite SOMENTE: segredo certo, slug igual ao
configurado e o FORMATO EXATO do pedido do robô — retirada, dinheiro na
entrega, para agora, sem cartão e sem mesa (lista positiva,
`isSyntheticCanaryShape`; cartão/Pix/vale na entrega, entrega, mesa, Pix/cartão
online e agendado ficam no captcha). A admissão troca só o veredito do captcha;
tetos por IP/filial, isca, `looksAutomated`, exigência de conta e idempotência
continuam valendo. Segredo errado ou outra loja recebem exatamente a recusa de
captcha de sempre. Cada admissão grava `synthetic_monitor.admitted` no log da
API, sem segredo, slug ou IP, com `sourceRef` (HMAC do IP com
`LOG_PSEUDONYM_KEY`) para auditoria. Um cabeçalho que chegou e foi recusado grava
`synthetic_monitor.admission_refused` com o motivo fechado (`disabled`,
`secret`, `slug` ou `shape`; no máximo 10 por minuto por processo) — é por ele
que se vê uma rotação de segredo dessincronizada sem esperar o alerta do monitor.
Sem o cabeçalho (todo cliente real), nada é logado. A sentinela NÃO pode exigir conta antes do pagamento: o
robô não tem sessão e o alerta passa a dizer `CUSTOMER_SESSION_REQUIRED`.

Girar o segredo: gravar o novo valor nos dois serviços e reimplantar os dois; o
segredo fica fora da prova `SYNTHETIC_SANDBOX_PROOF` de propósito.

## Falha e recuperação

O processo sai diferente de zero e envia ao watchdog somente
`environment`, `observedAt`, `releaseSha`, `status`, `stage` e um código
sanitizado. Nunca envia corpo HTTP, URL completa, slug, produto, pedido, bearer,
telefone ou nome.

O journal é mantido até o cancelamento ser confirmado. Depois dessa confirmação,
`stage=state-clear` identifica falha ao remover o journal
(`SYNTHETIC_STATE_CLEAR_FAILED`); `stage=heartbeat` identifica falha ao comunicar
o sucesso ao vigia, quando o journal já foi removido. Essas etapas não significam
falha na criação ou no cancelamento do pedido.

O heartbeat tem no máximo duas tentativas, separadas por 250 ms, cada uma com o
timeout HTTP configurado. Só timeout, falha de transporte e HTTP 5xx permitem a
segunda tentativa. Ela preserva exatamente o corpo e `observedAt`; não repete
criação nem cancelamento. HTTP 4xx não é repetido. Esgotadas as tentativas, o
processo continua falhando e tenta comunicar o código específico
`SYNTHETIC_HEARTBEAT_TIMEOUT`, `SYNTHETIC_HEARTBEAT_UNAVAILABLE` ou
`SYNTHETIC_HEARTBEAT_REJECTED`, sem reduzir a gravidade do alerta.

Publique primeiro o watchdog com as etapas `state-clear` e `heartbeat` na lista
permitida e depois o synthetic-monitor: o receptor antigo recusaria as novas
etapas. Confirme o código do processo e o estado aceito pelo Durable Object.
Um timeout não comprova indisponibilidade da loja; confirme a etapa e os
resultados HTTP do percurso, sem expor o token de tracking.

O destino do heartbeat recusa porta, query, fragmento, credencial na URL,
trailing slash e qualquer path diferente de `/heartbeat`; host e path entram na
prova v3. O Worker responde
`orderingStatus=SERIALIZED_DURABLE_OBJECT_SQLITE_V1`: um Durable Object SQLite
nomeado `<environment>:synthetic-monitor` serializa a aceitação do fluxo e grava
o estado canônico antes da resposta. Retry idêntico é idempotente; regressão ou
conflito não avançam a sequência. A suite Workers runtime prova concorrência e
persistência após eviction; staging e production usam objetos distintos.

1. Confirme o código e a etapa no alerta.
2. Não apague o journal para “destravar”: isso pode abandonar um pedido.
3. Corrija disponibilidade/configuração e execute novamente o mesmo serviço.
4. Confirme que o tracking chegou a `CANCELADO` e que o journal desapareceu.
5. Se o ticket ainda estiver na caixa da sandbox, recuse/cancele pela operação
   auditada e registre o incidente; nunca ajuste o banco manualmente.
6. Só então reconheça o alerta no receiver externo.

### HTTP 409 na criação ou no replay

O log do processo inclui `stage` e, quando recebido como JSON válido de até
4 KiB, um `businessCode` de uma lista fechada. O heartbeat mantém seu contrato
anterior. Mensagens do servidor e corpos HTTP nunca são copiados para o log.
Sem um código reconhecido, permanece apenas `SYNTHETIC_HTTP_409` e a etapa.

`PUBLIC_STORE_UNAVAILABLE` também pode indicar bloqueio comercial. Compare,
em leitura somente, o último pedido concluído, o período da assinatura e a
avaliação do controle comercial da conta sandbox. `open: true` no status de
horário não comprova elegibilidade comercial. Não atribua um 409 ao GitHub
Actions apenas por ele aparecer na aba de deploy da Railway.

Com a causa confirmada e o período interno aprovado, use a operação administrativa
auditada de reativação da assinatura (`subscription/reactivate`, com step-up,
motivo e fim de período). Não altere o banco diretamente nem marque pagamento
fictício. Preserve `pending.json`: a primeira execução deve reconciliar seu
comando original. Exija duas execuções naturais consecutivas com cancelamento
confirmado e heartbeat de recuperação antes de declarar o serviço saudável.

## Drill

Em staging, com acompanhamento humano:

1. use slug inválido e confirme alerta após a execução;
2. restaure o slug e confirme evento de recuperação;
3. derrube a API após o POST de criação e antes do cancelamento;
4. suba a API e confirme replay idêntico, cancelamento único e journal limpo;
5. remova temporariamente o produto e confirme `SYNTHETIC_PRODUCT_UNAVAILABLE`;
6. confirme que nenhum alerta/log contém a identidade fixa, slug ou bearer.

As ações no painel Railway, o volume persistente, a criação da filial sandbox e
o token do watchdog são paredes externas. O código e seus contratos permanecem
seguros e desligados até esses itens serem configurados.
