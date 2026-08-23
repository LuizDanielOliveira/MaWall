# Runbook — E-mail transacional (MAIL-001)

Estado: **default-off**. A camada de envio existe, esta provada localmente e
NAO entrega nada com os defaults. O provedor real (Resend) ja tem adapter, mas
so entra por opt-in duplo: `MAIL_PROVIDER=resend` mais `MAIL_ENABLED=true`
(e, em producao, a credencial do cofre). O que continua bloqueado por
BLK-EMAIL-001 e a homologacao externa: dominio proprio + DNS verificado.
Os fluxos manuais atuais continuam sendo o caminho oficial de entrega
(super-admin copia o `actionUrl` do convite/reset e entrega pelo canal que
preferir).

## O que existe hoje

| Peca | Onde | O que faz |
| --- | --- | --- |
| Porta `MailerPort` | `services/api/src/mail/mailer.port.ts` | Contrato de transporte. Adapters nunca decidem politica. |
| `NoopMailer` (default) | `services/api/src/mail/noop.mailer.ts` | Falha alto se alguem ligar envio sem provedor. |
| `FakeMailerAdapter` | `services/api/src/mail/fake.mailer.ts` | Captura em memoria (dev/teste), com falha roteirizavel. |
| `ResendMailerAdapter` | `services/api/src/mail/resend.mailer.ts` | Provedor REAL: POST `https://api.resend.com/emails`, Bearer do cofre, `Idempotency-Key` = chave do journal, teto de request proprio. |
| Erros tipados | `services/api/src/mail/mail-transport.errors.ts` | Classe por familia de falha e `retryable`; o journal carimba RETRYABLE/PERMANENT em vez de string livre. |
| Templates versionados | `services/api/src/mail/templates/mail-templates.ts` | Convite de owner, recuperacao de senha, cobranca (invoice) e alerta operacional. Subject nunca carrega URL/token; HTML sempre escapado. |
| `MailService` | `services/api/src/mail/mail.service.ts` | Orquestra: reserva idempotente no journal -> suppression -> kill switch -> render -> envio. |
| Suppression global | tabela `EmailSuppression` | Uma linha por endereco normalizado, motivo BOUNCE/COMPLAINT/MANUAL. Vale para TODOS os remetentes e tenants. |
| Journal de envio | tabela `EmailDeliveryAttempt` | Uma linha por chave (tenant, template, destinatario, referencia). Nunca guarda corpo/HTML/actionUrl. |
| Credencial de provedor | `services/api/src/mail/mail-provider.factory.ts` | So aceita ref `sealed:`/`scoped:` do cofre (`SecretResolverService`). Segredo cru e `env:` sao rejeitados. |

## Envs

| Env | Default | Notas |
| --- | --- | --- |
| `MAIL_ENABLED` | `false` | Kill switch geral. Em producao, `true` e RECUSADO no boot com noop/fake, e com `resend` exige `MAIL_PROVIDER_SECRET_REF` **e** `MAIL_FROM_ADDRESS`. |
| `MAIL_PROVIDER` | `noop` | `fake` liga o adapter de captura (dev/teste); `resend` liga o provedor real. |
| `MAIL_FROM_ADDRESS` / `MAIL_FROM_NAME` | — | Remetente. Sem `MAIL_FROM_ADDRESS`, o adapter do Resend usa `MAIL_RESEND_FROM_FALLBACK` — aceitavel em dev, RECUSADO no boot em producao (o remetente compartilhado so entrega para o dono da conta do provedor). |
| `MAIL_RESEND_FROM_FALLBACK` | `onboarding@resend.dev` | Remetente compartilhado do Resend, unico aceito enquanto nao houver dominio proprio verificado. |
| `MAIL_RESEND_TIMEOUT_MS` | `15000` | Teto do request ao provedor (max 30s), estritamente menor que o teto de transporte do MailService (60s). |
| `MAIL_PROVIDER_SECRET_REF` | — | Ref de cofre `sealed:v{N}:...` ou `scoped:v{N}:...`. O zod rejeita qualquer outra forma. |

Para experimentar localmente: `MAIL_ENABLED=true MAIL_PROVIDER=fake` e as
mensagens ficam em `FakeMailerAdapter.sentMessages` (nada sai do processo).

## Semantica de envio (o que o journal significa)

- `PENDING`: reserva da chave; envio em voo. PENDING com mais de 10 min e
  tratado como orfao e pode ser reivindicado por retry.
- `SENT`: entregue ao provedor (com `sentAt` e `providerMessageId`). Retry da
  mesma chave NUNCA reenvia: responde `DEDUPLICATED`.
- `FAILED`: transporte falhou; retry da mesma chave reusa a MESMA linha.
- `SUPPRESSED`: endereco na lista de supressao; o transporte nem foi chamado.
- `SKIPPED_DISABLED`: `MAIL_ENABLED=false` (default) no momento do envio.

Suppression e consultada ANTES do kill switch e de qualquer envio, sempre.

"No maximo UM envio fisico por chave" se sustenta em tres pecas, nao so no
indice unico:

1. o indice unico de `idempotencyKey` garante UMA linha por chave (reserva);
2. o teto de transporte (`MAIL_SEND_TIMEOUT_MS` = 60 s, estritamente menor
   que a janela de reclaim de 10 min) aborta qualquer send pendurado — via
   `AbortSignal` repassado ao adapter — antes que a linha vire reivindicavel,
   entao um reclaim nunca compete com um envio ainda vivo;
3. a cerca de reivindicacao (`claimEpoch`, incrementada a cada reclaim) faz o
   finalize gravar SO se o processo ainda detem a claim; quem perdeu recebe
   `SUPERSEDED` e NAO escreve nada por cima do desfecho do vencedor.

O `idempotencyKey` tambem e repassado ao provedor pela porta: quando o
provedor real honrar dedupe, ele e a segunda linha de defesa.

## Operacao

- **Suprimir manualmente**: `MailSuppressionService.suppress({ email, reason:
  'MANUAL', source: '<seu-email>' })` ou INSERT direto respeitando o CHECK de
  normalizacao (email `lower(btrim(...))`). Dedupe e por linha unica.
- **Liberar um endereco**: DELETE da linha em `EmailSuppression` (decisao
  manual e auditavel via historico do banco; nao ha rota publica para isso).
- **Auditar envios**: `EmailDeliveryAttempt` por `tenantId` + `template` +
  `createdAt`. O subject persistido nunca contem token/URL.
- **Kill switch**: `MAIL_ENABLED=false` derruba TODO envio novo (os desfechos
  passam a `SKIPPED_DISABLED`); nao ha fila para drenar.

## Pedido exato ao dono (destrava BLK-EMAIL-001)

Para promover MAIL-001 alem de LOCALLY_PROVEN e preciso, nesta ordem:

1. **Decisao de provedor** — uma entre:
   - Amazon SES (mais barato em volume, exige mais setup de reputacao);
   - Resend (DX melhor, ideal para comecar rapido);
   - Postmark (melhor entregabilidade transacional out of the box).
   O adapter implementa `MailerPort` e entra atras do cofre; a escolha nao
   muda nada acima da porta.
2. **Dominio de envio** — um subdominio dedicado, sugerido
   `mail.<dominio-do-produto>` (por exemplo `mail.mawall.app`). Nunca o
   dominio raiz: reputacao de envio isolada do site.
3. **DNS** — criar os registros que o provedor emitir:
   - SPF (TXT no subdominio, `v=spf1 include:<provedor> ~all`);
   - DKIM (2-3 CNAMEs gerados pelo painel do provedor);
   - DMARC (TXT `_dmarc`, comecar com `p=none; rua=mailto:<inbox-de-relatorio>`
     e apertar para `quarantine` depois de 2 semanas limpas).
4. **Credencial** — API key do provedor entregue UMA vez, selada com
   `SecretResolverService.seal()` e configurada como
   `MAIL_PROVIDER_SECRET_REF=sealed:v{N}:...`. A key crua nao entra em env,
   log, banco ou painel.
5. **Webhook de bounce/complaint** — URL publica da API para o provedor
   postar eventos (assinada/HMAC). E ela que alimenta a suppression em
   producao; ate la, supressao e manual.
6. **Sandbox inbox + canary** — uma caixa de teste (por exemplo
   `canary@<dominio>`) para provar convite/reset/cobranca/alerta reais antes
   de ligar `MAIL_ENABLED` para tenants.

O adapter do provedor ja existe (`resend.mailer.ts`) e o gate de producao do
`env.schema.ts` ja tem a porta: com `MAIL_ENABLED=true` ele exige
`MAIL_PROVIDER=resend` + `MAIL_PROVIDER_SECRET_REF` + `MAIL_FROM_ADDRESS`, e
recusa qualquer combinacao que "enviaria" sem entregar. Falta o que so a
homologacao fecha (1-6 acima) e integrar os call-sites (convite em
`tenants.service.ts`, reset em `identity-action.service.ts`, cobranca em
`commercial/billing.service.ts`, alerta critico no motor de alertas),
mantendo o fallback manual.
