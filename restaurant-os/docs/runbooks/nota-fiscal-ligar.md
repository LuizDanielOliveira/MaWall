# Ligar a nota fiscal (NFC-e) de uma filial

Roteiro para a primeira filial que vai emitir NFC-e pelo MaWall, na ordem e
com quem faz cada passo. A nota é **opcional**: a filial vende sem ela e liga
quando quiser. Escrito em 17/10/2026 para a branch
`claude/clever-archimedes-2h4i5w`.

## O que o código faz hoje

| Peça | Situação |
| --- | --- |
| Cadastro fiscal da filial, códigos por categoria, CSV do contador | pronto (F1) |
| Emissão automática ao fechar a conta (mesa e balcão) | pronto (F3) |
| Emissão no despacho do delivery, só com o CPF do cliente | pronto (F3), pela passada |
| Contingência (SEFAZ fora do ar), com confirmação depois | pronto (a Focus emite offline; a passada confirma) |
| Cadastrar a filial na Focus pela tela (certificado + CSC) | pronto (F6) |
| Ligar e desligar a nota pela tela | pronto (F6) |
| Cancelar em até 30 min, com motivo | pronto (F4) |
| Notas do dia: abrir a nota (página com QR), cancelar, emitir de novo, CSV | pronto (F5) |
| Nota impressa em papel (QR no ESC/POS) | **não feito**: o link da nota substitui na Point Mini |
| Token de emissão de cada empresa guardado no cofre do MaWall | **não feito**, de propósito (regra T2): vai em variável de ambiente |

Nada disso foi provado contra a Focus de verdade: tudo é provado com a Focus
simulada (respostas da documentação pública) e Postgres real. **A primeira
nota em homologação é a prova que falta.**

## Passo a passo

### 1. Conta do MaWall na Focus — dono do MaWall

1. Conta criada (feito em 17/10/2026, período de teste).
2. **Confirmar com o comercial da Focus** que o plano permite a **API de
   Empresas** (cadastrar empresas de terceiros por API). Sem ela, o passo 4
   falha com "A Focus recusou a conta do MaWall" e cada empresa teria de ser
   cadastrada à mão no painel da Focus (o passo 5 continua igual).
3. Copiar o **token principal de produção** do painel (Tokens).

### 2. Variáveis no servidor (Railway) — dono do MaWall

Nos serviços que leem a nota (`api` e `worker`; os mesmos que já leem
`NFCE_ISSUANCE_*`). **Nunca** colar valores em chat, issue ou log.

| Variável | Valor | Para quê |
| --- | --- | --- |
| `FOCUS_NFE_MAIN_TOKEN` | token principal da conta | cadastrar empresas (passo 4) |
| `NFCE_ISSUANCE_ENABLED` | `true` | abre o teto global da nota |
| `NFCE_ISSUANCE_ENV` | `homologation` | começa só em teste |
| `NFCE_CERTIFICATION_STATE` | `HOMOLOGATION_CERTIFIED` | o boot recusa ligar sem isto |
| `FISCAL_XML_STORAGE_DRIVER` | `r2` (+ variáveis do bucket **privado**) | guardar o XML 5 anos |

Sem o armazenamento do XML a nota sai, mas o XML não é guardado (a passada
tenta de novo quando ele for configurado).

### 3. Dados do restaurante — dono do restaurante (com o contador)

- **Inscrição estadual** (sem ela não existe NFC-e);
- **certificado digital A1** (arquivo `.pfx` e senha);
- **CSC e ID do CSC** de homologação (site da SEFAZ do estado); depois, o
  de produção;
- regime tributário;
- **códigos fiscais por categoria** (NCM, CFOP, CSOSN/CST), confirmados pelo
  contador uma vez: pela tela ou pela planilha (CSV) na aba Nota fiscal.

### 4. Cadastrar na Focus pela tela — quem gerencia as configurações

Configurações → Nota fiscal:

1. preencher os dados da empresa (o CEP completa o endereço);
2. preencher os códigos por categoria (ou importar a planilha do contador);
3. no quadro **Ligar a nota fiscal**: escolher o `.pfx`, digitar a senha, o
   ID do CSC e o CSC; tocar em **Validar sem cadastrar** (a Focus confere sem
   criar nada) e depois em **Cadastrar na Focus**.

O certificado, a senha e o CSC vão direto para a Focus e não ficam no MaWall.
A tela mostra o **id da empresa** na Focus e o nome da variável do token, por
exemplo `FOCUS_NFE_TOKEN_HOMOLOGACAO_424242`.

### 5. Token da empresa no servidor — dono do MaWall

No painel da Focus, abrir a empresa recém-criada e copiar o **token de
homologação**. Na Railway, criar a variável com o nome exato que a tela
mostrou (`FOCUS_NFE_TOKEN_HOMOLOGACAO_<id>`), nos mesmos serviços do passo 2.
Enquanto ela faltar, a prontidão mostra a pendência "Configurar o token da
empresa" (do MaWall) e o botão de ligar fica apagado.

### 6. Ligar e testar em homologação — dono do restaurante, com você do lado

1. Com tudo verde, tocar em **Ligar nota fiscal**.
2. Fechar uma conta de teste no balcão (dinheiro ou Pix).
3. Em **Notas do dia**: a nota aparece como "Autorizada (teste)"; **Abrir
   nota** mostra a página da nota com o QR.
4. Testar o **Cancelar** (motivo com 15 letras ou mais) dentro de 30 min.
5. Baixar o **CSV do contador** e mostrar ao contador.

Nota em homologação não tem valor fiscal: é o ensaio.

### 7. Produção — depois do ensaio

1. Gerar o CSC de produção na SEFAZ e reenviar no quadro (o cadastro é
   atualizado na mesma empresa).
2. Copiar o **token de produção** da empresa para
   `FOCUS_NFE_TOKEN_PRODUCAO_<id>`.
3. Na Railway: `NFCE_ISSUANCE_ENV=production` e
   `NFCE_CERTIFICATION_STATE=PRODUCTION_CERTIFIED`.
4. No cadastro da empresa, trocar o ambiente para Produção.

## Se algo der errado

| O que aparece | O que fazer |
| --- | --- |
| "A conta do MaWall na Focus ainda não está configurada" | falta `FOCUS_NFE_MAIN_TOKEN` (passo 2) |
| "A Focus recusou a conta do MaWall" | plano sem API de Empresas ou token errado (passo 1) |
| "A Focus recusou o certificado" | arquivo, senha ou validade do `.pfx` |
| Pendência "Configurar o token da empresa" | passo 5 |
| Nota "Recusada" com código `SEFAZ_xxx` | o texto diz o que corrigir (quase sempre um código fiscal); corrigir e **Emitir de novo** |
| Nota "Em contingência" | a SEFAZ estava fora; a passada confirma sozinha quando ela voltar |
| "Passou o prazo de 30 minutos" | cancelar já não é possível pelo MaWall; falar com o contador |
