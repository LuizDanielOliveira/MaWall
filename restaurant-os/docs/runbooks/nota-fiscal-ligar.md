# Ligar a nota fiscal (NFC-e) de uma filial

Roteiro para a primeira filial que vai emitir NFC-e pelo MaWall, na ordem e
com quem faz cada passo. O modulo e ativado por filial; deixa-lo desligado
nao dispensa a emissao fiscal exigida para a operacao. Escrito em 17/10/2026 para a branch
`codex/fiscal-focus-20261017`, continuando `claude/clever-archimedes-2h4i5w`.

Este roteiro e da **NFC-e (modelo 65) do restaurante**. Uma empresa de
software emitir NFS-e de servicos pela prefeitura nao comprova habilitacao
para NFC-e. O cartao CNPJ preenche o cadastro, mas nao substitui a IE, o
credenciamento estadual nem o CSC.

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
| DANFE na tela e impressora termica, com QR | implementado; impressora fisica exige prova no equipamento |
| CPF/CNPJ na loja online e nota no acompanhamento | implementado para entrega/retirada, com isolamento pelo link do pedido |
| CSV mensal, ZIP de XML e alertas fiscais | implementados; arquivos pendentes ficam explicitos no pacote |
| Envio do DANFE por email | solicitado a Focus; resposta confirma fila, nao entrega na caixa postal |
| Token da empresa | resolvido automaticamente pela conta principal, so em memoria; variavel individual e opcional |
| Inutilizacao de numeros nao usados | solicitacao com confirmacao, consulta, XML conferido e nova tentativa somente apos rejeicao definitiva |

A conexao real com a Focus e a consulta cadastral de CNPJ responderam HTTP
200 em 17/10/2026. A validacao de empresa sem persistencia foi exercitada,
sem cadastrar emitente. Isso nao prova emissao, cancelamento nem entrega de
email. As provas locais usam Focus simulada e Postgres descartavel real.
**A primeira nota autorizada em homologacao, com XML guardado, ainda falta.**

## Passo a passo

### 1. Conta do MaWall na Focus — dono do MaWall

1. Conta existente: autenticacao e consulta de empresas verificadas em
   17/10/2026. Nenhuma empresa emitente foi criada nesta verificacao.
2. A API de Empresas respondeu ao teste de validacao sem persistencia.
   Validar o cadastro completo do primeiro emitente com A1 e CSC antes da
   implantacao; eventual recusa de plano ou credencial deve ser resolvida
   pela equipe MaWall com a Focus, sem pedir tokens ao restaurante.
3. Copiar o **token principal de produção** do painel (Tokens).

### 2. Variáveis no servidor (Railway) — dono do MaWall

Nos serviços que leem a nota (`api` e `worker`; os mesmos que já leem
`NFCE_ISSUANCE_*`). **Nunca** colar valores em chat, issue ou log.

| Variável | Valor | Para quê |
| --- | --- | --- |
| `FOCUS_NFE_MAIN_TOKEN` | token principal da conta | cadastro e resolucao automatica dos tokens das empresas |
| `NFCE_ISSUANCE_ENABLED` | `true` | abre o teto global da nota |
| `NFCE_ISSUANCE_ENV` | `homologation` | começa só em teste |
| `NFCE_CERTIFICATION_STATE` | estado aprovado na preparacao do ambiente | o boot exige `HOMOLOGATION_CERTIFIED` para abrir homologacao; a variavel nao substitui evidencia |
| `FISCAL_XML_STORAGE_DRIVER` | `r2` (+ variáveis do bucket **privado**) | guardar o XML 5 anos |

Esta preparacao do servidor e responsabilidade da equipe MaWall antes do
piloto. Os testes locais nao comprovam configuracao ou publicacao na Railway.
Sem armazenamento privado de XML configurado, a prontidao impede ligar uma
nova filial. Uma perda de acesso posterior precisa ser acompanhada nos
alertas; a passada tenta recuperar XML pendentes.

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

1. **Empresa:** informar CNPJ e buscar os dados; conferir IE, regime e
   endereco. A busca preenche somente campos vazios e nao infere IE ou
   regime. Conferir os codigos no bloco do contador, ou importar seu CSV.
2. **Certificado e CSC:** escolher o `.pfx`, informar a senha e o CSC com
   identificador de homologacao. **Validar sem cadastrar** consulta a
   validacao da Focus sem persistir; **Cadastrar na Focus** efetua o cadastro.
3. **Testar e ligar:** resolver as pendencias indicadas e seguir o ensaio
   abaixo. Cadastro valido nao e prova de autorizacao pela SEFAZ.

O certificado, a senha e o CSC vão direto para a Focus e não ficam no MaWall.
A tela nao pede tokens nem variaveis de servidor ao restaurante.

### 5. Credencial de emissao — automatica

O servidor consulta a empresa usando a conta principal, confere **id e CNPJ**
e conserva o token por ate 60 segundos em memoria privada. Nao grava nem
retorna o token ao navegador. Falha de consulta mantem uma pendencia; nao
troca pelo token de outra empresa. Variaveis
`FOCUS_NFE_TOKEN_HOMOLOGACAO_<id>` e `FOCUS_NFE_TOKEN_PRODUCAO_<id>` continuam
como substituicao operacional opcional, sem exigencia por restaurante.

### 6. Ligar e testar em homologação — dono do restaurante, com você do lado

1. Com tudo verde, tocar em **Ligar nota fiscal**.
2. Fechar uma conta de teste no balcão (dinheiro ou Pix).
3. Em **Notas do dia**: a nota aparece como "Autorizada (teste)"; **Abrir
   nota** mostra a página da nota com o QR.
4. Testar o **Cancelar** (motivo com 15 letras ou mais) dentro de 30 min.
5. Conferir o XML autorizado e seu download, DANFE/QR, reimpressao e o envio
   de email solicitado pelo operador. Testar a impressora real separadamente.
6. Baixar o CSV mensal e o ZIP de XML; conferir totais e pendencias.
7. Testar retirada com documento opcional e entrega com CPF/CNPJ do
   destinatario. Sem esse documento, a entrega deve aparecer no alerta de
   identificacao pendente. Informar o documento em Contas e verificar a
   autorizacao; confirmar que outro link de pedido nao revela a nota.
8. Com o contador, escolher uma faixa nao utilizada no ambiente de teste e
   abrir **Avancado: inutilizar numeros nao utilizados**. Conferir serie,
   faixa e justificativa antes de confirmar. O resultado so aparece como
   autorizado depois da conferencia do XML, incluindo CNPJ, ambiente e ano.

Uma solicitacao de inutilizacao com resultado incerto so pode ser
consultada. Ela nao e reenviada automaticamente. Depois de uma rejeicao
definitiva, o operador pode corrigir o cadastro e confirmar **Tentar
novamente**, mantendo a mesma faixa e justificativa no ano corrente.
O XML e a relacao de inutilizacoes entram no pacote mensal do contador;
solicitacoes pendentes ficam identificadas. A tela lista as ultimas 100
solicitacoes e informa quando ha mais registros.

Nota em homologação não tem valor fiscal: é o ensaio.

O protocolo de autorizacao aceita 15 ou 17 digitos, preservado como texto.
A SEFAZ-SP anunciou protocolo de 17 posicoes em producao desde 05/10/2026;
as verificacoes locais incluem persistencia, XML, CSV, DANFE e ESC/POS.

### Evidencias para liberar o primeiro restaurante

Antes de trocar o emissor em uso, registrar: autorizacao de teste com XML
guardado, QR consultavel, impressao/reimpressao na impressora do caixa,
cancelamento autorizado, recuperacao apos perda de conexao sem duplicar
nota, alertas de pendencias e pacote mensal conferido pelo contador.
Combinar serie e proximo numero para evitar conflito com o emissor anterior.
Na virada, acompanhar uma venda real e confirmar a autorizacao em producao.
Nao emitir venda ficticia em producao como teste.

Fontes: [Focus: cadastro do emitente](https://doc.focusnfe.com.br/docs/como-cadastrar-uma-empresa),
[Focus: ambientes](https://doc.focusnfe.com.br/reference/ambiente),
[SEFAZ-SP: NFC-e e CSC](https://portal.fazenda.sp.gov.br/servicos/nfce/).

### 7. Produção — depois do ensaio

1. Gerar o CSC de produção na SEFAZ e reenviar no quadro (o cadastro é
   atualizado na mesma empresa).
2. Conferir a resolucao automatica do token de producao da mesma empresa.
3. Na Railway: `NFCE_ISSUANCE_ENV=production` e
   `NFCE_CERTIFICATION_STATE=PRODUCTION_CERTIFIED`.
4. No cadastro da empresa, trocar o ambiente para Produção.

A ativacao em producao exige prova local de nota de homologacao autorizada
da mesma filial/CNPJ com protocolo e XML armazenado. Essas variaveis sao
uma decisao operacional: nao devem declarar certificacao inexistente.

## Se algo der errado

| O que aparece | O que fazer |
| --- | --- |
| "A conta do MaWall na Focus ainda não está configurada" | falta `FOCUS_NFE_MAIN_TOKEN` (passo 2) |
| "A Focus recusou a conta do MaWall" | plano sem API de Empresas ou token errado (passo 1) |
| "A Focus recusou o certificado" | arquivo, senha ou validade do `.pfx` |
| Pendencia na conexao do emissor | conferir conta principal, acesso a empresa e correspondencia id/CNPJ; passo 5 |
| Nota "Recusada" com código `SEFAZ_xxx` | o texto diz o que corrigir (quase sempre um código fiscal); corrigir e **Emitir de novo** |
| Nota "Em contingência" | a SEFAZ estava fora; a passada confirma sozinha quando ela voltar |
| "Passou o prazo de 30 minutos" | cancelar já não é possível pelo MaWall; falar com o contador |
