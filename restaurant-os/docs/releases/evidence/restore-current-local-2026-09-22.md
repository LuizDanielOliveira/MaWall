# Backup atual restaurado em PostgreSQL local isolado

**VERIFIED em 22/09/2026.** O backup de produção concluído em
21/09/2026 às 06:16:32.791 UTC foi baixado de R2, decifrado e restaurado em um
cluster PostgreSQL 18.6 novo na estação do operador. Migrations, todas as
sentinelas e **433 métricas da fingerprint financeira** coincidiram exatamente
com o manifesto. Não foi aberto acesso ao banco de origem nem executada aplicação
sobre os dados restaurados.

| Medida                                           | Resultado                                    |
| ------------------------------------------------ | -------------------------------------------- |
| Backup ID                                        | `9e2f437e-d02e-44d1-8a60-317a84ee198c`       |
| SHA declarado pelo backup                        | `4a38744e651579be198919149e213fc952656f70`   |
| Migration restaurada                             | `20260919170000_a_volta_tem_tracado_proprio` |
| Motor de restore                                 | 22/09 06:01:08.349 → 06:03:24.560 UTC        |
| RPO medido                                       | 23,74 horas                                  |
| Restore + ANALYZE                                | 127,29 segundos                              |
| RTO medido pelo motor                            | 136,21 segundos                              |
| Janela local incluindo preparar cluster e limpar | 155,730 segundos                             |
| Dump claro / cifrado                             | 199.851.445 / 199.900.429 bytes              |
| Comparação financeira                            | 433 métricas; nenhuma divergência            |

O RTO acima mede download, decriptação, restauração e verificação pelo motor.
Não inclui tempo humano, download inicial do toolchain, decisão de desastre,
provisionamento de infraestrutura Railway ou troca da aplicação para outro banco.
Portanto, não equivale a tempo de recuperação integral do serviço em produção.

## Execução e isolamento

O projeto Railway foi identificado em leitura pelo ID
`e479532f-934b-48c4-a03b-e4fb52b685e2`, hoje denominado `Mawall Tecnology Sistems`,
ambiente `production`. A credencial existente veio do serviço
`db-backup-watchdog`; nenhum valor secreto foi impresso ou gravado em evidência.
Não foram criados tokens ou alteradas variáveis, serviços, jobs ou backups.

A primeira conferência fez 1 LIST, 1 GET de manifesto e 2 HEAD através do SDK S3.
O restore fez outro GET dos **mesmos bytes** do manifesto, 1 HEAD e 1 GET do único
ciphertext selecionado. A igualdade do hash do manifesto foi exigida entre as
duas fases. Não houve PUT, DELETE ou outra operação de escrita R2. O código de
orquestração recusava explicitamente operações fora desse escopo.

O SDK AWS já instalado no projeto foi usado apenas como transporte S3, conforme
a [documentação oficial R2](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/).
Guardas, checksums, `pg_restore --list`, banco vazio, transação única,
`ANALYZE`, snapshot de verificação e reconciliação vieram do motor existente
`services/db-backup/src/core.mjs` e de seu adapter PostgreSQL/age. A alternativa
nativa foi necessária porque o daemon Docker não respondeu; a tentativa de
iniciar o serviço existente foi recusada sem elevação de privilégio.

A chave age foi localizada depois da conferência rasa. Seu recipient derivado
coincidiu com o fingerprint do manifesto, e a decriptação efetivamente funcionou.
O arquivo original não foi alterado nem copiado para Railway. O resumo inicial
`privateKeyLocated=false` descreve a fase anterior, não a situação final.

O cluster novo aceitou conexões somente em `127.0.0.1`, porta efêmera 63981, com
SCRAM e senha local aleatória mantida em memória. O arquivo temporário necessário
ao `initdb` foi apagado imediatamente depois da inicialização. Essa senha existiu
somente no cluster descartável; não foi criada credencial externa.
Os diretórios de cluster e scratch receberam ACL exclusiva do usuário atual.
Nenhuma aplicação, worker, webhook ou integração foi iniciada; workers de
replicação lógica ficaram desativados.

O modo `drill` impediu alerta de incidente. Ao final, o motor removeu o scratch
com ciphertext e dump claro; a orquestração parou e removeu seu próprio cluster,
conferindo antes o marcador de ownership. Uma leitura independente posterior
confirmou os dois diretórios ausentes e zero listener na porta 63981. Nenhum
container ou banco preexistente foi removido.

## Evidências e bytes

| Arquivo                                           | SHA256 original                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `restore-current-local-2026-09-22.json`           | `4d6eac461d77af1b906e351ae46b39ef0ce92ec8e5089b4224df8ad8856d9703` |
| `restore-current-local-summary-2026-09-22.json`   | `3197fdd7c1aa793e5f9e5611051ef42dfcba574ddc770f5325bb37c64ca9733a` |
| `backup-current-manifest-2026-09-22.json`         | `8721fd85326e41cb08608a1c26cb36d44f0b18e3e60fae6ebf7e676cf786d5bf` |
| `backup-current-readonly-summary-2026-09-22.json` | `adef411abbb6879834a9f7dd06a932e97aad09b1d85b2dd29526ff9cf00894c3` |

Os scripts exatos executados estão em `restore-2026-09-22-reproduction/`, sem
runtime, banco, ciphertext, dump claro ou segredo. Seus hashes conferem com os
campos `runnerSha256` dos respectivos resumos. Eles foram executados a partir de
`.tmp/restore-drill-20260922/` na raiz do repositório e dependem desse caminho
relativo, do Node 22.23.2, dos binários indicados e do acesso existente do operador.
São registros auditáveis daquela execução, não um agendamento automático.
Uma repetição exige selecionar um backup atual, nomes novos para as saídas e uma
nova evidência; as saídas originais são recusadas se já existirem. Não altere
esses scripts preservados para simular uma repetição dos mesmos bytes.

A `.gitattributes` deste diretório preserva bytes somente dos artefatos de backup
e restore de 22/09. A prova PG18 sintética anterior permanece separada em
`restore-pg18-fixture-2026-09-22-pass.json` e não é usada como substituto deste
restore de dados atuais.

## Limites

Esta prova fecha a execução e a reconciliação local desse backup atual. Não
certifica smoke funcional da aplicação restaurada, recuperação de volume Railway,
tempo integral de recuperação do serviço, todas as políticas de retenção/locks,
attestation externa independente ou aprovação da release inteira. O frescor é
medido nos horários registrados; não permanece válido indefinidamente. O binding
formal ao candidato final e o restante das verificações de release são decisões
separadas, sem inventar receipt ou aprovação externa a partir destes arquivos.
