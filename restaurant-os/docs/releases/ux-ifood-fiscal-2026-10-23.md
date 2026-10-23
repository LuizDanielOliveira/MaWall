# Interface iFood e Fiscal — comportamento e evidências

Data das provas dirigidas: 23/10/2026. Branch de implementação: `codex/ux-ifood-fiscal-20261023`.

A revisão organiza as tarefas do gestor e melhora a leitura dos estados operacionais. Parte da entrega funcional integrada pela [PR #467](https://github.com/LuizDanielOliveira/MaWall/pull/467), na `main` em `48f7027b`. A atestação funcional anterior não cobre as alterações posteriores: cada entrega requer seu próprio recibo vinculado ao SHA validado. As provas de interface descritas aqui não equivalem a publicação.

## Comportamento implementado

No iFood, a loja selecionada e seu estado orientam a primeira leitura. Loja, Cardápio, Avaliações, Conexão e permissões e Diagnóstico dão acesso às operações existentes. Cabeçalhos repetidos foram reduzidos; alertas essenciais permanecem visíveis e detalhes técnicos podem ser expandidos. Avaliações separa filtros de data e consulta por identificador, com campos legíveis. Merchant apresenta detalhes em menos colunas e formata a data de cadastro. O resolvedor destaca operação e produto ou complemento, preservando identidade, protocolo, evidência e decisão.

A navegação mantém o caminho legado e o hub condicionado à habilitação existente. Foi corrigido um defeito real: um `operationId` persistente reabria a loja após um link inválido ou a ação Voltar. A seleção agora respeita o retorno à lista; o cenário legado com duas lojas permanece disponível. A regressão falhou no código anterior e passou após a correção, acompanhada de **32 testes de configuração aprovados**.

O novo desenho não exige ativar `INTEGRATION_HUB_V2_ENABLED`. Com essa flag desligada, o guia de tarefas e os estilos novos permanecem no caminho legado, com atalhos para as seções. A flag controla a navegação por abas e URLs por conexão/área; seu padrão é `false` e sua decisão é persistida por tenant, não lida de uma variável Railway homônima. Esta revisão não alterou a decisão de nenhum tenant. O painel fiscal é independente dessa flag.

No fiscal, o resumo mostra filial, ambiente, estado e próxima ação. Cadastro pronto oferece revisão e teste sem indicar emissão ligada. As etapas Empresa e códigos, Credenciais e Conferência e ativação preservam formulários e rascunhos ao navegar. Documentos e numeração mantêm ações próprias. A composição adapta-se a desktop e tablet, com foco visível, claro/escuro e conteúdo presente sem revelação ao rolar. Avisos tributários aparecem completos; homologação continua identificada como teste sem valor fiscal.

## Contratos preservados

- Permissões, grants por módulo, MFA, confirmações e restrição móvel permanecem vigentes. Conexão ativa não significa módulo autorizado ou homologado.
- Estados e bloqueios continuam definidos pelo servidor. Usuários somente leitura não recebem controles de gravação; pendências impedem ativação fiscal.
- Publicações parciais, enfileiradas ou incertas não são apresentadas como concluídas. A interface não repete comandos nem resolve incertezas automaticamente.
- A decisão de preço local continua permitida conforme a autorização existente. Ausência de escritas em um ensaio não significa desativação de todas as operações da interface.

## Validação anterior e proveniência

Fonte congelada: `e777b2da9fe8867198898290fedf6d04454c1f27`, com código da aplicação equivalente a `cd2653ac`. Build: `7ac23d8d38d61f46692e9f5f42d73e0659f5fe36d845f6e2abb649c5cf3f7a9f`. As provas dirigidas de `ux-proof-20261023` terminaram em 23/10 entre 05:44 e 05:47 UTC, com integridade dos snapshots preservada.

A primeira matriz completa executou os 370 casos sem falhas individuais, mas seu agregado reprovou 12 diferenças estruturais em `/app/integrations`. A revisão independente das 12 capturas confirmou o novo texto e a lista Loja, Cardápio e Avaliações, sem cortes ou perda dos botões. O commit `355e7cedf20aa7c8a49df474d9e774c816ec9048` atualiza somente essas seis entradas por tema; as outras 179 entradas de cada tema, os limites e a política permanecem intactos. O código da aplicação e o build continuam idênticos. A rodada inicial reprovada foi preservada e não é tratada como aprovação final.

| Verificação                            | Resultado e limite                                                                                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navegador iFood                        | **6/6 PASS, 62 capturas**; navegação, consulta, seleção e caminho legado. Zero escritas API nessa fixture.                                                                                                                    |
| Resolução de catálogo                  | **6/6 PASS, 26 capturas**; inclui MFA, repetição idempotente e conflito de atualização. **28 escritas sintéticas** na API simulada, sem escrita no parceiro.                                                                  |
| Navegador fiscal                       | **24/24 PASS, 84 capturas**; estados, permissões, navegação e aviso completo de 2027. Zero mutações fiscais.                                                                                                                  |
| Verificação dirigida da central        | **6 claro + 6 escuro PASS**; contraste, gradientes, canonicalização e limites de requisições. Comparação visual com baseline **SKIPPED**, por ser auditoria de rota; arquivos de baseline inalterados.                        |
| Regressões específicas                 | **32 testes de configuração, 14 de preços e 19 contratos de design PASS**; reprodução da falha de seleção antes da correção e aprovação posterior.                                                                            |
| Testes anteriores da implementação     | **71 iFood e 79 fiscais PASS**, executados antes da fonte congelada final; preservados como evidência dirigida, sem atribuir-lhes execução em `e777b2da`.                                                                     |
| Matriz geral de navegador, 370 casos   | **370/370 PASS**, agregado aprovado em 23/10 às 06:34 UTC; 185 casos por tema, comparação estrutural com baseline verificada, nenhuma falha e snapshots íntegros. Fonte `355e7ced`, execução `ux-baseline-verified-20261023`. |
| Gate integral de 53 etapas e segurança | Atestação separada, por SHA. Seu resultado deve ser conferido no recibo da entrega; não é inferido dos ensaios dirigidos nem da atestação da PR #467.                                                                         |

Os três ensaios dirigidos de iFood, resolução de catálogo e fiscal usaram respostas sintéticas e registraram **zero requisições externas**. Escritas simuladas validam a interação, não a persistência, autorização ou auditoria real do backend. As capturas comprovam o escopo observado, não funcionamento no Safari físico.

Referência para essa rodada anterior e sua proveniência: [recibo de interface anterior às correções finais](evidence/ux/20261023-ifood-fiscal.json). Os relatórios locais estão em `artifacts/fiscal-completion-20261021/{ifood,catalog,fiscal}-browser-ux-proof-20261023/evidence/run/report.json`; cada execução tem `execution.json` com `integrity=true`. As verificações claro/escuro estão em `scoped-verify-{light,dark}-ux-proof-20261023`: `visualBaseline.mode=skipped`, com hashes de baseline iguais antes e depois. Isso comprova preservação dos arquivos, não comparação visual completa. A regressão de seleção está documentada nos logs `ux-ifood-selection-before-fix.log`, `ux-ifood-selection-after-fix.log` e `ux-ifood-selection-focused.log`.

## Correções encontradas pela validação integral

O gate de `17ebf13c0e9c10122aea9665bef38b42e5daf0de` reprovou a etapa 37: **5.399 de 5.403 testes de frontend passaram e quatro falharam**. A execução foi interrompida quando já havia alcançado a etapa 47, sem emissão de atestação PASS. O log `gate-ux-17ebf13c.log` e o recibo `gate-ux-17ebf13c-interruption.json` permanecem em `artifacts/fiscal-completion-20261021/`. Os resultados de navegador anteriores não substituem essa falha.

As quatro falhas foram corrigidas em `fcdcaef6892b422ce5254c611c678f6a365442b3`:

- Dois contratos de avaliações selecionavam trechos incorretos do arquivo de traduções após a introdução dos novos cartões. Agora carregam os objetos reais por caminho exato, preservando as exigências de fila, HTTP 409, resposta existente e interpolação do total. **13/13 testes passaram**; as traduções do produto não foram alteradas.
- A regra fiscal com `:is()` ultrapassava o orçamento de seletores. A expansão para dez seletores de classe explícitos restaura a contagem de **173 para 172**, mantendo o teto original. **81/81 testes dirigidos passaram**. A comparação de estilos computados cobriu oito combinações de tema, movimento e largura, com 62 elementos por combinação e **zero diferenças**.
- Havia uma regressão real na central completa: com conexão selecionada, o aviso de autorização aparecia depois dos indicadores. As condições de renderização agora mantêm um único aviso antes dos indicadores e preservam a composição compacta MRC. O teste com os componentes React reais reproduziu o defeito em dois dos oito cenários antes da correção; os oito passaram depois, nos dois idiomas. O conjunto dirigido passou **30/30**, incluindo contratos e navegação. Não houve alteração de permissões ou handlers.

A revisão independente do componente, de seu teste de render e dos seletores CSS não encontrou outros defeitos acionáveis. Seus limites estão registrados em `ux-corrections-code-review-20261023.md`. A inspeção das capturas adicionais foi feita pelo autor do ajuste/probe, não é apresentada como segunda revisão independente.

Foi gerado um novo build para `fcdcaef6`, hash `ff895f3e515e7865e75a8aa152c822fe44cad1cf298d0a79c618a502ddca8c47`. A execução `ux-final-fcdcaef6-20261023` aprovou **10/10 cenários iFood, 6/6 de catálogo e 24/24 fiscais**, com snapshots íntegros. Os quatro cenários adicionais conferem a posição visual do aviso e sua expansão por teclado na central completa, em claro/escuro, e a restrição móvel existente. As respostas continuam sintéticas; nenhuma escrita chegou a parceiro ou produção.

A nova matriz completa aprovou **370/370 casos**, 185 por tema, com comparação de baseline verificada, nenhuma falha e integridade preservada. O agregado terminou às **07:43:27 UTC de 23/10/2026**, saída zero, sobre a fonte `fcdcaef6892b422ce5254c611c678f6a365442b3`. Não houve nova atualização de referências visuais nessa rodada. O [recibo final de interface](evidence/ux/20261023-ifood-fiscal-final.json) consolida essa matriz, os 40 cenários dirigidos e os hashes das provas das correções. A aprovação histórica de `355e7ced` permanece separada e não é atribuída ao código corrigido.

A atestação integral do repositório e de segurança continua sendo uma prova separada por SHA, registrada pelo `gate:attest`. O recibo de interface não declara esse gate aprovado, nem transforma o gate interrompido de `17ebf13c` em aprovação.

## Limites externos e trabalho futuro

**Sem deploy, emissão fiscal, alteração de flags ou concessão de autorizações.** Permanecem necessárias configuração e homologação fiscal real, validação iFood com aplicativo e loja autorizados, conferência produtiva após publicação e testes físicos de Safari, impressoras e terminais.

**As regras tributárias de 2027 não foram implementadas nesta revisão.** A matriz atual cobre até 31/12/2026; emissões a partir de 01/01/2027 permanecem bloqueadas até atualização e validação do motor. Preencher o cadastro ou alterar uma flag não remove esse limite. Referências: [vigência fiscal](fiscal-rtc-vigencia-2026-10-21.md) e [entrega funcional iFood](ifood-modulos-entrega-2026-10-21.md).
