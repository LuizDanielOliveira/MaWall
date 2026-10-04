# Helpers novos para o próximo rollout

Preparados em 30/09/2026. Esta pasta é um conjunto novo de ferramentas: **nenhum recibo, resultado de produção ou baseline de autodeploy anterior foi copiado**. Não há SHA de publicação presumido. O coordenador deve usar o SHA completo que realmente estiver em `origin/main` após o merge.

## Origem e alterações

Copiados, com conteúdo idêntico confirmado por SHA-256, de `work/repair-p0-release/`:

- `wave5-frontend-rollout.cjs` — leitura, pausa, promoção e restauração protegidas por identidade e baseline local desta pasta.
- `wave5-frontend-deploy-with-metrics.cjs` — delega a promoção com METRICS_TOKEN somente em RAM.
- `wave5-deployments-readonly.cjs` — leitura limitada dos deployments dos sete serviços.

Os testes dos dois primeiros foram copiados de `work/`. O helper `wave5-schema-postdeploy-readonly.cjs` e seus testes também vieram de `work/`, com a identidade da nova migração adaptada:

| Campo | Novo valor |
|---|---|
| Migração mais recente | `20261001004000_customer_payment_profile` |
| Manifesto revisado de nomes e SHA-256 | `wave5-schema-contract.json` (cinco migrações) |
| Diretórios de migração esperados | 291 |
| Campo do recibo futuro | `requiredSchemaMigrations` |
| Guarda da fonte strict | `STRICT_SCHEMA_CONTRACT_MISSING` |

O manifesto inclui Verify, conta com senha, preço por tamanho do montador, vínculo produto/recompensa e perfil de pagamento. Os cinco SQLs são conferidos por SHA-256 com LF canônico, e cada par nome/checksum deve constar junto na fonte strict do SHA alvo. O manifesto deve ser reconferido quando a implementação da carteira encerrar; sua presença não prova que as migrações foram publicadas. O parser fechado de logs, a identidade dos cinco processos, os limites de captura, a precedência de falhas e os guardas de SHA/fleet permanecem. As negativas também recusam SQL alterado, migração ausente e hashes associados ao nome errado.

## Significado da migração e da prova

As migrações são aditivas: configuração Verify (SMS permanece desligado), credenciais/tokens da conta por senha, papéis/tamanho do montador, produto congelado no cupom de recompensa e perfil do cliente no PSP. O perfil de pagamento não armazena PAN/CVV nem cartões completos. A existência do schema não liga flags, envia SMS ou prova uma cobrança.

O strict da fonte alvo deve exigir as migrações concluídas no ledger, sem rollback, com passos aplicados e checksum esperado, além dos respectivos requisitos de colunas/constraints. O helper somente poderá concluir PASS depois de conferir fonte do SHA alvo, identidade dos deployments, version/fleet frescos e evidências strict dos cinco processos no próprio deployment. Identidade de build sozinha, linha do Prisma ou log `pre-migration` não bastam. Falhas strict posteriores prevalecem sobre sucesso anterior.

**291 é a contagem de diretórios esperada no candidato, não um `COUNT(*)` do banco.** `databaseTotalMigrationCount` permanece `null`. O helper não executa SQL nem afirma o total de migrações do banco. A consulta de violações usada internamente pelo strict também não é um inventário total do ledger.

## Modos e uso posterior pelo coordenador

| Helper | Modo seguro para planejar | Operações posteriores |
|---|---|---|
| Schema | `dry-plan` (padrão, sem rede) | `read-status <SHA40>` lê identidade, variáveis somente em RAM e logs limitados |
| Metrics wrapper | `dry-plan` (padrão, sem rede) | `deploy-frontends <SHA40>` é mutação explícita |
| Frontend rollout | `read-status` (padrão, usa rede) | `pause-frontends`, `deploy-frontends <SHA40>`, `restore-frontends` são explícitos |
| Deployments | Não possui modo seco | `<SHA40>` executa apenas leitura limitada |

O baseline da nova pausa deverá ser criado nesta pasta pelo próprio helper. Não copiar o baseline antigo e não repetir uma operação com resultado desconhecido antes de consultar o estado real. Os helpers mantêm as recusas de sobrescrita do baseline, promoção com API antiga, projeto/ambiente/trigger diferente e token ausente. Pedido de deployment não é confirmação de SUCCESS; essa confirmação vem da leitura posterior.

Os recibos futuros serão escritos ao lado destes helpers, pelo `__dirname`. O wrapper usa o rollout desta mesma pasta. A coleta de schema exige que o SHA alvo seja exatamente `origin/main` e que a árvore local de Prisma corresponda ao alvo; portanto, não substitua esse teste por um SHA presumido da branch.

## Validação offline realizada

Runtime: Node 22.23.3 fixado. Comando executado nesta pasta:

```powershell
& 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe' --test './wave5-frontend-rollout.test.cjs' './wave5-frontend-deploy-with-metrics.test.cjs' './wave5-schema-postdeploy-readonly.test.cjs'
```

Resultado atualizado: **53/53 testes PASS, zero falhas e zero skips**; log em `offline-tests.log`. As dependências de CLI, HTTP e armazenamento dos recibos são fixtures em memória nos testes. Dois testes adicionais leem apenas SQL local para conferir os checksums e suas negativas. O helper de deployments passou em `node --check`, sem execução.

Na validação destes helpers: nenhuma chamada Railway, pausa, alteração de variável, deploy, merge ou commit; nenhuma prova de produção foi emitida. Separadamente, a preparação do Turnstile e da flag de senha alterou variáveis com `--skip-deploys`, conforme o documento de revisão da campanha. Os testes com estado simulado não representam deploy ou schema real.

## Vigia externo depois da convergência

`retag-watchdog.cjs <SHA40>` foi preparado a partir do helper anterior, removendo
o SHA fixo. Confere `origin/main`, fonte do worker sem divergência, recibo dos
sete deployments SUCCESS com menos de dez minutos e versões efetivas da API,
loja e painel. Só então executa o deploy do worker com tag e roster desse SHA.
`read-watchdog.cjs` exige o recibo da operação e consulta o vigia a partir da
hora efetiva do retag. Ambos passaram `node --check`; não foram executados na
preparação. Os resultados futuros serão gravados nesta pasta.

Antes de promover os frontends, o coordenador deve exigir PASS explícito do
strict de schema nos cinco processos. O wrapper de promoção confere API e
versões, mas não substitui esse recibo dos cinco processos.
