# Plano executável de recuperação isolada — 23/09/2026

**Preparado; não executado na Railway.** Não altera o plano Hobby, os volumes,
as variáveis ou o tráfego de produção. Recursos adicionais só podem ser criados
depois da aprovação do custo e da capacidade pelo titular. O escopo autorizado
nesta rodada não inclui a interrupção do serviço nem restauração sobre produção.

**Ainda não está pronto para aprovação de gasto.** Há dois pré-requisitos
técnicos sem prova: (1) um canal suportado para recuperar e executar a imagem
Railway original por digest; (2) bloqueio de saída externo verificável para os
serviços restaurados no Hobby. Foram lidos digests, não credenciais de registry
nem uma API de exportação de imagem; tampouco foi demonstrada uma política de
egress adequada ao plano. Não criar o ambiente para descobrir essas limitações
depois. Aprovar o orçamento, sozinho, não torna o ensaio executável.

## Origem e destino

Origem: projeto `e479532f-934b-48c4-a03b-e4fb52b685e2`, ambiente produtivo
`462e1f50-6a07-4673-8e63-d3251d91eb78`. O
[inventário autenticado](railway-inventory-close-five-2026-09-23.json) contém
os IDs dos serviços, deployment atual/anterior, configuração e volumes. Os
[digests de imagem observados](recovery-cloud-source-plan-2026-09-23-v2.json)
cobrem os 13 serviços da Railway, incluindo PostgreSQL e Redis. São metadados
da plataforma; ainda não provam que a imagem possa ser recuperada e executada.

Destino proposto: novo ambiente **`recovery-drill-20260923`**, sem domínio
comercial, sem cron de produção e sem vínculo a volumes existentes. Não usar
o volume retido `fb3de47d-ff31-4bad-8906-c2912a402935`: seu conteúdo e finalidade
não foram certificados. Preservá-lo até decisão específica do dono.

Backup selecionado: `b753ce24-30ee-40da-bc41-1ef37e1f4c01`, concluído em
23/09/2026 às 06:20:12 UTC, schema 256. Ciphertext 207.802.015 bytes; SHA-256
`faf133795a70644fbf834d1f2cea4d07c815572cfc6a4b36fe8d02f998b126de`.
O [recibo de leitura](recovery-backups-readonly-2026-09-23T19-05-19-667Z.json)
contém chave do objeto, fingerprint financeiro e demais identidades.

## Proposta de orçamento a conferir antes da execução

Envelope proposto: **até 120 minutos**, 8 GB de RAM e 4 vCPU agregados entre os
serviços temporários, volumes novos de 5 GB PostgreSQL + 1 GB Redis + 1 GB Kafka,
e até 1 GB de egress. Pelas [tarifas oficiais consultadas em 23/09/2026](https://docs.railway.com/pricing/plans),
isso projeta cerca de **US$ 0,50**: memória US$ 0,222 + CPU US$ 0,222 + volumes
US$ 0,003 + egress US$ 0,05. Proposta de teto: **US$ 1,00**, sem mudança de plano.

É uma estimativa condicional, não uma cotação nem limite já configurado. O
executor deve conseguir aplicar os limites por serviço e encerrar em 120
minutos; se não conseguir, ou precisar exceder algum recurso, deve parar antes
de criar o ambiente. O valor não inclui eventual custo de um cofre externo.
Nenhum gasto novo foi autorizado ou efetuado por este plano.

## Sequência e critérios de parada

1. Congelar o SHA final e recolher novo inventário. Confirmar acesso às imagens
   atuais e anteriores por digest. **Parar** se o registry não oferecer a imagem
   original; um rebuild local não pode ser rotulado como restauração da imagem.
2. Antes de criar o ambiente, apresentar estimativa da Railway para PostgreSQL
   18, Redis, Redpanda, API, três workers, consumidor Kafka e painel/cardápio.
   Registrar região, limites e tempo máximo do ensaio. **Parar** se exigir Pro,
   expansão do banco produtivo, ou não houver orçamento aprovado.
3. Criar destinos privados com credenciais novas. A origem R2 deve ser somente
   leitura e restrita ao objeto selecionado. A identidade age entra apenas no
   executor de restore, com acesso temporário; nunca no navegador ou em `VITE_*`.
   Segredos da aplicação devem vir do cofre de recuperação, com inventário de
   nomes/versões e confirmação de acesso; não do dump nem de logs. A recuperação
   desse cofre ainda precisa de prova independente.
4. Aplicar bloqueio de saída de rede **antes** de iniciar imagens com dados
   reais. Permitir apenas PostgreSQL, Redis e Kafka do ensaio e a leitura R2 do
   executor. Desabilitar schedulers, pagamentos, mensagens, integrações e relay
   externo. **Parar** se a plataforma não permitir verificar esse isolamento.
5. Restaurar para volume novo; verificar hashes, schema/head/checksums das 256
   migrations, sentinelas e 444 métricas financeiras. Nunca executar `pg_restore`
   contra o endereço produtivo. Iniciar API e workers das imagens registradas;
   registrar readiness, identidade, Redis persistente e consumidor Kafka.
6. Usar apenas tráfego do ensaio. Criar um registro canário descartável e uma
   mensagem com identificador exclusivo, verificar consumo uma vez, checkpoint,
   reconexão e ausência de saída externa. Nenhuma cobrança ou notificação real
   deve ocorrer. Se os dados Redis/Kafka originais não tiverem artefatos de
   recuperação verificáveis, registrar essa lacuna; mensagens sintéticas não
   substituem sua restauração.
7. No **roteador do ambiente de ensaio**, alternar imagem atual → anterior →
   atual, mantendo dados e comprovando readiness, rastreamento e idempotência
   em cada fase. Validar a janela de compatibilidade antes de trocar imagens;
   não executar rollback de schema como parte do rollback de artefato.
   A operação de rollback da Railway também restaura variáveis customizadas:
   confrontar nomes/versões e manter credenciais exclusivas e bloqueios de saída
   do ensaio antes de iniciar a imagem anterior. Não usar o botão de rollback
   de um serviço produtivo como atalho para esta prova isolada.
8. Medir desde a declaração do desastre até a compra canária recuperada no
   ambiente isolado. Reportar separadamente provisionamento, restore, segredos,
   filas, inicialização, rota, smoke e limpeza. RPO deve refletir o ponto de
   captura do backup e também os dados das filas, quando recuperados. Um ensaio
   cloud isolado ainda não comprova failover do tráfego comercial.
9. Ao falhar qualquer fase, parar consumidores, fechar a rota exclusiva do
   ensaio, preservar logs sanitizados, e remover **somente** recursos cujos IDs
   constem do recibo de criação do ensaio. Revogar credenciais temporárias e
   conferir que IDs/domínios/volumes produtivos permanecem iguais ao inventário.

## O que mantém esta frente aberta

- Não houve provisionamento cloud, recuperação de volume, troca de rota nem
  execução de imagens Railway nesta rodada.
- O restore local prova a legibilidade do backup e o comportamento dos
  processos exercitados. Seu tempo não é o RTO de desastre na Railway.
- Apenas um dos três backups mais recentes tem schema 256; os anteriores têm
  254 e 251. Com o cron diário `15 6 * * *`, a primeira possibilidade de três
  dias consecutivos no schema 256 é **25/09/2026 após a conclusão do backup**,
  se as próximas execuções passarem e o schema permanecer igual. Não acelerar
  ou disparar backups manualmente para fabricar essa evidência.
- O log prova `backup_committed` para o backup selecionado. O horário coincide
  com a janela do cron, mas o manifesto/log não identifica independentemente
  se o disparo foi automático; isso permanece uma limitação explícita.

Referências operacionais consultadas: [cron Railway](https://docs.railway.com/cron-jobs)
e [ações de deployment](https://docs.railway.com/deployments/deployment-actions). Um cron
deve terminar e liberar recursos; uma execução anterior ainda ativa pode impedir
a seguinte. A existência de um deployment antigo não assegura que a imagem
continue recuperável.
