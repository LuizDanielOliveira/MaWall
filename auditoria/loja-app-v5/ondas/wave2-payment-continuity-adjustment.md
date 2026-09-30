# Continuidade do pagamento — esclarecimento e ajuste de agenda

30/09/2026. Checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`, base deste corte `4a99be45cf8cd387924b48eca213fbdf475c029f`. Alterações locais ainda não publicadas.

O usuário esclareceu diretamente nesta conversa: “quando eu disse pagamento congelado, nao mexer eu quis dizer para nao mexer na função do pagamento para ele nao parar de funcionar! ele precisa continuar funcionando entendeu ?”. Essa instrução direta prevalece sobre a redação anterior do plano e do arquivo de continuidade. A regra é preservar o funcionamento do pagamento, com mudanças necessárias de apresentação/integração analisadas e verificadas. Não é autorização para trocar o PSP ou modificar cobranças de passagem.

## Defeito e correção concreta

O backend passou a publicar e aplicar `store.schedule` configurável na Onda 1b. O checkout novo oferece os horários publicados, mas o pré-envio do App ainda recusava antecedência menor que 30 minutos ou horizonte maior que 7 dias mesmo quando a filial permitia. Uma filial que configurasse 10 minutos/14 dias podia oferecer um horário válido e o cliente impediria o envio antes do servidor.

O diff **integral** do bloco `App.submit` consiste em duas chamadas:

```diff
-submittedScheduleProblem(form.scheduledFor, freshStatus.serverNow)
+submittedScheduleProblem(form.scheduledFor, freshStatus.serverNow, freshStore.schedule)
-scheduleProblemMessage(scheduleProblem)
+scheduleProblemMessage(scheduleProblem, freshStore.schedule)
```

O helper aceita a política pública opcional, conserva 30 minutos/7 dias quando ausente e recusa agendamento quando a filial o desliga. Pedido imediato continua permitido pela regra de agenda. A sugestão usa o intervalo publicado; a agenda do servidor continua decidindo a aceitação. O `min` do seletor arredonda segundos residuais para o minuto seguinte: 09:00:42 com antecedência de 10 minutos oferece 09:11, em vez de 09:10 que o próprio pré-envio recusaria. Essa é uma correção deliberada da interface, inclusive no modo legado; não é equivalência de todos os atributos do seletor antigo.

## Pino único e revisão independente

`submit`, SHA-256 após normalização CRLF→LF:

- Anterior: `21b92f9d0fde87a5b02fbd03f42e14b1d412dfef95225edb4a3e777ed6352657`.
- Novo: `1efb22c96850aad7ae0e5a2beb3295fd6f33864f60840f803a3448dc6f2eb200`.

O agente `audit_storefront` comparou o bloco inteiro com HEAD e comprovou que a nova versão equivale exatamente à substituição dessas duas chamadas. Confirmou que não mudaram quantia, provedor, tokenização, journal, recuperação ou idempotência; também apontou a mudança deliberada de arredondamento acima. Somente o pino `submit` foi regravado com esse registro. Os demais blocos/arquivos continuam sob os pinos anteriores.

As regressões de agenda cobrem configuração 10/14 e 120/1, bordas exatas, servidor desabilitado, pedido imediato, relógio fresco inválido, mensagem com os limites reais e segundo residual do seletor. A rodada agregada de 62 provas de agenda/parser/PUB03/CSS/perfil passou e o typecheck menu terminou com exit 0 antes deste registro. Isso é prova local dirigida; a catraca ampla, browser integrado, PSP real e produção precisam dos respectivos cortes finais. Não declarar toda a campanha ou produção certificada por estes testes.
