# Entregas V2 — checklist mestre

Um requisito por linha, com o nível alcançado nesta execução. Níveis não são cumulativos nem
equivalentes. "Pendente" nomeia a prova que faltou e por quê.

| Ref. | Requisito | Nível | Evidência / pendência |
| --- | --- | --- | --- |
| §4 | Reproduzir o bug A→B com teste que falha na base | testado automaticamente | `a-perna-seguinte-nasce-do-fato.test.mjs` (5/8 falham na base; 8/8 após correção) |
| §4 | Perna seguinte ancorada no fato aceito; simSpeed não distorce | testado automaticamente | idem; `uma-moto-por-corrida.contract.test.mjs` |
| §4/§7 | Retorno estimado nasce da última entrega física, sem baixa | testado automaticamente | idem (A05); cronômetro da doca |
| §4 | ETA vencido não marca entrega/retorno | testado automaticamente | rótulo `timerReturnSpent`; `o-selo-de-eta-nao-vence-cedo` |
| §5 | Identidade persistente de corrida (`DeliveryRun`) | testado automaticamente | despacho cria a corrida; legado materializado no primeiro recolhimento; integração 7 suítes/60 testes |
| §6 | Comando único Recolher por corrida | testado automaticamente | `POST /delivery/runs/:runId/collect`; `delivery-run-collect.integration.spec.ts` (9 cenários); UI em andamento |
| §6.3 | Dinheiro/troco/eletrônicos separados; custódia do fundo | testado automaticamente | `delivery-run-collect.spec.ts` (exemplo do fundo 30/70/100/50) |
| §6.4 | Exceções sem burocracia (retorno registrado, acerto pendente) | testado automaticamente | caixa fechado → 200 PENDING sem pagamento; diferença só com motivo; UI em andamento |
| §8 | Propagação para todos os consumidores | não iniciado | — |
| §9 | Integrações: atribuído ≠ chegou; varredura durável | não iniciado | — |
| §10 | Permissões/evidência/privacidade | implementado (parcial) | Recolher exige `delivery.deliver` e `delivery.return`; portal só na própria credencial; código da porta não viaja |
| §11–14 | Sinapse Chegada (planejador, previsão, capacidade, registro) | não iniciado | — |
| §15–17 | UI/UX da central, portal, cliente, cozinha, financeiro | testado automaticamente (central e portal); cliente/cozinha/financeiro não iniciados | doca por corrida (19 casos), portal (227 testes); gate de navegador 6 viewports |
| §18 | Animações com significado e orçamento | não iniciado | — |
| §19 | Responsividade e acessibilidade | validado visualmente (parcial) | `check-web-accessibility-contract` PASS 68; gate de navegador em 6 viewports; teclado/foco na doca testados; leitor de tela e aparelho pendentes |
| §20–22 | Mapa sem bloquear a operação; qualidade adaptativa | não iniciado | — |
| §23 | Baseline e benchmark | medido em laboratório (parcial) | bundle e suíte web; fluidez com renderizador real pendente (sem provedor de tiles) |
| §24 | Migração/compatibilidade/liberação | não iniciado | — |
| §25 | Matriz de 130 cenários | em andamento | ver `matriz-rastreabilidade.md` |
