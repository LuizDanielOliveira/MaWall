# Composição e contratos da experiência V4

## Duas composições consideradas

**A — Tarefa contínua (escolhida)**

```text
Loja · conexão
Parada 2 de 3
ENDEREÇO COMPLETO
Referência · cliente · pedido
[ Navegar ]   Ligar · Copiar
Saldo canônico · recebimento declarado
Código, quando exigido
[ Concluir entrega ]
Tive um problema · instrução recebida
Próximas paradas resumidas
Agora       Corridas       Ajustes
```

**B — Destino e atendimento em folha**

```text
Loja · conexão
ENDEREÇO · [ Navegar ]
[ Abrir atendimento ]
  folha: pagamento + código + concluir
Próximas paradas
Agora       Corridas       Ajustes
```

A mantém endereço, contato, código e valor no mesmo contexto. Evita um gesto
obrigatório para abrir atendimento e reduz o estado concorrente de folhas.
Detalhes e exceções continuam progressivos. A navegação usa os nomes Agora,
Corridas e Ajustes; os hashes antigos permanecem compatíveis.

## Fronteiras que o redesign deve preservar

| Intenção / origem | Endpoint existente | Efeito e próximo estado |
| --- | --- | --- |
| Abrir/retomar Agora | GET `/run/:token` e canal privado `/changes` | Admitir somente a revisão válida; mostrar tarefa canônica. |
| Cheguei à parada | POST `/stops/:id/arrived` | Relato de chegada; não conclui entrega nem pagamento. |
| Concluir com código | POST `/stops/:id/code`, seguido do comando de entrega da V3 | Uma intenção humana, suboperações com identidades distintas; revalidar tentativa e base financeira antes da segunda. |
| Concluir sem código | Comando de entrega existente, com declaração quando aplicável | Atualização física apenas pelo aceite canônico. |
| Conferir envio incerto | Reenvio do envelope original | Mesmos bytes e chave; não inventar uma tentativa nova. |
| Problema/instrução | Comandos de ocorrência/ciência da V3 | Registro persistente e instrução contextual; nenhuma baixa financeira implícita. |
| Navegar | URL pública Google/Waze do destino atual | Preferência não sensível; nunca enviar credencial/referrer do portal. |
| Cheguei à loja | POST `/return` | Presença relatada; aguardar recolhimento da central. |
| Recibo e corridas | GET `/runs/:runId/receipt` e `/runs?cursor=` | Leitura paginada; separar custódia, valores da loja e remuneração. |
| Compartilhar localização | Contrato de consentimento/posição existente | Opcional; parar coleta local ao desligar/esconder; não prometer GPS em segundo plano. |

Os endpoints acima são relativos a `/api/public/v1/run/:token`, com o prefixo
`/run/:token` mencionado apenas uma vez na composição da URL. A credencial é
restrita ao portal; autorização, origem do pagamento, estoque e recebimento da
loja permanecem no kernel. A matriz V3 conserva os consumidores externos:
central/mapa, salão/operação, financeiro, estoque, cliente, parceiros e Sinapse.

## Fontes técnicas verificadas

[Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started):
`api=1`, destino atual e origem opcional; sem origem fixa na loja. A ausência do
aplicativo permite fallback para navegador. O modo de duas rodas depende de
cobertura; não representa prova em aparelho.
[Waze Deep Links](https://developers.google.com/waze/deeplinks): URL universal
do destino, sem tentativa automática de várias janelas.

As capturas usam o portal compilado, dados sintéticos e Chromium. Não são prova
de teclado virtual, GPS real, aplicativo externo instalado ou usabilidade com
pessoas. A revisão deve identificar concretamente cortes, foco, hierarquia e
controles, sem notas subjetivas inventadas.
