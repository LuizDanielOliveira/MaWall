# Integração autorizada de auditoria, checkout e entregas — 22/09/2026

## Decisão e limite

O titular determinou o merge de todo o trabalho em 22/09/2026. A aprovação de
merge deixou de estar pendente. Esta integração não declara GitHub Actions
aprovado, produção inteira certificada ou GO comercial geral.

Na consulta que iniciou a integração, a main remota estava em
`74339ecb89581eb70e0adce96af77026038d2d7c`, com `protected=false` e sem status
checks nas PRs #304, #306 e #307. Nenhuma regra de proteção, configuração de
workflow ou assinatura foi alterada para contornar uma exigência. A ausência
de checks é uma limitação de evidência, não um resultado verde.

O documento [execução de 21/09](execucao-2026-09-21.md) permanece histórico.
Suas declarações de aprovação pendente e de provas operacionais ainda ausentes
devem ser lidas com os resultados posteriores identificados abaixo.

## Identidade e escopo

- Worktree: `C:/Users/Luiz/.codex/worktrees/auditoria-main-20260921/MaWall`.
- Branch local de integração: `codex/integracao-auditoria-20260922`.
- Branch candidata remota: `codex/conclusao-auditoria-20260921`, PR #304.
- HEAD de integração antes das correções finais e desta documentação:
  `505b03d5398509646f0038ade98968b6c62c72e6`.
- Checkout original `C:/Users/Luiz/Documents/GitHub/MaWall`, com alterações
  preexistentes, preservado.

| PR                                                            | Conteúdo e relação com a integração                                                                                                      |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [#304](https://github.com/LuizDanielOliveira/MaWall/pull/304) | Auditoria, uploads de produto, recibos, diagnóstico do monitor e correções de desempenho e qualidade; veículo da integração consolidada. |
| [#305](https://github.com/LuizDanielOliveira/MaWall/pull/305) | Pagamentos e OAuth; já mergeada na main `74339ecb`, preservada ao integrar a auditoria.                                                  |
| [#306](https://github.com/LuizDanielOliveira/MaWall/pull/306) | Checkout, preservação das escolhas ao editar endereço e evidências de cancelamento/estorno e backup.                                     |
| [#307](https://github.com/LuizDanielOliveira/MaWall/pull/307) | Doca, fluxo de entregas, Mapbox, perspectiva 3D e movimento de rota/GPS.                                                                 |

A PR [#256](https://github.com/LuizDanielOliveira/MaWall/pull/256), em
`a24c024d53cc7401176627ea50ab5a4ea47ff97f`, foi substituída pela #304. Dos 40
arquivos alterados na #256, 34 têm blobs idênticos aos da #304 em `6cc3f5e`.
Nos seis restantes, as traduções foram movidas para `parts/*.menu.ts` sem perder
as 33 linhas significativas novas em inglês ou as 34 em português; o formulário
móvel e `PRODUCT_VIDEO` foram preservados; o README ganhou instruções de prova;
o baseline acompanha o CSS posterior. Não há alteração exclusiva da #256 a
reintegrar. Seu fechamento como substituída deve acompanhar o merge da #304.

## Verificações da árvore integrada

Resultados registrados durante a integração, com Node 22.23.2. As contagens
focadas abaixo não devem ser somadas às suítes gerais quando os casos se
sobrepõem. A tabela registra o que já concluiu; não antecipa resultado de
verificação em andamento.

| Verificação          | Resultado registrado                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Suíte web completa   | 2.827 testes aprovados, zero falhas e zero ignorados.                                                                                        |
| Builds de API e loja | Aprovados.                                                                                                                                   |
| Workflow `ci.yml`    | Actionlint 1.7.12 e ShellCheck 0.11.0 no Ubuntu/WSL, saída 0; blob `8e5fd7583a8633cdb7aaf28487f476814d2d0832` inalterado durante a execução. |
| Monitor sintético    | 18/18 testes aprovados; nenhuma execução operacional de produção.                                                                            |
| Worker de mídia      | 15/15 testes aprovados, incluindo workerd/R2 local.                                                                                          |
| Fixture de restore   | 11/11 testes aprovados; esta suíte não executa novo restore de produção.                                                                     |
| Suíte da loja        | 769/769 testes aprovados após corrigir o contrato sensível a aspas.                                                                          |
| Unitários API        | 600/600 suítes e 7.911/7.911 testes aprovados; typecheck também aprovado.                                                                    |
| Orçamento web        | Delivery mediu inicialmente 404,64/400 KiB; otimização em andamento. Nenhum aumento do limite foi aprovado neste registro.                   |

A validação complementar sobre o SHA final, incluindo os contratos sobre builds
frescos da loja e do painel, será identificada no corpo da PR #304 com seu
resultado efetivamente observado. Este documento não a declara antecipadamente
aprovada.

Os comandos `pnpm` das suítes de monitor/mídia executaram a reconciliação local
automática do workspace, com lockfile já atualizado e avisos ENOENT de alguns
wrappers `.bin`; as suítes terminaram com saída 0. Não houve instalação explícita
de pacote ou escrita de produção nessa validação.

## Provas operacionais existentes, com seu alcance

A [PR #305](https://github.com/LuizDanielOliveira/MaWall/pull/305) registra uma
compra **real de cartão de R$ 1,00**: o PSP confirmou `approved/accredited`,
captura e `live_mode=true`, com ID, recebedor, BRL, valor e referência coerentes.
No MaWall, cobrança `SETTLED`, conta `PAID`, ticket liberado e pedido `ACCEPTED`,
com um registro de pagamento e sem erro de conciliação. Pix reais existentes
também foram consultados. A publicação então registrada foi do candidato
`377b131f566cd74d1abc6243a44561f7fdda43a3`; a integração atual ainda precisa da
própria conferência de deployments. Essa prova pontual não garante aprovação
de todos os emissores nem homologa estorno, 3DS ou chargeback.

O [restore de 22/09](../releases/evidence/restore-current-local-2026-09-22.md)
**restaurou efetivamente um backup produtivo** em PostgreSQL 18.6 local isolado.
Migrations, sentinelas e 433 métricas financeiras coincidiram. O RTO do motor foi
136,21 s, e o RPO observado, 23,74 h. Não houve aplicação iniciada sobre esse
banco, recuperação de volume Railway ou failover. Esse resultado substitui a
afirmação antiga de ausência total de restore, sem fechar recuperação integral
do serviço.

A [prova de estorno](../releases/evidence/mercadopago-refund-validation-2026-09-22.md)
aprovou 162 testes distintos locais, mas o único POST sandbox recebeu HTTP 500.
As consultas seguintes ainda mostravam a captura aprovada e devolução zero;
a listagem de estornos estava indisponível. **Conclusão externa do estorno não
comprovada.** Preservar intenção e chave originais; não converter esse resultado
em devolução concluída nem repetir com outra chave às cegas.

O [checkout](../releases/evidence/checkout-publico-2026-09-22.md) foi validado
em viewports móveis com API/SDK fictícios. O [mapa administrativo](../reviews/mapa-entregas-2026-09-22.md)
foi validado com Mapbox real e dados operacionais fictícios. Nenhuma dessas
provas substitui Android/iPhone físicos, teclado móvel ou entregador na rua.

## O que continua aberto após a autorização de merge

- Conferir o SHA e a saúde de cada serviço publicado pela integração, respeitando
  os watchPatterns; a prova da publicação anterior não certifica esta candidata.
- Confirmar estorno no PSP e conciliação financeira, além das provas restantes
  de 3DS/chargeback/reconciliação D+1 e homologações externas aplicáveis.
- Smoke da aplicação restaurada, rollback e recuperação integral em infraestrutura
  equivalente à produção; o restore local comprovado tem alcance menor.
- Validar celulares físicos, conectividade, retorno do app bancário e GPS real.
- Recuperar e observar o monitor sintético; testes locais não provam duas
  execuções naturais saudáveis. A causa comercial diagnosticada permanece
  separada da indisponibilidade de GitHub Actions.
- Corrigir e comprovar o domínio público do checkout na restrição de URL do
  Mapbox, preservando as demais origens autorizadas.
- Encerrar as decisões e homologações externas do Program Truth com evidência;
  `publicGate=NO_GO` e `promotionEligible=false` permanecem.

Merge autorizado, código integrado e documentação regenerada são fatos
distintos de CI remoto aprovado e certificação operacional completa.
