# Entrada externa — o que só você pode fornecer

> **HISTÓRICO** — baseline declarado: `main@d303acceccaf5fd116e986909709a283d9aa2390`. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../../README.md).

Baseline: `main@d303acceccaf5fd116e986909709a283d9aa2390`. Decisão de release: `NO_GO`.

Este documento existe porque o trabalho de engenharia interno chegou ao teto em
vários pontos e o que falta não é código: é credencial, contrato, hardware,
autoridade produtiva ou decisão de negócio. Cada item abaixo diz exatamente o
que entra, onde configurar, o que **não** fazer, qual teste roda em seguida e
qual evidência fecha o bloqueio.

## Regra de segurança que vale para todos os itens

- **Nunca cole valor de segredo no chat.** Configure direto no provedor, no
  Railway ou no cofre da aplicação. O agente precisa apenas do aviso "está
  configurado", nunca do valor.
- Toda credencial nova nasce com a capacidade **desligada** (`enabled=false`,
  `kill_switch=true`). Ligar é uma segunda decisão, com aprovação JIT própria.
- Sandbox primeiro, produção depois. Chegar credencial não autoriza efeito real:
  cobrança, mensagem, pedido e documento fiscal exigem aprovação JIT por ação.
- Homologação de um provedor/UF/dispositivo **não** certifica os demais.

---

## 1. Backup e restore — `BLK-BACKUP-001`

**Escopo explicitamente seu.** O agente não contrata, não configura, não migra,
não apaga e não restaura backup produtivo.

O repositório já tem o ensaio local (`pnpm db:backup:drill`, documentado em
[backup-e-restore.md](../../../backup-e-restore.md)), que prova dump→restore em banco
descartável. Isso **não** prova cópia externa nem recuperação de produção.

O que precisa chegar:

| Item | Detalhe |
|---|---|
| Provedor de backup externo | Fora do domínio de falha do banco primário |
| Retenção e object lock | Alinhados ao RPO e à LGPD |
| Custódia da chave | Fora do repositório; quem tem break-glass |
| Janela autorizada de restore | Ambiente isolado, nunca apontando para produção |
| Observador humano | Pessoa que acompanha e assina o drill |

Teste que roda quando chegar: restore em ambiente isolado, cronometrado, com
reconciliação de dinheiro, contagens e isolamento de tenant.

Evidência que fecha: ID do backup usado, timestamps de início/fim, **RPO e RTO
medidos**, relatório de hash/contagem e runbook assinado.

Enquanto estiver aberto: `G1` não fecha, e portanto piloto e GA continuam
bloqueados por dependência, não por opinião.

---

## 2. Tokens e credenciais

### 2.1 Mapbox — `BLK-MAPBOX-001`

| Campo | Valor |
|---|---|
| Variáveis | `MAPBOX_TOKEN` (servidor), `MAPBOX_PUBLIC_TOKEN` (navegador, precisa ser `pk.*`) |
| Onde configurar | Railway → serviço da API e serviço web; token público também no build do front |
| Decisão sua | Política de geocoding persistido (licença) e teto de custo mensal |

Cuidados que o código já cobra: o schema recusa token não público na variável do
navegador; o gate de segurança do bundle procura `sk.*` vazado. O que falta é o
token real, a restrição por URL no painel da Mapbox e a decisão de licença.

Primeiro teste: mapa e geocoding retornam 200 com o token restrito; fallback
respeita o limite do Nominatim; nenhum `sk.*` aparece em bundle, source map ou log.

Fecha com: token antigo **revogado** após validação do substituto, métricas de
custo dentro do limite, decisão de licença registrada.

### 2.2 Pix / PagBank — `BLK-PIX-001`

| Campo | Valor |
|---|---|
| Variáveis | `PAGSEGURO_TOKEN`, `PAGSEGURO_ENV` (`sandbox` → `production`) |
| Onde configurar | Railway → serviço da API |
| Decisão sua | Merchant, KYC concluído, política de tarifa/limite/estorno |

Comece obrigatoriamente em `sandbox`. A ida para `production` é uma aprovação JIT
separada, com limite de valor por filial.

Primeiro teste: cobrança real de baixo valor, callback perdido recuperado por
consulta independente, estorno e reconciliação D+1 fechando por centavo.

Fecha com: IDs do provedor sanitizados, o drill de callback perdido e o
relatório D+1 conciliado.

### 2.3 E-mail transacional — `BLK-EMAIL-001`

| Campo | Valor |
|---|---|
| Precisa | Provedor (SES/Resend/equivalente), domínio remetente, acesso ao DNS |
| Onde configurar | Painel do provedor + zona DNS do domínio |
| Decisão sua | Domínio, política de retenção e supressão |

Não há variável no schema ainda porque o serviço de e-mail é `ABSENT` no
baseline: o adapter e os templates são construídos antes, desligados.

Primeiro teste: SPF, DKIM e DMARC válidos; bounce e reclamação alimentando a
lista de supressão; retry não gerando duas mensagens.

### 2.4 iFood — `BLK-IFOOD-001`

| Campo | Valor |
|---|---|
| Segredo | `clientSecret` vai para o **cofre** (`SECRETS_MASTER_KEY`), não para variável de ambiente |
| Variável de flag | `IFOOD_WEBHOOK_ENABLED` (nasce `false`) |
| Onde configurar | Portal Developer iFood + cofre da aplicação |
| Decisão sua | Merchant de produção, endpoint HTTPS público, allowlist de IP |

Este é o bloqueio mais caro: exige **três homologações** distintas (Order,
Logistics, Financial), não uma. Sandbox já está provado no código; homologação e
merchant real não.

Fecha com: matriz de capacidades aprovada pelo parceiro, pedido real controlado
ponta a ponta, write-back e settlement reconciliados.

### 2.5 Meta / WhatsApp — `BLK-META-001`

Precisa de Cloud API ou BSP, Business Verification concluída, número dedicado,
templates aprovados e DPA. Nada disso é código. Automação via WhatsApp Web é
proibida pelo contrato do programa.

---

## 3. Autoridade produtiva (você aprova, o agente executa sob JIT)

### 3.1 Proteção da branch `main` — `BLK-GITHUB-GOV-001`

**Este é o bloqueio de maior alavancagem — e agora tem preço conhecido.** Em
06/08/2026 a tentativa de aplicar o ruleset retornou:

> `403 — Upgrade to GitHub Pro or make this repository public to enable this feature.`

Rulesets e branch protection em **repositório privado** exigem plano pago. A
decisão é sua, entre duas opções:

1. **GitHub Pro** (~US$ 4/mês na conta pessoal) — mantém o repo privado e
   habilita rulesets; ou
2. **tornar o repositório público** — de graça, mas expõe o código do produto.

Enquanto nenhuma das duas acontecer, o teto de todas as capabilities segue
sendo evidência de CI sem revisão imposta.

Duas limitações adicionais de conta única, já descobertas e documentadas em
[protecao-de-branch.md](protecao-de-branch.md):

- o GitHub **proíbe o autor aprovar o próprio PR** — exigir 1 aprovação de Code
  Owner num repositório de uma pessoa só bloquearia qualquer merge para sempre.
  O degrau imponível hoje é: PR obrigatório + checks obrigatórios + bloqueio de
  force-push. Revisão por segunda pessoa exige segunda conta;
- o arquivo [`.github/CODEOWNERS`](../../../../../.github/CODEOWNERS) já está criado e
  fica **advisory** até o enforcement existir.

Fecha com: plano ativo, ruleset aplicado (o comando pronto está no doc acima), e
um PR de teste que fica bloqueado sem checks.

### 3.2 Destino humano de alertas — `BLK-ALERT-OWNER-001`

Precisa: canal de destino, escala de plantão, severidades, horários e política de
escalonamento. Variável relacionada: `ALERTS_ENGINE_ENABLED` (hoje `auto`,
observado desligado em produção).

Fecha com: alerta sintético que chega a uma pessoa, é reconhecido e encerrado
dentro do SLA, mais o *dead-man switch* provando que o próprio pipeline de alerta
não morreu em silêncio.

### 3.3 Tenant guard em `enforce` — `BLK-TENANT-ENFORCE-001`

Variável: `TENANT_GUARD_MODE` (`log` → `enforce`). Hoje em `log`: uma violação é
registrada **e o dado ainda é entregue**.

Precisa da sua autorização para: janela de observação, critérios de abort e
canary por tenant/filial. Nunca ligar direto para todos.

### 3.4 DLQ — `BLK-DLQ-AUTH-001`

Precisa: janela, snapshot/backup prévio, comandante do incidente e aprovação por
classe/lote. **Retry-all é proibido** — a fila pode conter efeitos financeiros
externos.

---

## 4. Decisões de negócio (não são código)

| Bloqueio | Decisão pendente |
|---|---|
| `BLK-PRICING-001` | Oferta, implantação, mensalidade, limites, repasse de custo, suporte incluído |
| `BLK-PRIVACY-001` | Bases legais, retenção, DPA e suboperadores, responsável nomeado |
| `BLK-DESIGN-PARTNERS-001` | 3–5 restaurantes qualificados; 1 unidade piloto com patrocinador |
| `BLK-BILLING-001` | Provedor de cobrança SaaS, planos, trial, inadimplência, suspensão |

---

## 5. Contratos, hardware e auditoria externa

| Bloqueio | O que falta |
|---|---|
| `BLK-FISCAL-001` | Provedor fiscal, CNPJ/emitente, primeira UF, regime, CSC, certificado A1, contador responsável |
| `BLK-TEF-001` | Decisão Stone/SiTef/PayGo, SDK, kit de homologação, pinpad físico |
| `BLK-CARD-001` | Provedor, merchant of record, KYC, escopo PCI aprovado |
| `BLK-MARKETPLACE-002` | Contrato e sandbox do segundo marketplace — só depois do iFood estável |
| `BLK-HARDWARE-LAB-001` | Modelos reais de impressora, balança, tablet, terminal (emulação não certifica) |
| `BLK-PENTEST-001` | Contratação de pentest independente, escopo e regras de engajamento |

---

## 6. Ordem recomendada de chegada

A ordem importa porque um item destrava muitos outros:

1. **Proteção da branch `main`** — barato, e é o que permite qualquer capability
   sair de `LOCALLY_PROVEN`. Sem isso o resto do programa fica com teto.
2. **Backup externo + restore medido** — destrava `G1` e, por consequência,
   qualquer piloto com dado real.
3. **Destino de alertas** — completa a operação recuperável junto com o backup.
4. **Mapbox** — barato, fecha um P0 de segredo exposto.
5. **Pix sandbox** — abre a jornada de recebimento antes de qualquer marketplace.
6. **Design partner** — sem restaurante real, `G2` em diante é teoria.

Fiscal, TEF, cartão, hardware e segundo marketplace são deliberadamente os
últimos: o gate estratégico `GATE-SUITE-001` está fechado e só abre com demanda
repetida comprovada, capital e capacidade de suporte.
