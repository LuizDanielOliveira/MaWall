# Entregas V3: registro de rollout e rollback

Como a V3 entra, como convive com a geração anterior e como volta sem perder
fato, razão nem idempotência. Cada ensaio executado entra na tabela do fim,
com SHA e evidência. Nada aqui autoriza deploy, migração em produção ou
rollback em produção: isso continua sendo decisão do dono.

## O schema: aditivo, e fica

As 16 migrações da V3 (de `20260927180000_courier_portal_revision` a
`20260928170000_sinapse_chegada_resultado`, lista no relatório do ensaio)
só acrescentam:

- tabelas novas: revisão do portal, recibo em revisões (append-only no
  banco), plano da corrida, declaração da porta, ocorrências e o fio delas,
  e as da Sinapse (configuração da filial, embalagem, regras de qualidade e
  resultado);
- colunas novas, anuláveis ou com padrão:
  - na parada: `attemptNo` (padrão 0), `attemptEnded*`, `leg*` e
    `returnRouteSource`;
  - na corrida: `receiptSeq` e `plan*`;
  - no entregador: capacidade;
  - na configuração da Sinapse: capacidade padrão, políticas e o
    roteirizador;
- gatilhos que sobem a revisão do portal e avisam o canal (`pg_notify`), um
  índice não único e checks sobre as colunas novas.

Nenhuma coluna antiga mudou de tipo, perdeu valor ou ficou obrigatória sem
padrão. As colunas antigas que a V3 substitui continuam gravadas como
projeção de compatibilidade enquanto a contração não é feita:
`courierDeclared*` recebe a declaração de uma forma, recebida, na revisão 1;
`DeliveryRun.collectionSummary` continua o recibo v1 (schema 1), com as
chaves novas acrescentadas.

**Rollback é de código.** As migrações não voltam: não há `migrate down`
nem DELETE no procedimento. O recibo em revisões recusa UPDATE, DELETE e
TRUNCATE no próprio banco.

## Convivência de versões (o que foi provado)

| Combinação | O que acontece | Prova |
| --- | --- | --- |
| Portal antigo, servidor V3, primeira saída | Funciona como antes: "Cheguei", "Entreguei", "Voltei" pelas chaves determinísticas | `delivery-v3-rollout.e2e-spec.ts`, V3-MIG01 |
| Portal antigo, servidor V3, saída seguinte (tentativa 2+) | 409 `COURIER_CLIENT_OUTDATED` antes do recibo, sem mutação; "Recarregue a página" | V3-MIG01 (corrigido neste incremento) |
| Portal novo e antigo no mesmo link | O novo segue com o envelope v2; o antigo recusado só onde seria ambíguo | V3-MIG01 |
| Corrida despachada pela geração anterior (`attemptNo` 0) atravessando para a V3 | O "Entreguei" antigo e o portal novo convivem; o Recolher da V3 aplica o que ficou pendente; um movimento por item, um recebimento por conta | V3-MIG02 |
| Link durável numa corrida nova | O rascunho e o comando incerto da corrida velha não entram na nova; a intenção velha não atinge a tentativa nova | V3-RUN02 |
| Código anterior à V3 (`93616ec7`) sobre o schema N com fatos da V3 | Portal, Central, recibo, "Entreguei" e Recolher do N-1 funcionam; a conclusão física da V3 não se repete; nada da V3 é apagado | `scripts/drill-delivery-v3-code-rollback.mjs`, V3-MIG04 |

O portal novo só manda os campos novos a uma API que anuncia
`stop.attempt` (`apps/menu/src/courier/api.ts`, `commandKey` e
`commandBody`). Depois de um rollback, um portal da V3 aberto no celular
volta sozinho ao protocolo antigo na leitura seguinte. **Não ensaiado em
navegador:** um gesto criado antes da troca e reenviado depois leva os
campos novos, e o N-1 (`forbidNonWhitelisted`) pode recusar com 400. Nada é
aplicado pela metade; o entregador repete o gesto. Por isso o procedimento
manda recarregar o portal.

## Ordem de entrada (N-1 → V3)

1. Migrações (`prisma migrate deploy`). São aditivas e têm `lock_timeout`
   curto. Depois delas, o código N-1 continua servindo sobre o schema novo:
   é o mesmo estado que o ensaio de rollback exercita.
2. API da V3.
3. Web (Central) e menu (portal). Até o celular recarregar, o portal antigo
   fala com a API nova (primeira linha da tabela acima).

## Procedimento de rollback de código (V3 → N-1)

1. **Censo, por tenant com entregas, com a V3 no ar:**

   ```bash
   pnpm --filter api delivery:rollback-census --tenant=<id>
   ```

   Só leitura. Saída 0 é `GO`; saída 2 é `NO_GO`, com a contagem de cada
   bloqueio por filial. O rollback só segue com `GO` em todos os tenants.

2. **Drenar o que o censo barrar, com a V3 no ar.** Cada bloqueio é um
   estado que só a V3 entende:

   | Bloqueio | Por que o N-1 erraria | Como drenar |
   | --- | --- | --- |
   | `returningGoods` | Vê a parada "na rua" e aceita "Entreguei" numa entrega que não vai acontecer | Recolher a corrida (a comida volta) |
   | `redispatchedOpen` | O N-1 não distingue tentativa: o portal antigo reusa a chave da parada, e se a tentativa anterior usou a mesma chave o kernel do N-1 devolve aquele recibo e o gesto desta some calado (o defeito que o V3-MIG01 fechou na V3) | Terminar a tentativa e recolher |
   | `awaitingRedispatch` | O despacho do N-1 não soma tentativa; no roll-forward a V3 leria a declaração e a ocorrência da saída anterior como desta | Despachar pela V3 e terminar, ou cancelar |
   | `activeIncidents` | O N-1 não tem a tela; motoboy e loja perdem o fio | Resolver na Central |
   | `goodsWithCourier` | O Recolher do N-1 não recebe mercadoria | Recolher a corrida |
   | `unreadableDoorDeclarations` | A declaração de várias formas, parcial, não recebida ou revisada não está nas colunas antigas; o Recolher do N-1 acertaria o dinheiro errado | Recolher com a V3 (o acerto lê a tabela) |

   Não bloqueiam, e o relatório mostra: corridas abertas e entregues sem
   acerto (o Recolher do N-1 as fecha sem repetir a baixa da V3) e correções
   de contagem no recibo (o N-1 mostra a contagem original; a correção fica
   na tabela e volta a valer no roll-forward).

3. **Ensaiar o código-alvo sobre o schema atual:**

   ```bash
   TEST_DATABASE_URL=<banco local> node scripts/drill-delivery-v3-code-rollback.mjs \
     --target=<sha do alvo> --workdir=<fora do repositório> --report=<arquivo.json>
   ```

   O veredito precisa ser `CODIGO_N1_COMPATIVEL_COM_SCHEMA_N`.

4. **Rodar o censo de novo** logo antes da troca: entre o passo 1 e a troca,
   a operação continuou.

5. **Voltar só o código** (API, web e menu do alvo). O schema fica. Avisar
   os entregadores para recarregarem o portal.

6. **Depois da volta**, o N-1 atende; o que ele não mostra continua gravado:
   - revisões do recibo e correções de contagem;
   - ocorrências e o fio delas;
   - revisões do plano;
   - declarações da porta em detalhe.

   Os gatilhos da V3 continuam subindo a revisão do portal sob as escritas
   do N-1, então o contador chega coerente ao roll-forward.

7. **Roll-forward:** a mesma ordem de entrada. As migrações já estão
   aplicadas (`migrate deploy` não faz nada). As corridas despachadas pelo
   N-1 têm tentativa 0 e seguem pelo caminho legado da V3 (V3-MIG02). O
   Recolher da V3 lê primeiro a declaração da tentativa atual na tabela; sem
   ela, lê as colunas antigas, que é onde o N-1 grava. É por isso que o censo
   barra a parada que voltou para a fila: o N-1 a despacharia sem somar
   tentativa, e a declaração da saída anterior passaria por desta.

### O que este procedimento não muda

A regra geral de release continua: `scripts/rollback-drill.mjs deploy plan`
e `scripts/drill-artifact-rollback-local.mjs` classificam qualquer janela
com migração como rollback de artefato proibido. Este registro é a
evidência específica da janela da V3: o código anterior funciona sobre o
schema novo, sob o censo. Usá-lo em produção, abrindo exceção à regra
geral, é decisão do dono e não foi tomada aqui.

## Ensaios executados

| Data | HEAD | Alvo | Resultado | Evidência |
| --- | --- | --- | --- | --- |
| 28/09/2026 | `52dc1372` | `93616ec7` | `CODIGO_N1_COMPATIVEL_COM_SCHEMA_N`: 16 migrações sobrepostas (260 → 276); cenário 1/1; integração de entregas do N-1 66/66; chegada do N-1 12/12 | [`evidencias/rollback-codigo/ensaio-2026-09-28.json`](evidencias/rollback-codigo/ensaio-2026-09-28.json) |

Mutações conferidas no mesmo dia, todas revertidas:

- Sem as três guardas de baixa dupla no N-1 (o filtro de
  `stockConsumedAt`, a checagem no estoque e a de movimento duplicado), o
  cenário fica vermelho: o único do razão recusa o segundo movimento e o
  Recolher falha.
- Sem o filtro de tentativa atual no censo, ele conta 4 declarações ilegíveis
  em vez de 3.
