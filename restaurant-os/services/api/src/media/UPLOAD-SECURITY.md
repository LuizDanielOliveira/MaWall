# Upload com tamanho assinado e quarentena

O emissor reserva uma intenção persistida antes de devolver um PUT de cinco minutos para `pending/<storageKey>`. `Content-Length`, `Content-Type` e `If-None-Match: *` participam da assinatura SigV4. O navegador fornece o comprimento do File/Blob; o JavaScript não deve tentar definir esse header. A resposta continua trazendo a chave final e a URL pública final para preservar o contrato do cliente.

A reserva por tenant usa lock consultivo transacional e inclui todas as filiais: no máximo 20 intenções e 100 MiB sem confirmação/limpeza. Rejeição e expiração não liberam a reserva antes de a limpeza terminar. Esse limite protege envios pendentes; não é uma quota comercial de todos os arquivos já confirmados.

## Confirmação e concorrência

1. Exigir intenção com tenant, filial, uso e chave correspondentes, ainda dentro da janela de 15 minutos.
2. Ler HEAD e no máximo 4096 bytes da versão identificada pelo ETag. Conferir limites do uso, extensão, MIME e assinatura do contêiner.
3. Bloquear a linha da intenção. Repetir a consulta de MediaAsset e conferir tamanho e tipo exatos reservados.
4. Copiar a versão inspecionada usando `CopySourceIfMatch` para a chave final; criar MediaAsset e marcar a confirmação na mesma transação PostgreSQL.

Confirmações concorrentes retornam o mesmo registro. Objetos publicados legados continuam sendo retornados sem exigir uma intenção nova. Falha de leitura inconclusiva não apaga o objeto. Conteúdo rejeitado fecha a intenção e tenta apagar a quarentena.

Não há transação distribuída entre R2 e PostgreSQL. Uma cópia pode se tornar pública depois da validação e antes do commit, ou sobreviver a uma falha no banco. O recibo da intenção permite a limpeza posterior. A cópia de confirmação mantém o lock de uma intenção durante a chamada remota; o adaptador limita conexão a 3 segundos, requisição a 5 segundos e duas tentativas. A transação própria tem timeout de 20 segundos; quando já existe uma transação ambiente, vale o timeout dessa transação.

## Limpeza e retenção

MediaUploadCleanupMonitor percorre até 50 intenções a cada cinco minutos, com jitter inicial. Após os 15 minutos de confirmação mais uma hora de tolerância, um lease de 60 segundos coordena processos. A mesma linha bloqueada pela confirmação decide se existe MediaAsset: havendo registro, preserva a chave publicada; sem registro, fecha definitivamente a confirmação e remove também a possível cópia órfã.

A quarentena confirmada permanece até essa janela, evitando que a exclusão imediata reabra um PUT ainda válido. Falha remota preserva recibo e capacidade reservada; outro ciclo repete após expirar o lease. Recibos limpos são revistos diariamente e removidos somente após sete dias da criação, sem lease ativo. O catálogo de retenção aplica a mesma condição. Não se faz varredura arbitrária nem exclusão dos MediaAssets confirmados.

Um PUT aceito antes do vencimento pode terminar tarde. A revisão diária é uma mitigação; uma regra de lifecycle no prefixo `pending/` é o respaldo independente após a remoção do recibo. Falhas no coletor geram o evento estruturado `media_upload_cleanup`, com contagens scanned/cleaned/failures/pruned e sem chave, URL assinada, conteúdo ou credenciais. Investigar failures > 0 e intenções vencidas cuja limpeza não avança; a instalação de alertas externos exige configurar o destino real.

## Implantação e homologação externa

1. Aplicar `20261013190000_media_upload_intents`. A mudança é aditiva, sem backfill ou exclusão de mídia.
2. Publicar o Worker com recusa de `pending/`; manter desativados o endpoint público `r2.dev` e os domínios públicos diretamente no bucket. Só o Worker deve expor leitura pública. Um bucket público contorna a quarentena.
3. Configurar lifecycle de expiração depois de **1 dia**, restrito a **`pending/`**. Não incluir `tenants/`, backups nem outros buckets. Registrar a regra aplicada e verificar sua execução no ambiente de homologação.
4. Substituir todos os emissores de URL antigos e aguardar cinco minutos desde a última emissão antiga. Uploads legados ainda não confirmados não possuem intenção e precisam ser reenviados. Objetos confirmados permanecem disponíveis. Réplicas antigas podem continuar emitindo PUTs sem tamanho assinado e fora da quarentena; uma implantação mista não fecha o problema.
5. Em bucket de homologação autorizado, enviar um arquivo pequeno válido usando a URL, com comprimento exato. Repetir com comprimento diferente, ausente/chunked quando o cliente permitir, MIME diferente e segundo PUT na mesma chave. Esperar rejeição das alterações, confirmar por HEAD que o objeto autorizado não cresceu e registrar status/request IDs sem salvar URLs assinadas.
6. Provar GET/HEAD/OPTIONS 404 e `no-store` em `pending/`, inclusive pelos caminhos públicos alternativos; confirmar a promoção de um PNG/MP4 válido e a recusa de conteúdo inválido. Provar limpeza após expiração, falha e recuperação do coletor, preservando um MediaAsset confirmado.

Os testes locais de SigV4 demonstram que mudar o comprimento muda a assinatura; os testes PostgreSQL demonstram reserva, isolamento e coordenação. Miniflare/workerd demonstra a regra pública do Worker, sem testar a autenticação S3 do R2. A rejeição de Content-Length adulterado **não foi homologada contra R2 real** nesta implementação. Nenhuma configuração Cloudflare foi alterada.

Rollback de binários antigos reabre o fluxo antigo e exige suspender emissão de novos uploads até restaurar esta versão. Não remover a tabela enquanto houver intenções não limpas. Objetos abandonados antes deste protocolo não têm recibos; inventário e limpeza legada precisam de uma operação separada e revisável, com confronto contra MediaAsset, sem exclusão em massa por suposição.

## Referências primárias

- [Cloudflare: URLs pré-assinadas e headers assinados](https://developers.cloudflare.com/r2/api/s3/presigned-urls/).
- [Cloudflare: compatibilidade S3, incluindo condições de PUT e CopyObject](https://developers.cloudflare.com/r2/api/s3/api/).
- [AWS: cálculo da assinatura de URL SigV4](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-query-string-auth.html).
- [Cloudflare: lifecycle dos objetos](https://developers.cloudflare.com/r2/buckets/object-lifecycles/).

A documentação Cloudflare consultada descreve SigV4 e condições, mas não fornece uma prova específica da instalação para Content-Length; esse ponto permanece no roteiro externo acima.
