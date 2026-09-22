# Verdade do programa — ponto de entrada único

> Projeção conservadora do Git, gerada por `scripts/project-program-truth.mjs`.
> O Git decide o candidato; checks exact-SHA provam o código. O Control Plane v4
> não está disponível nem versionado nesta reancoragem.

```yaml
baseline_sha: 41105334d072e3f3671e5a11da38c18ed55b7c49
generated_at: 2026-09-22
p0_total: 26
p0_open: 26
```

| Fonte                                           | Estado em 22/09/2026                                                                                                                                                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Candidato reancorado                            | `41105334d072e3f3671e5a11da38c18ed55b7c49`, `main`                                                                                                                                                                                     |
| Control Plane v4                                | indisponível e não versionado; nenhuma contagem viva promovida                                                                                                                                                                         |
| Pacote v3                                       | externo, sem Git e parcial; `MANIFEST.sha256` cobre 105 de 1.422 arquivos                                                                                                                                                              |
| Histórico: CI exact-main                        | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) falhou; Chromium foi `skipped` (SHA `7bbdf62f`, Δ303)                                                                                         |
| Histórico: segurança exact-main                 | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811): somente Portable Semgrep comprovado; demais partes não comprovadas (SHA `7bbdf62f`, Δ303)                                                    |
| Pagamento real: cartão e Pix observados na #305 | A #305 registra uma compra real de cartão com identidade, recebedor, BRL e valor correspondentes, cobrança SETTLED, conta PAID e pedido liberado. Não homologa todos os emissores, 3DS, estornos ou chargebacks. (SHA `377b131f`, Δ60) |
| Backup produtivo restaurado em PostgreSQL local | Restauração efetiva do backup selecionado, RTO do motor de 136,21 s e RPO observado de 23,74 h. Não inclui aplicação restaurada ou recuperação Railway. (SHA `ec5d8869`, Δ49)                                                          |
| Estorno: proteção local e limite externo        | O estorno externo permanece não comprovado. A intenção e a chave de idempotência devem ser preservadas; HTTP 500 não é devolução concluída. (SHA `79f462a7`, Δ47)                                                                      |
| Candidato congelado: preflight oficial          | Execução na branch main e SHA exato. Inventário stale, manifests e catálogo de variáveis divergentes; release:verify não foi certificado. (SHA `41105334`, Δ0)                                                                         |
| Candidato congelado: CI oficial                 | Consulta gh run list no SHA congelado; indisponibilidade permanece explícita e sem alteração de cobrança. (SHA `41105334`, Δ0)                                                                                                         |
| Produção: frota e schema autenticados           | Snapshot somente leitura, coletado após o candidato. Não é receipt de promoção nem prova financeira/recuperação; os SHAs reais de cada serviço estão preservados. (SHA `41105334`, Δ0)                                                 |
| Salão 3D: contratos locais anteriores ao merge  | Build, lint, bundle, baseline de segurança e navegador local. Evidência registrada no SHA filho anterior ao merge, sem alegar execução completa no candidato final. (SHA `2099d983`, Δ1)                                               |
| Backups recentes: manifestos e presença         | 1 LIST, 3 GETs de manifestos e 6 HEADs. Sem download de dump, escrita ou restore. Último backup anterior às três migrations da integração; schema 254 ainda sem prova de recuperação. (SHA `41105334`, Δ0)                             |
| Merge                                           | `FROZEN_RELEASE_CANDIDATE` candidato 41105334 congelado para provas; nenhuma nova promoção ou dispensa de CI autorizada                                                                                                                |
| Lançamento público                              | `NO_GO`; `promotionEligible: false`                                                                                                                                                                                                    |

Não existe fonte v4 local ou versionada que permita recalcular geração, eventos
ou evidências. O v3 encontrado fora do repositório continua ancorado em
`c1ccaabd`, hoje Δ517; seu manifesto verifica somente 105 entradas entre 1.422
arquivos observados. Esta projeção, portanto, conserva estados antigos como
históricos e falha fechado em `UNPROVEN`; não inventa uma nova geração do
control plane.

Os documentos deste diretório são:

- [`current-state.md`](./current-state.md): candidato, evidências e decisões;
- [`blockers.md`](./blockers.md): 30 paredes externas preservadas;
- [`program-truth.source.json`](./program-truth.source.json): os fatos mantidos
  à mão de que os três markdown derivam — edite aqui, nunca neles;
- [`project-program-truth.mjs`](../../scripts/project-program-truth.mjs):
  projetor determinístico que regenera os três markdown a partir do git e do
  source;
- [`check-program-truth.mjs`](../../scripts/check-program-truth.mjs): catraca de
  âncora, frescor, autoconsistência e rederivação.

## Governança do merge

O ruleset
[`main-required-gates (registro histórico)`](https://github.com/LuizDanielOliveira/MaWall/rules/21083236)
exige `Static checks and test suites` e `Portable Semgrep SAST`, com branch
atualizada e threads resolvidas. Os requisitos acima descrevem o registro
histórico, não proteção ativa comprovada hoje: em 22/09 a consulta da main
retornou protected=false e as PRs #304/#306/#307 não apresentavam status checks.
Nenhuma proteção foi alterada nesta integração. O titular autorizou o merge após
informar que não reativará a assinatura do Actions por agora. Ausência de checks
não foi convertida em aprovação; a validação local e as provas externas
continuam separadas.

A projeção versionada ficará alguns commits à frente de `41105334`. Isso é
esperado: um commit não pode conter o próprio SHA. O merge só pode ocorrer
depois de os checks repetirem no HEAD final e um receipt JIT vincular exatamente
esse SHA.

## P0

Das 26 capabilities P0, 26 continuam abertas nesta projeção conservadora. As
colunas de execução e de ledger abaixo são históricas: `ACCEPTED` em `c1ccaabd`,
hoje Δ517, não é aceitação do candidato.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Gate | Execução histórica        | Último evento no ledger            | Parede declarada / próximo passo                                      |
| ------------------------- | ------------------- | ---- | ------------------------- | ---------------------------------- | --------------------------------------------------------------------- |
| `PGM-BOOT-001`            | UNPROVEN            | G-1  | READY                     | —                                  | Executar validator e reconciliar o HEAD                               |
| `PGM-LEDGER-001`          | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ567 | Popular ledger no SHA observado e validar referências                 |
| `PGM-DOC-HIERARCHY-001`   | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ567 | Produzir crosswalk e registro de supersessão                          |
| `PGM-EVIDENCE-001`        | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ567 | Validar exemplo e criar índice de evidências                          |
| `PGM-GIT-GOV-001`         | UNPROVEN            | G-1  | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `e12e55cd` · Δ567 | `BLK-GITHUB-GOV-001` caiu; falta gate-result same-SHA neste candidato |
| `PILOT-JOURNEY-001`       | UNPROVEN            | G2   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001` (a parede `BLK-BACKUP-001` caiu)            |
| `PAY-FINANCIAL-FLOOR-001` | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Reexecutar a regressão no candidato e anexar evidence same-tree       |
| `MNY-SEED-001`            | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Revalidar guards/cascatas no candidato                                |
| `PAY-DLV-SETTLE-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Revalidar concorrência e claim atômico                                |
| `INV-DLV-CLOSE-HOOK-001`  | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Revalidar fechamento canônico e hook                                  |
| `PAY-WALLET-001`          | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Revalidar settle/link/reversão concorrentes                           |
| `ORD-PUBLIC-CAS-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Revalidar CAS antes da materialização                                 |
| `INV-NEGATIVE-001`        | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Revalidar writers e saldo sob corrida                                 |
| `RBAC-STREET-001`         | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ517       | Revalidar ceiling e matriz negativa                                   |
| `TEN-GUARD-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ517 | `BLK-TENANT-ENFORCE-001` caiu; falta prova same-SHA                   |
| `OPS-ALERT-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ517 | `BLK-ALERT-OWNER-001` caiu; falta prova same-SHA                      |
| `OPS-DLQ-001`             | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `c1ccaabd` · Δ517 | `BLK-DLQ-AUTH-001` (aberto)                                           |
| `OPS-BACKUP-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ517 | `BLK-BACKUP-001` caiu; falta prova same-SHA                           |
| `REL-SHA-001`             | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ517 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                       |
| `REL-ROLLBACK-001`        | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ517 | `BLK-BACKUP-001` caiu; falta prova same-SHA                           |
| `CI-COVERAGE-001`         | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ517 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                       |
| `SEC-MAPBOX-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ517 | `BLK-MAPBOX-001` caiu; falta prova same-SHA                           |
| `CERT-RELIABILITY-001`    | UNPROVEN            | G6   | BLOCKED_BACKUP_OWNER      | —                                  | Montar matriz W9 e executar o primeiro drill autorizado               |
| `CERT-SECURITY-001`       | UNPROVEN            | G6   | BLOCKED_EXTERNAL_CONTRACT | —                                  | `BLK-PENTEST-001`, `BLK-PRIVACY-001`                                  |
| `CERT-QA-001`             | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | Fechar gates anteriores e montar evidence pack                        |
| `CERT-CUSTOMER-OPS-001`   | UNPROVEN            | G6   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001`, `BLK-PRICING-001`                          |

<!-- p0-table:end -->

## Gates

**Gate corrente:** `G-1` (Program Truth). **Próximo:** `G0` (Money, Data and
Authority). Para o merge desta projeção, o code gate pode ficar verde sem
promover G0–G6. Para o lançamento público, permanecem obrigatórias provas atuais
de:

- CI e segurança oficiais no candidato: os runs observados em 41105334
  terminaram em startup_failure; GitHub Actions permanece indisponível por
  decisão do titular, sem waiver ou resultado verde fabricado;
- inventário formal atualizado e coerente com os manifests, imagens, roster por
  serviço e perfil de lançamento; snapshot autenticado confirmou 13 serviços e o
  schema produtivo, mas não prova promoção ou rollback;
- reativação do trial Synthetic Sandbox por SuperAdmin, duas execuções naturais
  completas consecutivas e recebimento humano de alerta; trial expirado desde
  20/09 e replay segue PUBLIC_STORE_UNAVAILABLE;
- recuperação completa: três backups atuais verificados, restauração/upgrade até
  schema 254, smoke da aplicação isolada, recuperação da infraestrutura,
  rollback de artefato e RTO/RPO integrais;
- cerimônia financeira completa no escopo aprovado, incluindo 3DS, recusa,
  replay, conciliação, refund confirmado, chargeback controlado e jobs/DLQ;
  captura real pontual e testes locais não cobrem todo o ciclo;
- CodeQL ou controle equivalente formalmente aceito, demais lanes de segurança,
  ZAP do candidato e receipt assinado com todas as fontes obrigatórias.

O contrato atual não define GO_CONDITIONED e não aceita waiver silencioso. Falta
de orçamento é uma restrição operacional registrada; não muda sozinha os
critérios do receipt. Não há mudança para promotionEligible=true nesta
preparação.

Em 22/09 às 16:58 UTC, o banco produtivo tinha 254 migrations concluídas e zero
pendentes, head 20260922121000_retention_personal_classes. API e quatro workers
responderam saudáveis, com fingerprint sha256:140bd065a03af211 e
TENANT_GUARD_MODE=enforce. Não é correto continuar tratando essas observações
como totalmente ausentes.

O painel serve 41105334 e API/workers/cardápio servem 7be9f5b2. O diff entre os
dois commits contém somente apps/web, explicando a permanência dos outros
artefatos. Serviços de cron e infraestrutura têm identidade própria no roster;
sucesso de deploy de cron não comprova execução de backup.

IFOOD_ENABLED=false, INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only foram
observados. A proposta comercial é manter integrações não certificadas fora do
lançamento. Isso não altera automaticamente o perfil full-capability nem remove
seu blocker formal.

O manifesto beta ainda define
PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false, enquanto a API observada
está true nesses três campos. Nenhuma flag produtiva foi desligada nem o perfil
formal foi ampliado nesta preparação; a divergência precisa de escopo revisado e
prova correspondente.

Pix e cartão continuam ativos. A compra real de cartão e os Pix consultados na
#305 são provas delimitadas; estorno sandbox HTTP 500 continua sem confirmação
externa. O restore já realizado conferiu 433 métricas no schema 251, sem iniciar
a aplicação; não deve ser apagado nem promovido a prova de recuperação integral
do schema 254.

A comparação dos 254 checksums aplicados encontrou 247 coincidências LF e sete
coincidências exatas com CRLF. As sete diferenças iniciais são exclusivamente
quebras de linha, sem divergência SQL inexplicada. Isso não inspeciona drift
físico de objetos no PostgreSQL.

Por isso, **merge aprovado não significa deploy aprovado**.

## Como regenerar

A catraca `check-program-truth.mjs` reprova quando `baseline_sha` fica mais de
`MAX_DRIFT` commits atrás do HEAD ou quando `generated_at` fica mais de
`MAX_AGE_DAYS` dias antes da data do commit julgado. Antes de abrir (ou
reexecutar o CI de) um PR que vai estourar um desses tetos, rode o projetor no
HEAD da branch e commite os três markdown junto com o source:

```bash
pnpm project:program-truth                      # reancora no HEAD
node scripts/project-program-truth.mjs --sha=<40 hex>   # num commit exato
node scripts/check-program-truth.mjs            # confere a saída
```

O projetor lê só o git e `program-truth.source.json`: `generated_at` é a data do
commit alvo, cada Δ é `git rev-list --count`, e `derived_digest` é recalculado
do conteúdo. Ele não decide GO, não promove capability e não inventa evidência —
para registrar uma prova nova ou mudar uma decisão, edite o source e reprojete;
a mudança aparece no diff do source. Duas execuções sobre o mesmo SHA produzem
bytes idênticos, e `--check` reprojeta no baseline declarado e reprova qualquer
edição manual dos três markdown.

## Como conferir

```bash
node scripts/check-program-truth.mjs
```

O gate é determinístico por commit e reprova reancoragem sem rederivação.
