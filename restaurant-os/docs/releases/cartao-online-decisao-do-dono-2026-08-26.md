# Cartão online no link público — decisão do dono

**26/08/2026.** `PUBLIC_CARD_ONLINE` sai de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`.

**Isto não é um certificado.** É a decisão que o próprio bloqueio pedia, tomada
por quem o bloqueio nomeava como dono. Mesmo formato do Pix (25/08/2026) e do
INT-01 (16/08/2026); explicitamente **não** o formato do DL-01, que foi
certificação de verdade.

---

## Não havia o que certificar

`BLK-CARD-001` nunca foi `NOT_CERTIFIED`. O registro em
`docs/program/blockers.md` sempre disse outra coisa:

> **Estado/dono:** `BLOCKED_EXTERNAL_CONTRACT` · Owner/Payments/Legal
> **Ação humana:** aprovar provider/modelo, KYC, 3DS, antifraude e escopo PCI.

E o comentário no código dizia a parte que importa com todas as letras: *"nenhum
teste, nenhum documento de aceite e nenhuma prova técnica escrita aqui dentro
consegue fechar esse bloqueio"*. Não era fila, não era homologação, não era
evidência faltando. Era uma decisão esperando o dono.

O dono decidiu em 26/08/2026, ao ser perguntado diretamente se queria ligar.

---

## Duas coisas mudaram entre a parede ser escrita e a decisão ser tomada

E as duas barateiam exatamente o que estava sendo decidido.

### 1. O provedor

A parede foi escrita quando o trilho de cartão era PagBank, cuja habilitação de
cartão era uma fila externa de verdade. O trilho hoje é **Mercado Pago por OAuth
de filial**, e o Checkout API não tem esse portão: a credencial de produção
transaciona. Do bloqueio original, o que sobrava mesmo era a decisão.

### 2. O escopo PCI — que era o item mais caro da lista

Com **Secure Fields**, número, validade e CVV moram em iframes do provedor. Não
há `value` acessível, não há evento que carregue o valor, não há `ref` que aponte
para dentro. O PAN não passa pelo servidor **nem pelo nosso JavaScript** — só o
BIN (6 dígitos) atravessa, e a saída é um token de uso único.

A prova disso deixou de ser sobre o *comportamento* do nosso código e passou a
ser sobre a *arquitetura*: sumiram junto `detectBrand`, `passesLuhn`,
`maskCardNumber` e a tabela de bandeiras — código que existia para tocar em
dígitos que agora nunca chegam.

Isso põe a operação no regime PCI mais leve que existe. Era justamente "escopo
PCI" que o bloqueio mandava aprovar.

---

## O risco aceito, nomeado

**Cartão não presente tem chargeback, e o cartão digitado no link é isso.** O
cliente pode contestar a compra depois de receber a comida.

O que isso significa na prática, e por que o desenho já distribui o risco onde
ele pertence:

- **O chargeback cai na conta do Mercado Pago da FILIAL**, que é quem recebeu o
  dinheiro. Não na conta do MaWall — a credencial pertence a quem recebe, e o
  dinheiro nunca passa pela plataforma.
- **O antifraude é o do provedor.** Não escrevemos regra própria e não pretendemos.
- **Não há 3DS obrigatório.** No Brasil o desafio do emissor é opcional na maior
  parte dos casos, e quando ele vem, ver a pendência abaixo.

**Quem aceitou:** o dono, em 26/08/2026, depois de a ressalva do chargeback e a
ausência do 3DS terem sido levantadas explicitamente na mesma conversa.

---

## O que este trilho tem que o Pix não tinha quando saiu da parede

Vale registrar, porque inverte o argumento que segurou o Pix.

A decisão do Pix (18/08 e 25/08) aceitou um buraco real: **não havia conciliação
D+1** porque o PagBank não expõe endpoint de extrato, e `feeCents` nascia nulo.

No Mercado Pago **isso não acontece**. `/v1/payments` devolve `fee_details`, e o
adapter soma as taxas na consulta:

| | Pix no PagBank (25/08) | Cartão no Mercado Pago (26/08) |
|---|---|---|
| taxa da transação | ❌ nenhum campo | ✅ `fee_details` somado em `feeCents` |
| data de liquidação | ❌ | ✅ |
| conta que recebeu | ✅ `accountRef` | ✅ `accountRef` |

O cartão sai da parede em posição **melhor** de conciliação do que o Pix estava
quando saiu da dele.

---

## Pendências declaradas — o que sair da parede NÃO inventou

**1. O POST do desafio 3DS não está implementado.**
Quando o emissor pede confirmação, a loja diz *"o banco pediu confirmação"* e
manda usar outra forma. Código 402 próprio, diferente do da recusa, justamente
para o cliente não trocar de cartão quando o cartão dele estava bom.

É **venda perdida numa minoria de casos — nunca um desfecho errado, nunca
dinheiro em lugar errado.** O formato exato do envio depende de detalhe do
provedor, o iframe abriria no domínio do banco emissor (que nenhuma CSP nossa
enumera) e a API deliberadamente não publica a URL para o navegador.

**2. Nada foi medido contra conta real com cartão habilitado.**
Os cabeçalhos dos adapters distinguem, com todas as letras, o que foi medido do
que veio do contrato publicado. O Pix foi medido contra o sandbox real; o cartão
não foi medido contra nada.

**3. `application_fee` não está implementada.**
A taxa de plataforma retida em cada transação — que é como o MaWall ganha sem
tocar no dinheiro dos lojistas — é um campo no adapter que já existe e ainda não
é preenchido. Enquanto isso, cada venda de cartão credita a filial integralmente
e a plataforma não retém nada.

---

## O que NÃO mudou com esta decisão

**`PUBLIC_CARD_ONLINE` continua nascendo `false`.** Sair da parede torna
**possível** ligar; não liga nada sozinho. Ausência de configuração nunca liga
dinheiro — a prova de fail-closed com env vazia continua exigindo `false`.

**A filial ainda precisa do vínculo.** Sem conta Mercado Pago autorizada por
OAuth e com chave pública gravada, `CardOnlineProviderRegistry.for(escopo)`
recusa tipado, antes de qualquer byte sair. Não há provedor `default` para cair
dentro.

**A política local da filial é a segunda chave.** A capability global abre a
porta; a filial ainda decide se oferece cartão na loja dela.

**`TERMINAL_PAYMENTS` continua atrás de `BLK-TEF-001`.** A maquininha é
`BLOCKED_HARDWARE`, e a evidência que fecha aquele bloqueio não é um teste: é
venda, cancelamento, **queda**, retomada e settlement em aparelho real. Nada
nesta decisão a solta.

**`CARD_ONLINE` continua fora de `reconciliationMethods`.** O operador nunca
confere na gaveta dinheiro que está no gateway.

---

## O livro do programa não foi editado à mão, e isso é deliberado

`docs/program/blockers.md` **não** foi tocado por esta decisão, embora seja onde
`BLK-CARD-001` mora.

A primeira versão deste trabalho editou aquele arquivo à mão. O
`check-program-truth` reprovou — e reprovou com razão. Aqueles documentos se
declaram uma **projeção de um control plane somente-leitura**, e o gate confere
duas coisas que uma edição manual não consegue honrar: a ancoragem do baseline
(`current-state.md` está 121 commits atrás do HEAD, teto 25) e a rederivação do
digest. O próprio gate avisa que *"reancorar sem reler reprova na checagem de
rederivação"* — ou seja, não existe meia-regeneração honesta.

Pior: editar `docs/program/**` faz o classificador do CI **ligar** o
`check-program-truth` no check obrigatório. Uma edição bem-intencionada no
ledger transformou um vermelho que morava no job manual num vermelho que
bloqueia o merge — sem consertar nada.

Então o registro autoritativo da decisão é **este arquivo**. O ledger do
programa há de ser re-derivado do control plane pelo dono, com os passos que só
rodam no WSL dele, e aí `BLK-CARD-001` passa a refletir a aprovação de
26/08/2026 pela via que aquele documento reconhece.

**E aprovar não é homologar.** A evidência que o registro do blocker exige
(auth/capture/3DS/refund/chargeback/settlement homologados) **não** foi
produzida. O que mudou foi a parede de catálogo, pela decisão de quem o próprio
blocker nomeia como dono.

---

## Critério de reversão, escrito antes

A entrada volta para `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` se qualquer uma
destas acontecer:

1. **Uma cobrança autorizada não creditar a conta da filial** que a linha diz em
   `accountRef`. Esta é a invariante que o trilho inteiro existe para garantir.
2. **Uma recusa aparecer como aprovação para o cliente**, ou vice-versa — o
   desfecho errado é pior que a venda perdida.
3. **`CHALLENGE` liquidar como `AUTHORIZED`.** O quarto desfecho existe para não
   ser confundido com os outros dois; se ele for, a parede volta.

**Kill-switch rápido**, que não é reversão definitiva: `PUBLIC_CARD_ONLINE=false`
na env de produção. Por desenho, isso não invalida a evidência de release.

A reversão **definitiva** toca os mesmos oito pontos que o canário do Pix
mapeou — a lista está no cabeçalho de
`services/api/src/config/release-capabilities.spec.ts`, e ela existe justamente
para que alguém consiga fazer isso com pressa, de madrugada, sem redescobrir o
caminho.
