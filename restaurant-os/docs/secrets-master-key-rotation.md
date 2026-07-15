# Runbook: rotação da chave mestra de integrações

## Escopo e garantia

Este procedimento cobre `SECRETS_MASTER_KEY`, usada nos segredos de integrações
e webhooks. Ela é independente de `MFA_ENCRYPTION_KEY` e nunca deve reutilizar
a mesma chave, versão ou material criptográfico.

O runtime aceita a versão atual e, durante a rotação, uma única versão anterior.
Referências novas usam AES-256-GCM e incluem a versão da chave. Referências
`scoped:` também autenticam o `tenantId`, a filial e o provider; copiar o valor
para outro escopo faz a resolução falhar.

Ainda não existe um job de rewrap em massa. Portanto, a remoção da chave
anterior depende de inventário agregado e rotação explícita de cada credencial.
Não altere diretamente ciphertexts no banco e não registre referências completas
nem plaintext em tickets, logs ou evidências.

## Inventário sem exposição de segredo

Execute a consulta abaixo com acesso de leitura. Ela mostra somente origem,
formato, versão e quantidade:

```sql
WITH secret_refs AS (
  SELECT 'integration-client' AS source, "secretRef" AS ref
  FROM "IntegrationConnection"
  WHERE "secretRef" IS NOT NULL
  UNION ALL
  SELECT
    'integration-provider-webhook' AS source,
    "config"->>'webhookSecretRef' AS ref
  FROM "IntegrationConnection"
  WHERE "config"->>'webhookSecretRef' IS NOT NULL
  UNION ALL
  SELECT 'outbound-webhook' AS source, "secretRef" AS ref
  FROM "WebhookEndpoint"
  WHERE "secretRef" IS NOT NULL
)
SELECT
  source,
  split_part(ref, ':', 1) AS envelope,
  substring(split_part(ref, ':', 2) FROM 2) AS key_version,
  count(*) AS references
FROM secret_refs
WHERE ref ~ '^(sealed|scoped):v[0-9]+:'
GROUP BY source, envelope, key_version
ORDER BY source, key_version;
```

Toda referência `integration-provider-webhook` no formato legado `sealed:` exige
uma janela de cutover. O receptor novo rejeita esse formato de maneira
fail-closed e não existe migração automática ou fallback sem escopo. Depois do
rollout, rotacione imediatamente o segredo pela ação autenticada da conexão,
atualize o provider externo e reenvie os eventos que receberam `401` durante a
janela. Se o provider não oferecer retry/replay, interrompa o rollout até existir
um procedimento de manutenção acordado; este runbook não promete zero downtime.

## Procedimento

1. Registre janela, operador, aprovador, versão atual e contagens do inventário.
2. Gere uma nova chave hexadecimal de 32 bytes em ambiente seguro e grave-a no
   cofre. Não a imprima no terminal compartilhado nem a salve no repositório.
3. Preserve a chave e a versão atuais como
   `SECRETS_MASTER_KEY_PREVIOUS` e
   `SECRETS_MASTER_KEY_PREVIOUS_VERSION`.
4. Configure a nova chave em `SECRETS_MASTER_KEY`, incremente
   `SECRETS_MASTER_KEY_VERSION` e distribua as quatro variáveis para API e todos
   os workers que resolvem segredos.
5. Faça o rollout e valide health/readiness. As referências antigas continuam
   legíveis pela chave anterior; toda referência criada ou rotacionada passa a
   usar a versão nova.
6. Rotacione explicitamente cada categoria:
   - credencial do provider: registre novamente o segredo da integração e
     associe a nova referência à conexão;
   - webhook recebido do provider: use a ação de rotação da conexão e atualize
     o segredo no provider externo;
   - webhook enviado a parceiros: use a rotação da signing secret e respeite a
     janela de carência informada ao cliente.
7. Repita o inventário e execute testes de conexão, um webhook recebido assinado
   e uma entrega de webhook por tenant afetado.
8. Só remova as variáveis `PREVIOUS` quando a versão anterior tiver contagem
   zero em todas as origens e as validações funcionais estiverem aprovadas.
9. Faça novo rollout, repita os smoke tests e arquive somente contagens,
   timestamps e aprovações como evidência.

## Abort e rollback

Se qualquer referência falhar depois do primeiro rollout, mantenha a nova chave
como atual e a antiga como anterior, interrompa novas rotações e investigue o
escopo/versionamento. Não reutilize número de versão e não troque current por
previous de forma improvisada.

Se uma referência antiga ainda existir, restaurar apenas o código não autoriza
remover a chave anterior. A chave só pode ser destruída no cofre depois de
contagem zero, smoke tests aprovados, janela de observação e dupla aprovação.
