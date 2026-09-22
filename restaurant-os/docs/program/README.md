# Verdade do programa — ponto de entrada único

> Projeção conservadora do Git, gerada por `scripts/project-program-truth.mjs`.
> O Git decide o candidato; checks exact-SHA provam o código. O Control Plane v4
> não está disponível nem versionado nesta reancoragem.

```yaml
baseline_sha: d003aede3342b9c7dfcaf435aa4d9bd96933ad18
generated_at: 2026-09-22
p0_total: 26
p0_open: 26
```

| Fonte                                                               | Estado em 22/09/2026                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Candidato reancorado                                                | `d003aede3342b9c7dfcaf435aa4d9bd96933ad18`, `main`                                                                                                                                                                                                                                                                    |
| Control Plane v4                                                    | indisponível e não versionado; nenhuma contagem viva promovida                                                                                                                                                                                                                                                        |
| Pacote v3                                                           | externo, sem Git e parcial; `MANIFEST.sha256` cobre 105 de 1.422 arquivos                                                                                                                                                                                                                                             |
| Histórico: CI exact-main                                            | [run 33523702806](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702806) falhou; Chromium foi `skipped` (SHA `7bbdf62f`, Δ318)                                                                                                                                                                        |
| Histórico: segurança exact-main                                     | [run 33523702811](https://github.com/LuizDanielOliveira/MaWall/actions/runs/33523702811): somente Portable Semgrep comprovado; demais partes não comprovadas (SHA `7bbdf62f`, Δ318)                                                                                                                                   |
| Pagamento real: cartão e Pix observados na #305                     | A #305 registra uma compra real de cartão com identidade, recebedor, BRL e valor correspondentes, cobrança SETTLED, conta PAID e pedido liberado. Não homologa todos os emissores, 3DS, estornos ou chargebacks. (SHA `377b131f`, Δ75)                                                                                |
| Histórico: primeiro backup produtivo restaurado em PostgreSQL local | Restauração efetiva do backup selecionado, RTO do motor de 136,21 s e RPO observado de 23,74 h. Não inclui aplicação restaurada ou recuperação Railway. (SHA `ec5d8869`, Δ64)                                                                                                                                         |
| Histórico: estorno inicialmente sem confirmação externa             | Na primeira tentativa, a confirmação externa não existia e HTTP 500 não significava devolução. O resultado original permanece preservado; a retomada posterior com a mesma intenção/chave é uma prova separada abaixo. (SHA `79f462a7`, Δ62)                                                                          |
| Histórico 41105334: preflight oficial                               | Execução na branch main e SHA exato. Inventário stale, manifests e catálogo de variáveis divergentes; release:verify não foi certificado. (SHA `41105334`, Δ15)                                                                                                                                                       |
| Histórico 41105334: CI oficial                                      | Consulta gh run list no SHA congelado; indisponibilidade permanece explícita e sem alteração de cobrança. (SHA `41105334`, Δ15)                                                                                                                                                                                       |
| Histórico 41105334: frota e schema autenticados                     | Snapshot somente leitura, coletado após o candidato. Não é receipt de promoção nem prova financeira/recuperação; os SHAs reais de cada serviço estão preservados. (SHA `41105334`, Δ15)                                                                                                                               |
| Salão 3D: contratos locais anteriores ao merge                      | Build, lint, bundle, baseline de segurança e navegador local. Evidência registrada no SHA filho anterior ao merge, sem alegar execução completa no candidato final. (SHA `2099d983`, Δ16)                                                                                                                             |
| Histórico 41105334: manifestos e presença de três backups           | 1 LIST, 3 GETs de manifestos e 6 HEADs, sem download de dump ou restore nessa inspeção. Todos os backups eram anteriores às três migrations novas. A recuperação posterior de um deles até schema 254, com API isolada, está registrada separadamente. (SHA `41105334`, Δ15)                                          |
| Monitor sintético: recuperação e dois ciclos naturais               | SuperAdmin/MFA reativou somente o tenant interno. Dois tickets CASH_ON_DELIVERY cancelados foram conferidos em consulta READ ONLY. Há recibo técnico Discord, sem reconhecimento humano comprovado; não é prova do código d003aede. (SHA `7be9f5b2`, Δ21)                                                             |
| Estorno sandbox confirmado e recuperação do domínio local           | Mesma intenção/chave, sem nova cobrança. Serviços reais sobre PostgreSQL descartável recuperaram via GET do PSP uma fixture local de liquidação reconstruída; replay não duplicou reversão. Endpoint, worker e webhook produtivos e dinheiro real não foram certificados. (SHA `41105334`, Δ15)                       |
| Backup restaurado, upgrade 254 e leitura pela API isolada           | Backup de 22/09 restaurado localmente; aplicação exportada de 41105334, role SELECT_ONLY e integrações/jobs off. Cardápio com 4 categorias/8 itens reconciliados. RTO do motor 115,77 s e RPO 11,60 h; não é recuperação de infraestrutura, chaves, jobs ou validação da alteração de mapas. (SHA `41105334`, Δ15)    |
| Mapas e endereços: validação local antes do merge 311               | Provas coletadas nos commits de implementação e repetidas conforme correções: build/2861 contratos web/typecheck/lint finais após tokens. Mapbox real em prévias com API fictícia, claros/escuros e 390 px; sem afirmar rodada integral única no SHA do merge, aparelho físico ou nova cobrança. (SHA `a42b191d`, Δ2) |
| Novo candidato: merge 311                                           | O novo candidato incorpora mapas, precisão e as provas operacionais delimitadas. O histórico 411 permanece preservado; publicação e inventário serão conferidos separadamente. (SHA `d003aede`, Δ0)                                                                                                                   |
| Novo candidato: CI oficial                                          | Consulta gh run list no SHA exato confirmou três falhas de inicialização. Não foram convertidas em PASS nem substituídas silenciosamente pela validação local. (SHA `d003aede`, Δ0)                                                                                                                                   |
| Merge                                                               | `MERGED_WITH_LOCAL_VALIDATION` PR #311 incorporada em d003aede; candidato reancorado, sem promoção comercial ou CI aprovado                                                                                                                                                                                           |
| Lançamento público                                                  | `NO_GO`; `promotionEligible: false`                                                                                                                                                                                                                                                                                   |

Não existe fonte v4 local ou versionada que permita recalcular geração, eventos
ou evidências. O v3 encontrado fora do repositório continua ancorado em
`c1ccaabd`, hoje Δ532; seu manifesto verifica somente 105 entradas entre 1.422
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
histórico, não proteção ativa comprovada: a consulta de 22/09 anterior à #311
retornou protected=false e as PRs #304/#306/#307 não apresentavam status checks.
Nenhuma proteção foi alterada nesta reancoragem. O titular autorizou o merge
após informar que não reativará a assinatura do Actions por agora. Ausência de
checks não foi convertida em aprovação; a validação local e as provas externas
continuam separadas. A autorização de incorporar todas as correções resultou no
merge #311. Os três runs oficiais de d003aede terminaram em startup_failure. A
decisão mantém NO_GO e não altera os critérios de segurança ou promoção.

A projeção versionada ficará alguns commits à frente de `d003aede`. Isso é
esperado: um commit não pode conter o próprio SHA. O merge só pode ocorrer
depois de os checks repetirem no HEAD final e um receipt JIT vincular exatamente
esse SHA.

## P0

Das 26 capabilities P0, 26 continuam abertas nesta projeção conservadora. As
colunas de execução e de ledger abaixo são históricas: `ACCEPTED` em `c1ccaabd`,
hoje Δ532, não é aceitação do candidato.

<!-- p0-table:start -->

| Capability                | Estado no candidato | Gate | Execução histórica        | Último evento no ledger            | Parede declarada / próximo passo                                      |
| ------------------------- | ------------------- | ---- | ------------------------- | ---------------------------------- | --------------------------------------------------------------------- |
| `PGM-BOOT-001`            | UNPROVEN            | G-1  | READY                     | —                                  | Executar validator e reconciliar o HEAD                               |
| `PGM-LEDGER-001`          | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ582 | Popular ledger no SHA observado e validar referências                 |
| `PGM-DOC-HIERARCHY-001`   | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ582 | Produzir crosswalk e registro de supersessão                          |
| `PGM-EVIDENCE-001`        | UNPROVEN            | G-1  | READY                     | EVIDENCE_ADDED · `e12e55cd` · Δ582 | Validar exemplo e criar índice de evidências                          |
| `PGM-GIT-GOV-001`         | UNPROVEN            | G-1  | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `e12e55cd` · Δ582 | `BLK-GITHUB-GOV-001` caiu; falta gate-result same-SHA neste candidato |
| `PILOT-JOURNEY-001`       | UNPROVEN            | G2   | BLOCKED_DEPENDENCY        | —                                  | `BLK-DESIGN-PARTNERS-001` (a parede `BLK-BACKUP-001` caiu)            |
| `PAY-FINANCIAL-FLOOR-001` | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Reexecutar a regressão no candidato e anexar evidence same-tree       |
| `MNY-SEED-001`            | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Revalidar guards/cascatas no candidato                                |
| `PAY-DLV-SETTLE-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Revalidar concorrência e claim atômico                                |
| `INV-DLV-CLOSE-HOOK-001`  | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Revalidar fechamento canônico e hook                                  |
| `PAY-WALLET-001`          | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Revalidar settle/link/reversão concorrentes                           |
| `ORD-PUBLIC-CAS-001`      | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Revalidar CAS antes da materialização                                 |
| `INV-NEGATIVE-001`        | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Revalidar writers e saldo sob corrida                                 |
| `RBAC-STREET-001`         | UNPROVEN            | G0   | READY                     | ACCEPTED · `c1ccaabd` · Δ532       | Revalidar ceiling e matriz negativa                                   |
| `TEN-GUARD-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ532 | `BLK-TENANT-ENFORCE-001` caiu; falta prova same-SHA                   |
| `OPS-ALERT-001`           | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ532 | `BLK-ALERT-OWNER-001` caiu; falta prova same-SHA                      |
| `OPS-DLQ-001`             | UNPROVEN            | G1   | BLOCKED_AUTHORITY         | EVIDENCE_ADDED · `c1ccaabd` · Δ532 | `BLK-DLQ-AUTH-001` (aberto)                                           |
| `OPS-BACKUP-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ532 | `BLK-BACKUP-001` caiu; falta prova same-SHA                           |
| `REL-SHA-001`             | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ532 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                       |
| `REL-ROLLBACK-001`        | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ532 | `BLK-BACKUP-001` caiu; falta prova same-SHA                           |
| `CI-COVERAGE-001`         | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ532 | `BLK-GITHUB-GOV-001` caiu; falta prova same-SHA                       |
| `SEC-MAPBOX-001`          | UNPROVEN            | G1   | READY                     | GATE_EVALUATED · `c1ccaabd` · Δ532 | `BLK-MAPBOX-001` caiu; falta prova same-SHA                           |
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

- CI e segurança oficiais no candidato d003aede: três runs observados terminaram
  em startup_failure; GitHub Actions permanece indisponível por decisão do
  titular, sem waiver ou resultado verde fabricado;
- inventário formal atualizado após a publicação de d003aede, coerente com
  manifests, imagens, roster por serviço e perfil de lançamento; o snapshot
  histórico de 411 confirmou 13 serviços e schema produtivo, mas não prova a
  publicação do novo candidato nem rollback;
- reconhecimento humano do alerta e correção das divergências de identidade do
  watchdog após convergência da frota; a conta sintética já foi reativada e duas
  execuções naturais completas passaram, com recibo técnico de entrega ao
  Discord;
- recuperação completa: verificações profundas dos três backups distintos,
  recuperação da infraestrutura e chaves produtivas, retomada de jobs, rollback
  de artefato e RTO/RPO integrais; um backup já foi restaurado e atualizado para
  schema 254 com leitura HTTP da API isolada;
- cerimônia financeira em produção no escopo aprovado, incluindo 3DS, recusa,
  replay, conciliação, estorno com dinheiro real, chargeback controlado e
  jobs/DLQ; refund sandbox e recuperação local do domínio já foram confirmados,
  sem certificar endpoint/worker/webhook produtivos;
- CodeQL ou controle equivalente formalmente aceito, demais lanes de segurança,
  ZAP do candidato e receipt assinado com todas as fontes obrigatórias;
- política de armazenamento permanente dos resultados de geocoding conciliada
  com a conta/contrato Mapbox; a correção de precisão não ativou modalidade paga
  nem declarou essa licença comprovada.

O contrato atual não define GO_CONDITIONED e não aceita waiver silencioso. Falta
de orçamento é uma restrição operacional registrada; não muda sozinha os
critérios do receipt. publicGate=NO_GO e promotionEligible=false permanecem.

Histórico de 22/09 às 16:58 UTC, candidato 41105334: banco produtivo com 254
migrations concluídas e zero pendentes, head
20260922121000_retention_personal_classes. API e quatro workers estavam
saudáveis, fingerprint sha256:140bd065a03af211 e TENANT_GUARD_MODE=enforce. Essa
observação não é uma leitura do novo candidato.

No snapshot histórico de 41105334, o painel servia 41105334 e
API/workers/cardápio serviam 7be9f5b2; o diff só em apps/web explicava os demais
artefatos. A PR #311 muda API, painel e loja pública: sua publicação precisa de
nova leitura de identidade. Crons e infraestrutura conservam identidades
próprias; sucesso de deploy de cron não comprova execução de backup.

IFOOD_ENABLED=false, INTEGRATION_WRITES_ENABLED=false e AI_MODE=read-only foram
observados no snapshot histórico. A proposta comercial é manter integrações não
certificadas fora do lançamento. Isso não altera automaticamente o perfil
full-capability nem remove seu blocker formal. Nenhuma flag foi alterada nesta
reancoragem.

O manifesto beta define PUBLIC_DELIVERY/PUBLIC_ADDRESS_MAP/COURIER_LINK=false,
enquanto a API observada no snapshot histórico estava true nesses três campos.
Nenhuma flag produtiva foi desligada nem o perfil formal ampliado nesta
preparação; a divergência precisa de escopo revisado e prova correspondente.

Pix e cartão possuem as provas delimitadas da #305. O refund sandbox que antes
respondeu HTTP 500 foi retomado com a mesma intenção e chave: POST 201/approved
e GET refunded; o domínio financeiro local produziu uma reversão e saldo zero.
Não houve outra cobrança, dinheiro real, certificação do endpoint HTTP ou do
worker produtivo.

A recuperação anterior de 433 métricas no schema 251 permanece histórica. Uma
nova execução restaurou o backup de 22/09, preservou 439 indicadores no upgrade
251→254 e serviu o cardápio pela API exportada de 41105334. Restore 115,77 s,
upgrade 3,80 s e RPO 11,60 h descrevem apenas o ensaio local; não são RTO/RPO de
desastre Railway.

O trial interno do monitor foi reativado pelo SuperAdmin/MFA, até 21/12/2026. As
execuções naturais de 17:50 e 18:01 UTC passaram no código 7be9f5b2, incluindo
checkout, acompanhamento, cancelamento e heartbeat. Foram pedidos
CASH_ON_DELIVERY sem cobrança online; leitura humana do alerta continua sem
comprovação.

O domínio público Mapbox foi incluído e mapa/pino foram conferidos em produção
antes da #311. A #311 acrescenta números reais de casas, confirmação da entrada
e proteção contra respostas antigas, validados com Mapbox real em prévias
isoladas. Não certifica celular físico, precisão GPS ou uma nova transação
financeira.

A comparação histórica dos 254 checksums aplicados encontrou 247 coincidências
LF e sete coincidências exatas com CRLF. As diferenças iniciais eram
exclusivamente quebras de linha, sem divergência SQL inexplicada; não foi
inspeção de drift físico dos objetos PostgreSQL.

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
