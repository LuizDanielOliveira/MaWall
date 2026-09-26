# Prova Operacional MaWall — desenho do piloto de 90 dias

## Promessa

Conectar a operação existente, identificar exceções que merecem ação e medir o
resultado das decisões sem exigir a troca imediata do PDV.

O piloto não promete causalidade, economia garantida nem autonomia irrestrita.
Resultados são apresentados como associação observada, com método, baseline e
intervenções registradas.

## Cliente de entrada

- 1–10 unidades, 80–500 pedidos/comandas por unidade/dia;
- salão mais delivery ou outro canal relevante;
- sponsor com responsabilidade sobre operação;
- PDV com acesso read-only, exportação ou API;
- dor recorrente em atraso, ruptura, cancelamento, caixa ou coordenação;
- disponibilidade para revisão semanal e coleta de baseline.

## Escopo

### Incluído

- onboarding de dados e score de qualidade;
- dashboard de turno e fila priorizada de exceções;
- briefing diário;
- Sinapse em `OBSERVE/SUGGEST`;
- recibo de decisão, ação e outcome;
- revisão semanal;
- relatório final de impacto e recomendação de continuidade.

### Fora do piloto

- substituição fiscal/TEF/hardware;
- ação financeira autônoma;
- promessa causal sem experimento;
- integração customizada ilimitada;
- suporte operacional do restaurante executado pela equipe MaWall.

## Fases e gates

| Fase           | Período       | Operação                                         | Gate de saída                              |
| -------------- | ------------- | ------------------------------------------------ | ------------------------------------------ |
| contrato/setup | semana 0      | DPA, responsáveis, hipótese, acesso e dicionário | escopo e baseline assinados                |
| baseline       | semanas 1–2/4 | somente leitura                                  | completude ≥95%, divergência <1%           |
| shadow         | semanas 3–4   | detecta sem influenciar                          | zero incidente crítico, alertas calibrados |
| assist         | semanas 5–8   | recomenda; humano aprova                         | uso semanal ≥70%, entendimento ≥70%        |
| prova          | semanas 9–12  | repetição e outcome                              | dois resultados e economia avaliados       |

## Scorecard

### Confiança

- zero vazamento cross-tenant;
- zero pagamento duplicado;
- uptime ≥99,5%;
- drift crítico igual a zero;
- atualização read-only p95 <2 minutos;
- nenhum incidente crítico de auth/LGPD.

### Adoção

- gerente ativo semanalmente ≥70%;
- recomendações avaliadas ≥30%;
- aceitação inicial ≥25%;
- falso alerta <20%;
- três semanas sem dependência cotidiana do fundador.

### Resultado — escolher antes do início

- atraso de produção: redução-alvo ≥10%;
- giro de mesa: melhoria-alvo ≥5%;
- ruptura: redução-alvo ≥15%;
- cancelamentos: redução-alvo ≥10%;
- atraso de delivery: redução-alvo ≥10%;
- divergência de caixa: redução-alvo ≥20%;
- administração do gerente: economia-alvo ≥3 h/semana.

Metas são hipóteses de decisão. Mix, volume, sazonalidade, equipe e outras
intervenções precisam constar no relatório.

## Instrumentação mínima

- fonte, fórmula, unidade, timezone e exclusões de cada indicador;
- `signal_detected`, `recommendation_viewed`, decisão humana, execução e outcome;
- data freshness e coverage;
- incidentes, suporte e horas de onboarding;
- custo cloud/LLM por filial;
- versão de prompt/modelo/política/action key.

## Oferta inicial a validar

Esta oferta é referenciada, como valor de lista **não aprovado**, pelo rascunho
[termos do piloto (aceite do dono PENDENTE, 25/09/2026)](./releases/termos-do-piloto-decisao-do-dono-PENDENTE-2026-09-25.md),
que fixa R$ 0 no piloto.

- 90 dias;
- R$ 490 por filial/mês para design partner;
- onboarding de R$ 1.500 por grupo, dispensável somente mediante contrapartida
  extraordinária de dados, co-design e estudo de caso;
- reunião semanal de 45 minutos;
- conversão sugerida para Ops Visibility, Sinapse Assist ou Multiunit Govern.

## Decisão final

Converter quando benefício estimado for ≥3× a mensalidade, existir uso
autossustentado e o cliente declarar disposição real a pagar. Pausar ou encerrar
quando dados, sponsor, integração ou dor não sustentarem a tese. Expandir para
outra filial somente depois de segurança, suporte e onboarding permanecerem
dentro do gate.
