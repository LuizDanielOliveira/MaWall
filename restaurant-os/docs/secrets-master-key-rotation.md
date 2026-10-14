# Runbook: rotação da chave mestra

## Escopo

`SECRETS_MASTER_KEY` protege os envelopes do SecretResolver. É independente de
`MFA_ENCRYPTION_KEY`; nunca reutilize material ou versão entre essas chaves.
O runtime lê a chave atual e uma anterior. Novos envelopes usam AES-256-GCM;
`scoped:` autentica também o escopo. O rewrap muda o envelope do mesmo segredo,
**não rotaciona a credencial no provider**.

O inventário executável é `REWRAP_TARGETS` em
`services/api/src/secrets/secret-rewrap.service.ts`. Abrange todos estes alvos:

<!-- rewrap-targets:start -->
- `IntegrationConnection.secretRef`
- `IntegrationConnection.webhookSecretRef`
- `WebhookEndpoint.secretRef`
- `WebhookEndpoint.nextSecretRef`
- `PaymentProviderAccount.credentialRef`
- `StoreCustomerPaymentProfile.providerRecoveryEmailRef`
- `StoreCustomerDeviceSession.rotationSecretRef`
<!-- rewrap-targets:end -->

`webhookSecretRef` é coluna de IntegrationConnection, não campo de `config`.
Não substituir o inventário por uma consulta parcial. O CLI imprime contagens
por versão/escopo, nunca plaintext ou referências completas. Não copie segredos
para tickets, terminal compartilhado, repositório ou recibos de evidência.

## Preparação e inventário

No ambiente operacional autorizado, com o mesmo código/schema da API e acesso
ao banco e cofre corretos, execute a partir de `restaurant-os`:

```sh
pnpm --filter api secrets:rewrap report
```

`report` é somente leitura. Registre operador, aprovador, janela, versões e
contagens. Inspecione `unknownVersion`, `unreadable`, `deferredBusy` e
`skippedConcurrent`; qualquer anomalia precisa ser explicada antes da remoção
de uma chave. Não interpretar inventário vazio por erro de ambiente como prova.

## Rotação e rewrap

1. Gere uma chave hexadecimal de 32 bytes em ambiente seguro e grave no cofre.
2. Preserve a chave/versão atuais em `SECRETS_MASTER_KEY_PREVIOUS` e
   `SECRETS_MASTER_KEY_PREVIOUS_VERSION`. Configure a nova chave e versão em
   `SECRETS_MASTER_KEY` e `SECRETS_MASTER_KEY_VERSION`. Distribua as quatro
   variáveis à API e a todos os workers que resolvem segredos.
3. Faça rollout controlado e valide readiness. Só inicie rewrap quando todos os
   consumidores lerem ambas as versões. Binários/configurações antigos podem
   deixar de ler os envelopes novos.
4. Execute lotes idempotentes, identificando o operador real:

   ```sh
   pnpm --filter api secrets:rewrap rewrap --requested-by=operador-identificado --batch-size=100
   ```

   Conexões com trabalho em voo são adiadas. Não force SQL de ciphertext para
   contornar locks/triggers. Repita após drenagem dos trabalhos e investigue
   referências ilegíveis ou versões desconhecidas. `--tenant=<uuid>` permite
   execução segmentada, mas **não prova drenagem da chave global**.
5. Execute o gate global **antes** de remover a chave anterior:

   ```sh
   pnpm --filter api secrets:rewrap report --assert-drained
   ```

   Exija exit code zero e relatório revisado, mantendo PREVIOUS e sua versão
   configurados durante a prova. Sem PREVIOUS o CLI recusa o gate. Mesmo que
   `--tenant` seja informado, o veredito reavalia todos os tenants. O gate testa
   ausência de referências N-1; não substitui análise de anomalias ou smoke tests.
6. Valide resolução de credenciais, conexão ao provider, webhook recebido
   assinado, entrega outbound, pagamento/perfil e rotação de sessão de cliente
   nos escopos afetados. Preserve contagens, timestamps e resultados sanitizados.
7. Somente com drenagem global, anomalias resolvidas, validações funcionais e
   aprovação operacional, remova as variáveis PREVIOUS. Faça novo rollout e
   repita as provas. Destruição no cofre exige a janela de observação e dupla
   aprovação previstas pela operação.

## Credenciais externas e legado

Quando a intenção for trocar o segredo no provider, use o fluxo autenticado de
rotação da integração/webhook, atualize o provider/parceiro e respeite a janela
de carência. Essa operação é separada do rewrap da chave mestra.

Um webhook recebido ainda em envelope legado `sealed:` exige cutover para o
escopo aceito pelo receptor. O receptor recusa legado sem escopo; não presuma
que somente trocar a chave restaura o tráfego. Coordene rotação no provider e
replay dos eventos recusados. Sem retry/replay ou manutenção acordada, não
prossiga com esse cutover. Nenhuma garantia de zero downtime é inferida.

## Interrupção e recuperação

Em falha, pare novos rewraps e preserve ambas as chaves enquanto investiga.
Não troque current/previous, reutilize versão nem reverta apenas o código sem
considerar os envelopes já escritos. Referências N-1 remanescentes impedem
retirada da chave anterior. Guarde somente evidência agregada e sanitizada.
