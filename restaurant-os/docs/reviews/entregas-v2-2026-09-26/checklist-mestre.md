# Entregas V2 — checklist mestre

Um requisito por linha, com o nível alcançado nesta execução. Níveis não são cumulativos nem
equivalentes. "Pendente" nomeia a prova que faltou e por quê.

| Ref. | Requisito | Nível | Evidência / pendência |
| --- | --- | --- | --- |
| §4 | Reproduzir o bug A→B com teste que falha na base | testado automaticamente | `a-perna-seguinte-nasce-do-fato.test.mjs` (5/8 falham na base; 8/8 após correção) |
| §4 | Perna seguinte ancorada no fato aceito; simSpeed não distorce | testado automaticamente | idem; `uma-moto-por-corrida.contract.test.mjs` |
| §4/§7 | Retorno estimado nasce da última entrega física, sem baixa | testado automaticamente | idem (A05); cronômetro da doca |
| §4 | ETA vencido não marca entrega/retorno | testado automaticamente | rótulo `timerReturnSpent`; `o-selo-de-eta-nao-vence-cedo` |
| §5 | Identidade persistente de corrida (`DeliveryRun`) | não iniciado | — |
| §6 | Comando único Recolher por corrida | não iniciado | — |
| §6.3 | Dinheiro/troco/eletrônicos separados; custódia do fundo | não iniciado | — |
| §6.4 | Exceções sem burocracia (retorno registrado, acerto pendente) | não iniciado | — |
| §8 | Propagação para todos os consumidores | não iniciado | — |
| §9 | Integrações: atribuído ≠ chegou; varredura durável | não iniciado | — |
| §10 | Permissões/evidência/privacidade | não iniciado | — |
| §11–14 | Sinapse Chegada (planejador, previsão, capacidade, registro) | não iniciado | — |
| §15–17 | UI/UX da central, portal, cliente, cozinha, financeiro | não iniciado | — |
| §18 | Animações com significado e orçamento | não iniciado | — |
| §19 | Responsividade e acessibilidade | não iniciado | — |
| §20–22 | Mapa sem bloquear a operação; qualidade adaptativa | não iniciado | — |
| §23 | Baseline e benchmark | medido em laboratório (parcial) | bundle e suíte web; fluidez com renderizador real pendente (sem provedor de tiles) |
| §24 | Migração/compatibilidade/liberação | não iniciado | — |
| §25 | Matriz de 130 cenários | em andamento | ver `matriz-rastreabilidade.md` |
