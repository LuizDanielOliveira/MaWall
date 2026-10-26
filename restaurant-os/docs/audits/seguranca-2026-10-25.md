# Segurança do MaWall em 25 de outubro de 2026

Este relatório preserva a fase de implementação e retestes anterior à revisão para commit e PR. Os complementos encontrados nessa revisão, o escopo dos commits e o critério de merge estão em [revisao-pre-merge-seguranca-2026-10-25.md](revisao-pre-merge-seguranca-2026-10-25.md). Os resultados históricos abaixo não substituem a atestação integral do commit final.

As correções locais reduzem riscos concretos de acesso do servidor à rede interna, esgotamento de memória, prolongamento de credenciais provisórias e restauração de sessão após logout. As auditorias atuais de dependências passaram de 17 ocorrências para zero no monorepo e de quatro para zero no pacote separado de build do macOS. Esses resultados são da árvore local; não certificam a produção nem significam ausência de outras vulnerabilidades.

Base: `86339bafdb813ed5f08fae931a0186216dd61031`. Branch: `codex/security-hardening-20261025`. As correções anteriores da restauração foram preservadas. Não houve commit, push, merge, deploy ou alteração de credenciais de produção.

## Correções no servidor

| Superfície | Problema comprovado | Comportamento corrigido |
| --- | --- | --- |
| Fotos do catálogo | URL controlada por operador era baixada sem política de destino público, com redirecionamentos e limite verificado somente depois da leitura completa | HTTPS público na porta 443, validação de todos os endereços DNS, endereço fixado na conexão, certificado para o hostname original, sem redirecionamento e limite durante a leitura |
| Conciliação financeira | Timeout de 20 segundos terminava nos cabeçalhos e o corpo podia continuar crescendo ou travar | Prazo total incluindo DNS, conexão e corpo; teto de 20 MB; descompressão limitada já existente preservada |
| Notificações push | Endpoint arbitrário era enviado ao cliente HTTPS sem validação de rede, timeout ou teto de resposta | Validação ao cadastrar e novamente ao entregar, inclusive registros antigos; prazo de 10 segundos, resposta de até 64 KB e remoção de assinaturas 404/410 preservada |
| Credencial provisória | Sessão obtida antes das 72 horas podia continuar sendo renovada depois do vencimento | Vencimento validado na consulta autoritativa de usuário e sob o lock antes de emitir tokens |

O transporte comum está em `services/api/src/security/public-https-download.ts`. Ele reutiliza a política de endereços privados/reservados dos webhooks, preserva a verificação TLS e rejeita credenciais na URL, fragmentos, destinos privados e respostas comprimidas não solicitadas. O prazo inclui resolução DNS, TCP, TLS, cabeçalhos e todos os chunks; falhas destroem a conexão e descartam o conteúdo acumulado. Erros não incluem URL assinada, query, corpo remoto ou endereço resolvido. As regressões desse transporte usam I/O controlado; não são ensaios de TLS ou de provedores reais.

A revisão final também reproduziu amplificação de memória por fragmentação HTTP: 100.000 bytes enviados em fragmentos de um byte produziram 100.000 buffers no parser real, em um servidor de teste no loopback. O transporte agora copia os dados para blocos de até 64 KiB, alocados conforme chegam, em quantidade proporcional ao limite do corpo. A regressão falhava com 100.000 buffers e passou com dois, preservando exatamente os bytes recebidos. A montagem final ainda copia o corpo; o teto do arquivo não equivale a um teto de RSS do processo. A reprodução e o teste não acessaram destinos externos.

A geração da criptografia e do VAPID de Web Push continua a cargo da biblioteca instalada. O transporte novo recebe a requisição já formada; os testes verificam que o conteúdo não é enviado em texto claro. O cadastro verifica a URL e endereços IP literais; a consulta e validação DNS ocorrem na entrega.

URLs assinadas continuam aceitas. Integrações que dependam de redirecionamento, porta alternativa ou `Content-Encoding` comprimido precisam entregar uma URL direta compatível. Arquivos `.csv.gz` com transporte sem compressão adicional continuam passando pelo decodificador limitado existente. A invalidação de uma senha provisória no realtime usa a revalidação já existente, cujo padrão é 30 segundos; não é uma promessa de desconexão instantânea.

O contrato existente considera a credencial utilizável no instante exato de 72 horas e vencida depois dele; essa fronteira foi preservada. Se o prazo do download termina durante a resolução DNS, a resposta tardia não pode iniciar uma conexão, embora a operação interna do resolvedor do sistema operacional não seja cancelável por esse código.

## Sessão e dados no navegador

O logout passa a registrar a intenção local antes da chamada ao servidor. A restauração automática fica bloqueada até um novo login ou MFA explícito concluído. Respostas de identidade antigas, inclusive respostas recebidas antes do evento de outra aba, não podem repopular a sessão. O estado e o cache do operador são limpos.

Quando a chamada de logout falha, a tela avisa e permite repetir. Essa barreira local não equivale a revogar o cookie no servidor: a revogação exige que o servidor confirme a operação. Se o navegador bloquear `localStorage`, o fallback em `sessionStorage` protege somente a aba; se ambos estiverem indisponíveis, resta a proteção em memória. A interface informa a limitação de persistência.

A identidade legada do cliente agora recebe validade finita de 30 dias e o histórico legado, 90 dias. Ler o dado não renova esse prazo. Dados expirados são removidos, incluindo as versões antigas que poderiam ressuscitá-los. Falha ao persistir uma migração impede reutilizar indefinidamente o conteúdo legado. A migração do histórico também conserva somente os cinco pedidos válidos mais recentes no disco, globalmente, antes de filtrar por loja.

A leitura de identidade ilegível também tenta remover as duas versões armazenadas. Isso inclui uma exceção de `getItem`: se a remoção funcionar, o cliente precisará informar seus dados novamente. A remoção continua sendo uma tentativa, sem propagar erros quando o navegador bloqueia o armazenamento. A opção de não lembrar dados reutiliza a mesma limpeza.

Foi removido somente o wrapper cliente sem consumidores `reviewApi.received`; a rota do servidor permanece. A análise de referências confirmou que a interface usa `receivedEligibility` e `submit`. O contrato conserva a verificação de URL, método, ausência de credenciais de sessão e elegibilidade retornada pelo servidor.

Arquivos centrais: `apps/web/src/auth/logout-intent.ts`, `apps/web/src/auth/auth-context.tsx`, `apps/web/src/auth/LoginPage.tsx`, `apps/menu/src/state/customer.ts` e `apps/menu/src/state/order-history.ts`.

## Runtime e dependências

| Item | Versão instalada ou fixada |
| --- | --- |
| Node | 22.23.4, executável oficial conferido por SHA256 |
| pnpm | 11.26.0 |
| Electron | 44.9.1, incluindo o manifesto e lock do build macOS |
| body-parser | 2.4.0 |
| Zod | 4.6.6 |
| Undici | 6.29.1 e 7.30.1, conforme a linha exigida pelo consumidor |
| multer | 2.5.0 |
| fast-uri | 3.1.9 |
| qs | 6.16.1 |
| serialize-javascript | 7.1.3 |

Os pins ativos de ambiente, scripts, imagens Docker e especificações de workflows foram sincronizados. A imagem Node usa o digest multiarch oficial `sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d`. A política de idade mínima dos pacotes e os critérios dos gates foram mantidos, com a única exceção do teto de JavaScript da loja de mais 94 bytes, autorizada expressamente pelo proprietário e detalhada abaixo.

O [release de segurança do Node 22.23.4](https://nodejs.org/en/blog/release/v22.23.4) inclui correções do runtime e Undici. A atualização de body-parser cobre a [falha de negação de serviço na leitura de conteúdo comprimido](https://github.com/expressjs/body-parser/security/advisories/GHSA-27r3-jxmh-p828). Electron 44.9.1 incorpora a [mitigação relacionada ao certificado eMudhra](https://github.com/electron/electron/security/advisories/GHSA-jr5w-w6x2-84p9).

Além das auditorias, regressões exercitam o comportamento real: uma lista Zod acima do limite é recusada antes de validar seus elementos; Express aceita gzip válido, rejeita gzip com conteúdo excedente e continua atendendo a rota de saúde.

## Proteção do ambiente local

Bootstrap, doctor e launcher verificam a configuração efetiva, considerando variáveis herdadas que têm precedência sobre o `.env`. Uma `DATABASE_URL` remota herdada agora impede o bootstrap antes de Docker, geração de chaves ou migrations. Banco, Redis, modo de execução e o schema real de configuração são validados sem imprimir segredos. `SHADOW_DATABASE_URL` inesperada também é recusada.

A revisão cruzada reproduziu e corrigiu três caminhos que poderiam tornar a validação divergente da configuração efetiva: controles `DOTENV` capazes de recarregar outro arquivo depois da guarda; diferenças entre o parser nativo do Node e o `dotenv` da API; e nomes de variáveis sem distinção de caixa no Windows. A guarda agora usa o mesmo parser da API, recusa controles de recarga e normaliza nomes no Windows, rejeitando conflitos. Testes com o `dotenv` real e o CLI comprovam a recusa antes de qualquer migration. Essa verificação trata a configuração; não autentica a identidade de um servidor que esteja atendendo em `localhost`.

A API local fica em `127.0.0.1`, com papel `api`; o worker tem papel separado. PostgreSQL e Redis mantêm suas portas vinculadas ao loopback. O banco existente foi preservado, incluindo seus dez tenants. A recuperação do Docker substituiu somente diretórios temporários de sockets inválidos, com os originais guardados; nenhum volume ou VHDX foi apagado.

As duas configurações antigas de MFA e as duas credenciais cifradas de integração continuam preservadas. Elas precisam das chaves antigas ou de recadastro controlado; gerar uma chave nova não recupera seu conteúdo. O backup local dos novos ambientes permanece protegido pelo DPAPI do perfil Windows atual.

## Disponibilidade da monitoração local

A observação do ambiente reproduziu readiness oscilando entre 200 e 503 apesar de worker ativo, fila sem falhas e zero mensagens na fila de descarte. A amostra das 200 conclusões mais recentes esquecia sucessos de quatro ciclos de cinco minutos: `card-machine-inbox.sync`, `public-order.expire`, `payment.reconcile` e `loyalty.reconcile`. Em uma medição, a conclusão da Mini tinha apenas 246 segundos, mas já estava na posição 201; a sonda calculava atraso de aproximadamente 2.585 segundos a partir do baseline.

A correção fica somente na observabilidade: conserva, por nome conhecido, o maior horário válido de sucesso já observado. A leitura não renova a validade. Datas inválidas ou futuras são ignoradas, inclusive após recuo do relógio; falhas e execuções não realizadas não avançam o registro. Atrasos reais, erro de infraestrutura e snapshot vencido continuam reprovando. Ao trocar a origem das filas, o cache é limpo e respostas de consultas antigas são descartadas. Processamento de pagamentos, estornos, recuperação manual, leases e deduplicação permanecem com o comportamento anterior.

Esse cache é limitado e vive no processo; não é um registro durável. Se mais de 200 conclusões ocorrerem entre duas consultas, um sucesso pode nunca ser observado. O reinício mantém a política de inicialização existente, e os watermarks duráveis já usados por outros ciclos continuam independentes. A validação focal inclui o sucesso saindo da amostra, vencimento real, datas futuras, reattach e respostas antigas concluídas ou rejeitadas depois da troca de origem.

## Validação

As evidências completas ficam em `.local/dev/security-2026-10-25/`, ignorada pelo Git. O gate `--required` executou suas 53 etapas em 53,1 minutos: 49 passaram e quatro falharam inicialmente. As três primeiras falhas foram corrigidas e aprovadas em retestes: fixtures com URLs literais, expectativa da versão do Vitest e preservação da causa de erros no catálogo. A quarta, o teto da vitrine, foi resolvida pela exceção expressamente autorizada abaixo e por novo build e contrato completo aprovados. O JSON original do gate foi preservado; não houve nova execução integral das 53 etapas. A consolidação com referências e hashes está em `security-validation-summary.json`, com resultado `PASS_AFTER_TARGETED_RETESTS`.

No candidato final da vitrine, os 93 testes focados, o typecheck, o build oficial e a conferência do recibo de artefato passaram. A primeira execução do contrato completo terminou com 1.583 testes aprovados e uma falha: JavaScript comprimido da loja com 209.838 bytes, acima do teto de 209.744 em 94 bytes (0,045%). Entrada, entrada com preloads e portal ficaram em 91.871, 118.449 e 41.233 bytes.

O proprietário autorizou expressamente em 25/10/2026: "Autorizar apenas +94 bytes". Somente `storeJs` foi ajustado de 209.744 para 209.838 bytes, exatamente o tamanho medido, sem folga adicional. Todos os demais limites, a medição e as proteções de segurança foram preservados. O comentário no teste registra a exceção e mantém a exigência de compensar crescimentos futuros com cortes; a autorização está em `menu-budget-owner-approval.json`.

Depois da autorização, o build oficial e o contrato completo da vitrine foram executados novamente: 1.584 testes aprovados, zero falhas e zero testes pulados, com o mesmo tamanho de 209.838 bytes. A revisão independente confirmou por comparação de AST que o restante do teste é idêntico ao anterior, e os seis arquivos de produto e regressões do menu mantêm os hashes congelados. O log está em `menu-contracts-approved-budget.log`; a falha anterior permanece preservada como histórico.

| Verificação concluída | Resultado |
| --- | --- |
| Auditoria pnpm do workspace, incluindo desenvolvimento | 17 ocorrências antes, zero depois |
| Auditoria npm do build macOS | Quatro vulnerabilidades antes, zero depois |
| Auditoria do pacote de arte do mascote | Zero vulnerabilidades reportadas |
| Instalação pelo lockfile congelado | Aprovada |
| Regressões backend focadas | 246 testes aprovados |
| Transporte e consumidores após correção da fragmentação | 178 testes em cinco suítes aprovados; regressão nova comprovada antes e depois |
| Observabilidade, saúde e definições de jobs após correção do cache | 88 testes em quatro suítes aprovados, sem testes pulados |
| Observação real após build e reinício | 39 amostras em 381 segundos, 320 conclusões, HTTP 200 em todas as amostras e zero falhas/DLQ |
| Suíte unitária completa da API | 13.293 testes, 867 suítes aprovadas |
| Integração com PostgreSQL real | 1.760 testes, 180 suítes aprovadas |
| Conta nova ponta a ponta | Aprovada com migrations, kit inicial e PostgreSQL/Redis reais em ambiente descartável |
| Contratos completos do painel | 5.551 testes aprovados, sem testes pulados |
| Contratos completos da vitrine após autorização de +94 bytes | 1.584 aprovados, zero falhas e zero testes pulados |
| Regressões finais da vitrine | 93 testes aprovados |
| Autenticação web, cache e mensagens | 61 testes aprovados |
| Fronteiras menu e desktop | 175 testes aprovados |
| Suíte desktop completa | 225 testes aprovados |
| Regressões de comportamento Zod e gzip | Dois testes aprovados |
| Toolchain e guardas locais | 111 testes de toolchain; 14 regressões finais de ambiente e doctor aprovadas |
| Typecheck API, web e menu; lint focal | Aprovados |
| Semgrep oficial | Seis regras em 4.961 arquivos; zero achados e erros de parser; fixtures positiva e negativa aprovadas |

O Semgrep teve complementos sobre os arquivos de ambiente e catálogo, os seis fontes finais da vitrine, os dois arquivos da correção de fragmentação HTTP e os dois do cache de observabilidade, também sem achados ou erros de parser. Os hashes permaneceram iguais aos manifestos congelados. A configuração oficial exclui arquivos fora do escopo e arquivos grandes; o resultado não é uma revisão de toda linha ou de toda classe de vulnerabilidade. O lint amplo da API passou após a correção, mantendo os limites existentes; o projeto ainda tem 765 ocorrências de lint admitidas pelo orçamento anterior. Os typechecks passaram; essas ocorrências não são erros de compilação TypeScript. As alterações finais de transporte e observabilidade passaram em seus retestes focados (178 e 88 casos), no typecheck da API, no lint dos quatro arquivos (zero erros e avisos) e no Semgrep complementar. As suítes amplas da tabela foram executadas antes delas; os retestes focados estão discriminados separadamente.

O ambiente local foi reconstruído e reiniciado com Node 22.23.4 para carregar os fontes finais: API, worker, painel e vitrine ativos. O falso 503 observado antes da correção foi preservado nos recibos. O reinício também deixou uma lease de cinco minutos do processo anterior; ela expirou naturalmente, sem liberação manual. Depois da recuperação, a observação real durou 381 segundos e registrou 39 amostras HTTP 200, 320 conclusões, zero falhas e zero mensagens em DLQ. Houve sucesso observado fora da janela dos 200 registros, com readiness saudável, reproduzindo a condição que falhava antes.

Na última checagem, API, painel e vitrine responderam 200. As portas 3333, 5173, 5176, 5432 e 6379 continuam em `127.0.0.1`. A consulta em transação somente leitura após o reinício confirmou os dez tenants. Os recibos dos artefatos do painel e da vitrine também foram reconferidos contra os fontes e os arquivos distribuíveis atuais, ambos aprovados.

A busca de segredos usou TruffleHog em container sem rede e sem verificação de credenciais, sobre um snapshot de 13.641 arquivos atuais rastreados ou não ignorados. Os 700 alertas heurísticos foram inspecionados: 404 hashes de cache pnpm, 179 IDs de infraestrutura, 101 checksums/digests, 15 fixtures de testes e um trecho de asset. Nenhum candidato a credencial real permaneceu após a triagem. A deduplicação inicial tinha um defeito no fallback de `RawV2` vazio; a reinspeção offline corrigiu os fingerprints, com evidências por ocorrência no relatório sanitizado. Os 62 arquivos com alertas foram conferidos contra o manifesto original.

O histórico Git e os arquivos ignorados não fazem parte dessa varredura. Nenhum resultado foi enviado a um provedor para validar se uma credencial funciona. O manifesto final compara 13.642 arquivos: 13.626 mantêm os hashes originais e 16 alterados ou adicionados receberam varredura complementar, incluindo o teste com o teto autorizado. Ela repetiu um alerta da fixture de URL com credenciais em `example.com`, usada para testar a recusa de userinfo antes de abrir uma conexão. Caminho, linha e fingerprint coincidem com a fixture já triada; não é uma credencial real nem um novo candidato. O resultado original e a triagem complementar foram preservados.

A cópia temporária usada na varredura ocupa aproximadamente 637 MiB em `.local/dev/security-2026-10-25/tracked-snapshot`. A revisão automática de aprovação bloqueou sua exclusão com `blocked by policy`; a cópia e os relatórios foram mantidos.

## Limites para publicação

As validações locais não substituem a comprovação do SHA e da saúde de cada serviço publicado, a restauração real de backup, a homologação de provedores, o teste de impressoras ou a assinatura e notarização do aplicativo macOS. O pacote macOS teve dependências auditadas nesta máquina Windows, sem produzir um instalador Mac.

Antes de publicar, a mudança precisa passar pelo processo de revisão e release do repositório. Na produção, ainda cabe conferir configuração efetiva, rotação e custódia de segredos, permissões de contas e disponibilidade dos backups. Nenhuma dessas condições foi presumida resolvida por uma alteração de código local.
