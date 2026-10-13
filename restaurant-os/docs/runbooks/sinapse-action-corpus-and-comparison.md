# Ensaio de ações e comparação de pratos

EVO36/EVO40: implementação local sobre a base `d257526894e2c066858a0f19badd354ea94e02d3`. Não habilita autonomia, não publica capacidade e não chama provedor pago.

## Fluxo operacional

`compare_dishes` aceita duas ou três receitas alternativas. Cada receita passa por `draftCreateDish`, o mesmo motor do cadastro assistido; as cinco consultas de catálogo/insumos/configuração são executadas uma vez em uma transação Repeatable Read e compartilhadas pelas alternativas. O cartão tem `status=PREVIEW`, `id=preview:...` e nenhuma linha em `AiChatAction`. Não há produto, receita, categoria ou movimento de estoque criado durante a comparação.

O servidor calcula custo por porção, CMV e contribuição parcial dos insumos (preço menos custo da receita). Essa contribuição não inclui despesas, impostos ou canais e não é lucro líquido. Custo desconhecido produz campos nulos e aviso; unidades incompatíveis exigem esclarecimento. A quantidade de porções indica o limite do estoque observado, não reserva estoque. A mesma distinção entre custo completo e parcial agora vale para os cartões normais de prato.

`POST /api/assistant/chat/dish-comparisons/select` recebe `{snapshotToken, indice}` e `Idempotency-Key`. Exige `report.view`, `product.view`, `inventory.view`, `product.manage` e `inventory.manage`. A escolha recalcula a variante, grava somente o rascunho `PROPOSED` na conversa original e devolve o cartão normal. A interface acrescenta esse cartão ao turno; cadastrar ainda depende do botão de confirmação separado. A rota existente de confirmação recusa identificadores PREVIEW.

## Integridade, concorrência e autorização

- Token HMAC-SHA256 com domínio próprio e chave de acesso JWT da instalação, limite de 32 KiB e validade de dez minutos; troca dessa chave invalida tokens. Conteúdo é assinado, não criptografado: inclui as receitas declaradas, contexto e hashes, sem o catálogo completo. Não enviar o token ao provedor, telemetria ou suporte.
- Vinculado a usuário, tenant, filial, conversa e conjunto de permissões. Na escolha, a conversa é relida por proprietário/escopo e suas permissões exigidas são conferidas. Nunca aceitar IDs/contexto substituídos pelo cliente.
- Escolha e confirmação releem o snapshot e recusam alterações de custo, estoque, nomes/configuração ou permissões com 409. O hash é conservador: uma mudança em outro item do catálogo também pode exigir nova comparação.
- Insumos referenciados (máximo 120) são travados em ordem por ID com `FOR SHARE` até o commit do kernel HTTP. A prova PostgreSQL usa outra conexão e `lock_timeout` para demonstrar que a mudança de custo não atravessa a confirmação. Os demais dados do catálogo/configuração são observados e revalidados; não se promete imutabilidade de todo o catálogo até o commit.
- A confirmação trava primeiro `AiChatAction` e só então lê seu estado. Confirmações concorrentes encontram o mesmo resultado executado, sem interpretar a própria criação como mudança externa.
- `ChatActionAccessGuard` verifica proprietário e permissões antes do interceptor de idempotência. Isso também protege a resposta guardada de uma chave já concluída após revogação de leitura. As verificações do serviço permanecem como segunda barreira.
- Drafts novos de alteração de produto/settings guardam os valores anteriores dos campos alterados. A confirmação trava a origem e exige que esses valores permaneçam iguais. Drafts históricos sem `previousValues` mantêm o contrato anterior; não foram reescritos retroativamente.
- Ler/preparar settings não executa `ensureBranchSettings`: se ainda não existem, a IA informa a ausência e pede configuração pela tela. Somente o serviço oficial de confirmação efetua alterações.

Não chamar `confirm` fora do kernel transacional HTTP para aplicar efeitos. O kernel mantém recibo, status, serviços oficiais e efeitos na mesma unidade de trabalho; os testes unitários isolados não substituem essa condição.

## Orçamentos

Entrada total de comparação: 20 KB; até 40 insumos por variante. Snapshot completo: até 2.000 produtos, 500 categorias, 100 praças e 3.000 insumos; consulta uma linha adicional para detectar excesso, sem aprovar um catálogo truncado. Acima do orçamento o servidor recusa explicitamente. A transação de captura tem teto de quinze segundos; o orçamento geral da ferramenta continua oito segundos. Não há estimativa de ganho de vendas ou de desempenho de produção.

## Corpus e reprodução

O corpus versionado está em `services/api/src/core-ai/evals/fixtures/chat-actions-v1.json`. Contém entradas e expectativas explícitas para criação, alteração e settings: centavos, conversão de unidade, nomes ambíguos, custos ausentes, estoque insuficiente, preço ausente e campo fora do catálogo. A rubrica separa cálculo, completude, esclarecimento, efeito e recusa indevida.

`test/sinapse-chat-actions.e2e-spec.ts` usa AppModule, guards, kernel HTTP, serviços oficiais e PostgreSQL descartável. Inclui falha no meio da escrita e rollback, cancelamento/expiração, proprietário, permissão revogada, resposta perdida retomada pela mesma chave, concorrência, origem alterada, comparação sem escrita, proteção de custo por duas conexões e replay sem acesso indevido. Para executar, forneça somente a URL de um PostgreSQL de teste autorizado ao runner:

```powershell
pnpm --dir services/api test:e2e --runInBand --runTestsByPath test/sinapse-chat-actions.e2e-spec.ts
```

O runner cria/migra/remove seu próprio banco descartável. Nunca usar URL de produção. O ensaio registra `artifacts/agency-evolution/ia/actions-corpus.json`, com denominador, falhas e durações por caso, além do relatório Jest. p50/p95 são de preparação local sobre fixtures pequenas, não latência de modelo, navegador, produção ou estudo com operador. A avaliação com modelo real, teto de custo e rede controlada permanece uma etapa posterior autorizada. Repetições devem conservar a saída anterior em outro arquivo; não excluir falhas para melhorar uma taxa.

Resultados verificáveis e limites atuais: `artifacts/agency-evolution/ia/actions-implementation.json`. A integração visual e as provas do navegador têm recibo próprio produzido pela frente UX.
