# R4: correções das revisões e prova final (03/10/2026)

Ramo `fix/loja-v5-r4`, base `93533cfd`, com a R4 não commitada por cima. Tudo no mesmo checkout. Não fiz commit, push, stash, checkout nem `pnpm install`, e não toquei na Railway. Navegadores e `gate:local` rodaram sob o semáforo `r3-browser.lock` (rótulo `r4-fixer`, renovado a cada 3 min). A trava foi devolvida às 15:02 sem Chrome vivo. A árvore ficou idêntica do início ao fim da prova (sha `aa8be007…`, antes e depois).

**Veredito: verde depois das correções.** Corrigi os 4 majors da UX, todos os menores seguros e as notas P2, P3 e P6 de pagamento. Duas pré-checagens no navegador acharam 3 defeitos novos, que consertei antes da prova final (§1.7).

## 1. Correções

### 1.1 Checkout do cartão recusado (UX M1, m1, m2; pagamento P3) — diff para a revisão de pagamento
- **M1 (rodapé)**. Antes, o rodapé repetia "Pagar com cartão" depois de uma recusa por valor ou por dado. Agora, com a recusa aberta, ele faz o mesmo que a saída do bloco, como já acontece no cupom recusado:
  - **valor**, só para o total recusado (o estado guarda `cents`): "Trocar para Pix" ou "Escolher outra forma de pagamento";
  - **dado**: "Corrigir dados", ou "Escolher parcelas" quando o problema são as parcelas;
  - **token ausente**: "Digitar de novo";
  - **emissor, genérico e API antiga**: continua "Pagar com cartão", porque tentar de novo ali é legítimo.
- **m1 (Corrigir dados)**. Nos motivos de dado, a página do cartão reabre **sem remontar**: nome, CPF, e-mail e campos seguros continuam lá. O foco vai ao campo do motivo: CPF, e-mail ou a parcela escolhida (`:checked`).
- **m2 (rótulo neutro)**. O rótulo virou "Digitar de novo". A primeira versão, "Digitar cartão de novo", quebrava em 2 linhas a 390 px e o gate pegou.
- **P3 (e-mail do pagador)**. A premissa não vale para cartão novo: o e-mail mora no próprio formulário (`CardPaymentForm` → `seal`, `payerEmail: fields.email`). O servidor só usa outro e-mail no cartão salvo (`payment-charges.service.ts:2978-2980`). Por isso o `PAYER_EMAIL` reabre o formulário com o foco no e-mail.
- **Quando um token é selado**: só no toque em "Pagar", como antes.
  - Depois de uma recusa por valor ou por dado, o rodapé deixa de oferecer o selo, que antes repetia a recusa e abria um ticket recusado a cada toque.
  - "Corrigir dados" sela depois um token novo dos **mesmos campos montados**. É o mesmo caminho que o cartão salvo e a nova tentativa do emissor já usam.
  - Payload, chave, `sendFrozen`, `submit` e os blocos `[freeze:…]` não mudaram.
  - Diff inteiro: `r4-final-diff-checkout-e-cartao.diff`.
- **`CardPaymentForm` perdeu o ramo v4** (`experience=false`): o `<select>` de parcelas e as classes antigas. Os três lugares que montam o formulário passavam `experience`, então nenhum cliente chegava ao ramo v4. Isso pagou os bytes do rodapé. Não houve nenhuma mudança em `seal`, SDK ou tokenização.
- **Provas**:
  - percurso novo `card-online-refused-data` (CPF, causa 2067);
  - asserções `MENU_CARD_REFUSAL_FOOTER_LOOP` e `MENU_CARD_FIX_LOST_DATA`;
  - testes de comportamento: as 8 famílias, o rodapé de cada uma, a recusa por valor valendo só para aquele total, e o formulário real (CPF mantido, foco, nenhum envio e nenhum token a mais);
  - `pub03-contract`: a frase de PAYER_DOCUMENT do gate é igual à da API.

### 1.2 Acompanhamento do cartão recusado (UX M2, m3, m4; pagamento P2)
- **O botão principal**: "Pedir de novo" (`onReorder`) sempre que os itens estão no aparelho. O Pix só vem pré-escolhido se a filial recebe Pix. Sem itens no aparelho, o botão principal é "Fazer outro pedido", uma vez só (antes era só o link pequeno).
- **O corpo**: "Nada foi cobrado. Peça de novo com Pix ou outro cartão." na filial com Pix, e "…com outro cartão." na filial sem Pix.
- **Quem decide que o pedido foi recusado**: o `DoneScreen` (`view.refused`, só na revisão ou num desfecho ruim). O `TrackingScreen` não reinterpreta. No pedido recusado somem copiar link, compartilhar, "Guarde este link" e "Cancelar pedido"; isso cobre a corrida PENDING_REVIEW + CARD_REFUSED.
- **Gate**:
  - estado novo `acompanhamento-recusado-sem-pix`, com `forbid` /Pix/;
  - os dois estados semeiam total R$ 32,00 e código A12 (`expectHeader`), exigem `expectCta` = "Pedir de novo" e proíbem R$ 0,00 e as ações de pedido vivo;
  - o caso k2 da recuperação exige "Fazer outro pedido" como botão grande e nenhuma ação de pedido vivo.

### 1.3 Clube (UX M3) e defeito novo do botão
- **O texto padrão** virou "Peça e troque seus pontos por recompensas.", com **2 linhas medidas a 360**. Mudou nos três lugares que precisam ficar iguais (API `storefront-loyalty-teaser.ts`, loja `loyalty-teaser.ts`, painel pt-BR e en-US) e também no fixture da loja Design e no script de medida. Um contrato novo prende os três lugares iguais.
- **O aviso do painel continua coberto**:
  - o estado `clube-banner` agora espera 2 linhas;
  - o estado novo `clube-banner-passa` digita o texto antigo e espera 3, com a linha de aviso.
- **Defeito que o estado novo da loja `clube-padrao` achou**: o botão "Conhecer o Clube" quebrava em 2 linhas a 360 (`max-width:62%`). Agora o rodapé do teaser quebra a linha, e não o rótulo (`flex-wrap`).
- **Ajustes da medida no painel**:
  - a largura do `clubButton` foi medida de novo: 130,5 → 240 px (o script ganhou `fill`);
  - a impressão digital da CSS foi repinada depois da medida: 1.424 frases, 0 divergência;
  - no editor do Clube, o rascunho com o aviso passava 4 px da gaveta a 1280×640. O espaço entre blocos foi de .5 para .375rem na faixa de densidade.
- **Lojas que já salvaram o texto antigo** continuam com ele. Não li a produção (§5).

### 1.4 Banner campo a campo (UX m5)
- `messageLinesProbe` mede chamada, título e subtítulo separadamente, a mesma unidade do painel. O banner com link entra em `COMPOSITE_BUTTON`, que vale só para as regras de botão.
- Estado novo `vitrine-banner` (1, 2 e 2 linhas), com `expectMeasured`: o estado reprova se a sonda não mediu o campo.
- A frase do Clube também passou a ser medida.

### 1.5 Painel (UX m6, m7, M4)
- **m6**: a prévia diz o aviso de fechada como a loja, incluindo a pausa ("Fechado · abre hoje às HH:MM" / "Veja o cardápio e peça quando abrir."). O dia da semana vem do dicionário (`storefrontWeekdayIndex`), porque o contrato de regionalização proíbe `Intl` com 'pt-BR' fixo.
- **m7**: com 2 linhas e a última passando de 85% da largura, o chip diz "2 linhas (no limite)" e a frase para leitor de tela avisa que um iPhone pode quebrar em 3. A frase de aviso virou "No celular: N linhas. O máximo é 2.", curta para caber no editor do Clube. `usePhoneLines` agora devolve `{lines, edge}`.
- **M4**: o pacote `r4-admin-regressoes/index.html` (e o gerador em `ferramentas/`) ganhou no topo o bloco "Para você decidir":
  - 4 cartões, cada um com a tela de hoje, o que mudou e por quê, e uma pergunta só: "Responda 'aceito os 4'…";
  - os 25 cartões descem para "Detalhes técnicos", dobrados;
  - a página diz que a foto de referência foi ajustada à mão em 03/10 (131 telas);
  - altura: 44.805 → 2.141 px a 390, e 950 px a 1280, que é uma tela só. Capturas em `r4-final-pacote/`.

### 1.6 API
- **Mesa**: "Peça à equipe para abrir a mesa." e "Não achamos esta mesa: leia o QR.", a mesma voz da home da loja. O spec da mesa foi ajustado.
- **P6**: o comentário do pino do manifesto agora diz que, no Pix, `providerCauses` não tem leitor. Sem repino.

### 1.7 Bytes que pagaram as correções
Os pedaços `api-order-context` e `table-lifecycle` (só a mesa, sempre por `import()`) viraram um grupo só: −212 B. Somado ao ramo v4 do cartão (−99 B), isso cobriu o rodapé (+202 no CheckoutScreen) e a entrada (+70).

## 2. Rejeitado ou registrado
- **P3**: parcialmente rejeitado, com evidência (§1.1).
- **"Mesa" + dica "Nada foi cobrado. Ajuste e envie de novo."**: essa dica mora em `checkout-failure.ts`, que é congelado. O fluxo da mesa mostra o título sozinho (`setTableError(caught.message)`), então hoje a dupla não aparece. Não mexi.
- **A recusa por valor no acompanhamento sugere "outro cartão"**: aceito e registrado, como a própria revisão sugeriu (é raro, e o 402 normalmente chega).
- **P4**: registro para o dono.
- **P5**: herdado, sem exposição nova.

## 3. Prova final, rodada uma vez com a trava (recibos `r4-final-*`)

| Comando | Resultado |
|---|---|
| `gate:local -- --required` | **53/53** em 37,8 min, exit 0. API 741 suítes, 10.688/10.688; lint 285/285, dívida 880; front 3.944/3.944; loja 1.475/1.475; integração 145 suítes, 1.187/1.187 (820 s); conta nova OK |
| Loja beta | PASS: 10 percursos, 11 superfícies, 0 violação |
| Loja online | PASS: 20 percursos, incluindo o novo `card-online-refused-data` (celular e computador); 33 superfícies, 0 violação |
| Loja link público | PASS: 16 percursos, 25 superfícies, 0 violação |
| Estados de mensagem | **20 estados, 60 medições, 0 violação, 60 capturas** |
| PUB-03 | CLS 0 nos 42 cenários. INP (mediana) 40 ms a 360, 32 a 390, 48 em CPU lenta, 96 no extremo |
| Recuperação de pagamento | PASS, 4 casos: 1 pedido, 1 cobrança, mesma chave e reenvio sem token em todos. O k2 diz "Cartão recusado"; corpo com 2 linhas e 0 violação a 390 e 360 |
| CSP (P1) | O documento recuperado continua exigindo 0 violação. A `inline` fica no documento do formulário, que a recarga descarta, e o gate principal só conta `blockedURI` http(s). Nenhuma tolerância nova |
| Cupom | 11/11 |
| Recuperação de deploy | 4/4 |
| Operações no celular | 4/4 |
| Motoboy | PASS |
| Linhas no celular | 1.424 frases, 0 divergência |
| Painel `--route=/app/settings` | PASS, 233 estados (8 novos), 0 falha |
| Painel inteiro, claro e escuro | 0 falha de qualidade. As mesmas 25 regressões estruturais da R4, iguais texto a texto (`r4-final-web-browser-regressoes-vs-r4-gate.txt`) |
| Monitor sintético | 24/24 |

## 4. JS da loja e teto
- **JS total: 246.220 B**, contra o teto de **246.246**, que não mudou (−26).
- Entrada: 92.310 B, contra a catraca de 93.715.
- CSS: 54.984 B, contra o teto de 96 KiB.
- Por pedaço: CheckoutScreen +202, entrada +70, DoneScreen +15, CardPaymentForm −99, mesa −212.

## 5. Migrations e o que fica para o dono

**Migration**: nenhuma nova minha. Só a da R4, `20261003120000_loja_r4_agendamento_desligado`, aplicada no deploy via `migrate deploy`. Ela desliga o agendamento **no deploy**, e não 48 h depois (P4). Uma aba antiga que ainda ofereça agendar lê "Esta loja não aceita agendamento. Peça para agora.", e nada é criado nem cobrado.

**Para o dono**:
1. **Revisão de pagamento** do diff `r4-final-diff-checkout-e-cartao.diff` e dos 3 repinos da R4, que não mudaram.
2. **As 25 regressões**: responder no pacote ("aceito os 4" ou a tela a consertar).
3. **Clube salvo no banco**, se quiser trocar o texto antigo onde ele foi gravado:
   - contar: `SELECT count(*) FROM "BranchSettings" WHERE "publicLoyaltyTeaser"->>'description'='Peça o que você gosta e troque seus pontos por recompensas.';`
   - trocar com `jsonb_set` para "Peça e troque seus pontos por recompensas.".
4. **"Confirmar" da página do cartão** com o teclado aberto: é decisão de desenho.
5. **"Pedir de novo"** só aparece com a memória do aparelho ligada. Sem ela, o botão grande é "Fazer outro pedido".
6. **`delivery-pin-adjust`**: ainda precisa ser medido de novo com o token do Mapbox.
7. **Cartão salvo com recusa por dado**: não destrava o "Confirmar" no reabrir. É um caso de borda; o rodapé ainda oferece a correção primeiro.

## Pendências (do fixer)

- Revisão de pagamento do diff r4-final-diff-checkout-e-cartao.diff (rodapé após recusa, 'Corrigir dados' sem remontar, ramo v4 removido do CardPaymentForm) e dos 3 repinos da R4 antes do merge
- Dono: responder 'aceito os 4' (ou a tela a consertar) no pacote r4-admin-regressoes/index.html; a regravação da baseline roda no contêiner Linux
- Dono: lojas que salvaram o texto antigo do Clube seguem com ele; SQL de contagem/troca no relatório; leitura de produção não feita (exige autorização)
- Dono (P4): a migration 20261003120000_loja_r4_agendamento_desligado desliga o agendamento no deploy, não 48 h depois
- Produto: 'Confirmar' da página do cartão fica abaixo da dobra com o teclado aberto
- 'Pedir de novo' depende da memória do aparelho; sem ela a saída é 'Fazer outro pedido'
- Dica congelada 'Nada foi cobrado. Ajuste e envie de novo.' (checkout-failure.ts) emendaria os títulos da mesa se um código de mesa chegasse ao fechamento online — hoje o fluxo da mesa mostra o título sozinho
- Cartão salvo + recusa por dado: reabrir a página não desfaz o 'Confirmar' (borda)
- delivery-pin-adjust: entradas da catraca só se re-medem com VITE_MAPBOX_PUBLIC_TOKEN
- r4-final.md não foi escrito pelo subagente (o harness recusa arquivo .md de relatório); o texto completo está no summary para o agente pai gravar
