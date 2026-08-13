# Pedidos JIT pré-montados

Toda ação com efeito externo ou produtivo exige aprovação _just-in-time_
específica: um pedido, um alvo, uma janela. Aprovação de uma não vale para outra
finalidade.

Estes rascunhos ficam prontos para o momento em que a credencial ou a autoridade
correspondente chegar. Eles **não** autorizam nada por existirem: o campo
`change_id`, a janela e os hashes canônicos precisam ser preenchidos na hora e
respondidos por você de forma inequívoca.

Fluxo obrigatório, em ordem:

1. o agente monta o pedido e calcula `canonical_request_hash` e
   `canonical_action_digest`;
2. você responde autorizando aquele `change_id` e aqueles hashes exatos;
3. a aprovação vira um _receipt_ `LIVE`, validado e **reservado atomicamente**
   antes do efeito;
4. outro sistema executa o efeito — o runtime JIT nunca executa nada;
5. o mesmo executor reconcilia o alvo e só então consome o receipt, anexando
   evidência com hash.

Mudança de alvo, janela, efeito, custo, pré-condição ou rollback invalida a
aprovação e exige pedido novo.

---

## JIT-1 — Drill de restore (depende de `BLK-BACKUP-001`)

```yaml
jit_request:
  run_id: "<RUN-ID>"
  work_item_id: "WI-OPS-BACKUP-001"
  attempt_id: "<ATT-...>"
  change_id: "CHG-<YYYYMMDD>-001"
  change_kind: "PRODUCTION_WRITE"
  capability_id: "OPS-BACKUP-001"
  operation_effect: "Restaurar um backup identificado em ambiente ISOLADO e medir RPO/RTO."
  target_project: "LuizDanielOliveira/MaWall"
  target_environment: "STAGING"
  target_service: "<instancia de banco descartavel criada para o drill>"
  exact_action: "Restaurar o backup <ID> no destino isolado <URL sem credencial> e executar a reconciliacao financeira/tenant."
  expected_effect: "Banco restaurado integro; nenhuma escrita de volta a producao."
  blast_radius: "Somente o ambiente de drill. Zero efeito no banco primario."
  window_start: "<ISO8601>"
  window_end: "<ISO8601>"
  preconditions:
    - "Destino comprovadamente isolado, nunca a URL de producao."
    - "Observador humano presente."
  observer_human: "<papel/nome>"
  rollback:
    - "Descartar o ambiente de drill; nenhuma reversao necessaria em producao."
  abort_conditions:
    - "Qualquer ambiguidade sobre o destino."
    - "Divergencia de ledger detectada durante a validacao."
  evidence_expected:
    - "ID do backup, timestamps, RPO/RTO medidos"
    - "Relatorio de hash/contagem e reconciliacao financeira"
  cost_limit: "<definir>"
```

---

## JIT-2 — Rotação do token Mapbox (depende de `BLK-MAPBOX-001`)

```yaml
jit_request:
  change_kind: "SECRET"
  capability_id: "SEC-MAPBOX-001"
  operation_effect: "Publicar tokens substitutos e revogar o token antigo apos validacao."
  target_environment: "PRODUCTION"
  target_service: "API + web (variaveis MAPBOX_TOKEN e MAPBOX_PUBLIC_TOKEN)"
  exact_action: "Configurar os tokens substitutos restritos por URL; validar 200 em mapa/geocode/fallback; so entao revogar o token anterior."
  expected_effect: "Nenhum sk.* em bundle/log; custo dentro do teto aprovado."
  blast_radius: "Mapa e geocoding de todas as filiais."
  preconditions:
    - "Tokens substitutos ja criados no painel do provedor."
    - "Restricao por URL configurada e testada."
  abort_conditions:
    - "HTTP 403 nas rotas de mapa apos a troca."
    - "Custo projetado acima do limite aprovado."
  rollback:
    - "Manter o token antigo ativo durante a janela dupla; reverter a variavel se houver 403."
  evidence_expected:
    - "Scan de bundle/log sem segredo"
    - "Respostas 200/403 registradas"
    - "Confirmacao de revogacao do token antigo"
  cost_limit: "<teto mensal aprovado>"
```

---

## JIT-3 — Tenant guard de `log` para canário API (depende de `BLK-TENANT-ENFORCE-001`)

```yaml
jit_request:
  change_id: "CHG-<YYYYMMDD>-TENANT-001"
  change_kind: "FLAG"
  capability_id: "TEN-GUARD-001"
  operation_effect: "Mudar somente a API de log para canary."
  target_environment: "PRODUCTION"
  target_service: "API somente; workers/consumer retidos em beforeDeploymentId"
  canonical_scope_hash: "sha256:<64-hex>"
  exact_action: "Definir mode=canary, JSON aprovado e BACKGROUND_JOB_SCHEDULERS_ENABLED=false em UMA API candidate; não redeployar workers/consumer."
  expected_effect: "Violacao passa a falhar fechada; zero vazamento; falso positivo dentro do limite aprovado."
  blast_radius: "Somente o tenant/filial do canary."
  preconditions:
    - "JSON validado pelo parser do mesmo SHA e ownership tenant/filial provado no DB."
    - "apiBeforeDeploymentId e beforeDeploymentId de cada worker/consumer registrados."
    - "Compatibilidade N/N-1 do banco comprovada; nenhuma migration contract/drop."
    - "Candidate API sem ownership de schedulers; enqueues HTTP duráveis permanecem habilitados."
    - "Janela de observacao concluida sem violacao nao explicada."
    - "Runbook de falso positivo pronto."
  abort_conditions:
    - "Falso positivo acima do limite acordado."
    - "Qualquer requisicao legitima bloqueada sem explicacao."
  rollback:
    - "Redeploy exato do apiBeforeDeploymentId; não editar scope no lugar."
    - "Nunca voltar a entregar dado contraditorio como solucao permanente."
  evidence_expected:
    - "Metricas da janela de observacao"
    - "Zero leak comprovado"
    - "Rollback exercitado"
    - "Janela 60 min + 24 h e scopeHash sem IDs brutos"
```

Neste receipt, filial define a coorte do rollout do Tenant Guard; não declara
isolamento de dados entre filiais. Esse controle continua no contrato separado
de query-scoping por branch.

A promoção posterior para `TENANT_GUARD_MODE=enforce` em API + todos os
workers/consumer exige **novo** `change_id`/receipt JIT, o mesmo SHA aprovado,
remoção do JSON canário e veredito da frota inteira. Ver
`docs/runbooks/tenant-guard-canary.md`.

---

## JIT-4 — Primeira cobrança Pix real (depende de `BLK-PIX-001`)

```yaml
jit_request:
  change_kind: "PROVIDER_EFFECT"
  capability_id: "PAY-PIX-PILOT-001"
  operation_effect: "Criar UMA cobranca Pix real de baixo valor no merchant piloto."
  target_environment: "PRODUCTION"
  target_service: "API (PAGSEGURO_ENV=production)"
  exact_action: "Emitir cobranca de <valor minimo> na filial <ID>, acompanhar callback e conciliar."
  expected_effect: "Uma cobranca, um settlement, reconciliacao fechando por centavo."
  blast_radius: "Uma filial, um merchant, valor limitado."
  preconditions:
    - "Sandbox provado com callback perdido e estorno."
    - "Limite de valor por filial configurado."
  abort_conditions:
    - "Divergencia entre provedor e ledger interno."
    - "Callback duplicado criando duas alocacoes."
  rollback:
    - "Desligar Pix por filial; oferecer metodo alternativo."
    - "Estornar a cobranca de teste."
  evidence_expected:
    - "IDs do provedor sanitizados"
    - "Drill de callback perdido"
    - "Reconciliacao D+1"
  cost_limit: "<valor da cobranca de teste + tarifa>"
```
