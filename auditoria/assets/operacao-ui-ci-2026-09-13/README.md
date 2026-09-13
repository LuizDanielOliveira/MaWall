# Referências operacionais do CI e revisão visual

Fonte do artefato: `65df4d0fb2013c1954ae42a07ed635429274f44a`.
CI: [34770383932, tentativa 1](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34770383932).
Runtime SHA-256: `0fb2d6e4d88a719fd05a758f97605ca111355fd5cb7c6253c70ed611bfc3168a`.

Os **356 casos de qualidade e os oito shards passaram**. O run completo terminou com **falha no agregador estrutural**, pois o redesenho mudou 36 assinaturas. Não é um CI verde. A proposta temporária reproduziu essas 36 divergências antes da atualização e zero depois; preservou as outras 320 entradas, todos os metadados e todas as políticas e tolerâncias.

O agente root da tarefa revisou visualmente as **12 capturas** deste pacote: Pedidos, Cozinha e Bar, em 1024×768 e 1366×768, claro e escuro. Autorizou a aplicação exclusivamente das **36 referências** das três rotas, seis viewports por tema. Essa decisão está em [review.json](review.json). Não é uma aprovação de produção ou uma alegação de estudo com usuários.

O root já aplicou essas referências nos arquivos reais. [applied-baselines.json](applied-baselines.json) registra o escopo e os hashes aplicados; [real-baseline-replay.json](real-baseline-replay.json) registra o replay das 356 medições oficiais contra os arquivos reais, com zero falhas estruturais. Esse replay não é uma nova execução do navegador. Este pacote não inclui comando de aplicação automática.

## Evidências e identidades

- [proof.json](proof.json) é uma cópia **inalterada** da prova original. Seu status `SCOPED_LINUX_PROPOSAL_VERIFIED_PENDING_VISUAL_REVIEW` e seus caminhos temporários permanecem históricos; a decisão posterior está no arquivo de revisão separado.
- [windows-review/](windows-review/) preserva, byte a byte, os 12 PNGs, 12 resultados individuais, identidade, matriz, resumo, resultados consolidados, README e código do harness original. Os textos originais que dizem que a revisão estava pendente também foram preservados.
- As assinaturas oficiais foram medidas pelo **Chrome 152.0.7977.82 em Linux**. As imagens deste pacote mostram os mesmos bytes do artefato Linux renderizados pelo **Chrome 153.0.8010.36 em Windows**. **Não são PNGs do navegador Linux**; o CI não publicou seus PNGs.
- [copied-files.json](copied-files.json) vincula cada cópia ao caminho de origem, tamanho e hash. [manifest.json](manifest.json) cobre todos os arquivos do pacote, exceto o próprio manifesto.
- O manifesto GO e os 385 arquivos do runtime foram conferidos na preparação da proposta. O pacote guarda a prova e os fingerprints, sem incluir o runtime, downloads ou os 356 documentos brutos. O verificador deste pacote verifica integridade e coerência das evidências arquivadas; não repete a medição do navegador nem reconstrói o dist ausente.

## Limites da aprovação

As fixtures oficiais têm filas operacionais **vazias**, nos estados padrão e com painéis de opções fechados. As interações oficiais adicionais de Pedidos incluem criação e transição para delivery. As capturas de revisão usam movimento reduzido e aguardam fontes/imagens: não medem CLS inicial, desempenho de frames, comandos com dados reais, filas preenchidas ou periféricos.

O pacote operacional de `ba20f9f1` em [../operacao-ui-2026-09-13/](../operacao-ui-2026-09-13/) continua separado. O candidato final inclui também a correção da âncora do popover em `ba20f9f1a63b063b7f313b8db9787d07bb05ffd6`. O popover fechado não altera a referência aqui revisada; isso não estabelece equivalência visual geral entre fontes. **Um novo CI completo do candidato final com as referências aplicadas continua obrigatório e pendente nesta revisão.**

## Verificação

Execute com Node 22.23.1 na cópia do repositório:

```powershell
node auditoria/assets/operacao-ui-ci-2026-09-13/verify.mjs
```

O verificador confere todos os hashes/tamanhos, as 12 identidades e PNGs, a vinculação ao runtime e à prova original, o escopo de 36 entradas e a preservação das outras 320. Também confere `* -text` e simula as três configurações comuns de normalização do Git sem escrever objetos ou alterar o índice. Ele não aplica baselines e não declara o CI final concluído.

As capturas estão listadas na [matriz original](windows-review/README.md).
