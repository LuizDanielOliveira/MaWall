# Termo de Tratamento de Dados Pessoais (contrato de operador)

> **Rascunho técnico de 25/09/2026, para revisão jurídica antes de assinar.**
> Anexo ao contrato de assinatura do MaWall. As cláusulas descrevem o que o
> sistema **faz hoje**, com o documento de prova ao lado. Onde a prática ainda
> não alcança o texto, a cláusula diz isso.

**CONTROLADOR:** o restaurante contratante, identificado no contrato de
assinatura.

**OPERADOR:** Mawall Tecnologia LTDA, CNPJ 68.980.106/0001-32, com sede em
`[preencher: endereço]`, que opera o sistema MaWall.

As definições são as da Lei nº 13.709/2018 (LGPD), art. 5º.

## 1. Objeto e papéis

1.1. Este termo regula o tratamento de dados pessoais que o OPERADOR faz **por
conta do CONTROLADOR** ao prestar o MaWall: pedidos, mesas, comandas,
delivery, reservas, fila de espera, clientes, caixa, pagamentos, integrações
de marketplace e fiscal.

1.2. O CONTROLADOR decide as finalidades. O OPERADOR trata os dados só para
prestar o serviço contratado, conforme as instruções deste termo e a
configuração que o CONTROLADOR faz no sistema (LGPD, art. 39).

1.3. O OPERADOR é controlador apenas dos dados da própria relação com o
restaurante: cadastro e login dos usuários do sistema, registros de
segurança, cobrança da assinatura e suporte. Esses dados seguem o
[aviso de privacidade](./aviso-de-privacidade.md) do MaWall.

## 2. Dados e titulares

2.1. As categorias de titulares e de dados, campo a campo, estão no
[inventário de dados pessoais](../lgpd-inventario-dados-pessoais.md):

- clientes finais;
- funcionários e usuários do sistema;
- entregadores;
- fornecedores;
- quem ainda não é cliente.

O inventário é conferido por teste contra o código a cada mudança.

2.2. Dados de pedidos de marketplace (por exemplo, iFood) entram no sistema
**só quando o CONTROLADOR liga a integração** e autoriza o MaWall no portal do
parceiro.

2.3. O sistema não pede dado pessoal sensível (art. 5º, II). Se o CONTROLADOR
ou a equipe dele o escrever em campo de texto livre (observação de pedido,
nota de cliente), o dado é tratado como os demais, e o CONTROLADOR responde
pela necessidade.

## 3. Instruções e limites

3.1. O OPERADOR não vende, não aluga e não usa os dados do CONTROLADOR para
finalidade própria, nem para treinar modelo de inteligência artificial.

3.2. Recursos de IA do MaWall, quando ligados, seguem a regra de minimização
do [baseline](../lgpd-baseline-operacional.md#regras-de-minimização): senha,
token, documento, endereço completo, telefone e e-mail nunca vão ao modelo.

3.3. O OPERADOR avisa o CONTROLADOR se entender que uma instrução viola a
LGPD.

## 4. Confidencialidade e acesso

4.1. Só acessa dado do CONTROLADOR quem precisa para prestar o serviço, sob
dever de sigilo.

4.2. Acesso de suporte à conta do CONTROLADOR é registrado em auditoria e só
acontece para atender um pedido dele ou um incidente.

## 5. Segurança (art. 46)

O OPERADOR mantém, no mínimo:

- **Isolamento por restaurante:** cada consulta ao banco é escopada ao
  restaurante e à filial, com teste de isolamento. Ver
  [matriz de isolamento](../matriz-isolamento-multitenant.md).
- **Criptografia em trânsito (TLS)** entre o navegador, o aplicativo e a API.
- **Segredos de integração selados:** as credenciais de parceiros ficam
  cifradas no banco, com chave mestra fora dele, e nunca voltam à tela.
- **Segundo fator (TOTP)** disponível para as contas e exigido de novo nas
  ações sensíveis: cargos e permissões, usuários e senhas, acesso de suporte e
  liberações de integração. Ver [MFA](../mfa-totp-operacao.md).
- **Trilha de auditoria** das ações sobre dados e configurações.
- **Backup** com teste periódico de restauração. Ver
  [backup e restore](../backup-e-restore.md).
- **Retenção com prazo** por tipo de dado, com purga automática e exceção para
  registro com dinheiro vinculado. Ver
  [retenção](../retencao-particionamento.md). A purga roda em produção com
  `RETENTION_SWEEP_ENABLED=true` e `RETENTION_PURGE_ENABLED=true`, e ligar
  essas duas chaves é decisão do OPERADOR, registrada. Sem elas, esta linha não
  vale, e o contrato não deve ser assinado com ela.

## 6. Suboperadores

6.1. O CONTROLADOR autoriza os suboperadores da
[lista publicada](./suboperadores.md). Cada um trata os dados apenas para a
função descrita nela.

6.2. Para incluir ou trocar um suboperador que recebe dado pessoal, o OPERADOR
avisa o CONTROLADOR com **15 dias** de antecedência. Nesse prazo, o
CONTROLADOR pode se opor de forma fundamentada. Se não houver acordo, ele pode
encerrar o contrato sem multa.

6.3. O OPERADOR responde perante o CONTROLADOR pelo suboperador que contratar.

## 7. Transferência internacional

Alguns suboperadores processam dados fora do Brasil: hospedagem, e-mail,
mapas e IA, conforme a [lista](./suboperadores.md). A transferência segue o
art. 33 da LGPD, pelo mecanismo que o OPERADOR registra para cada fornecedor.
O mecanismo preferencial são as cláusulas-padrão da ANPD (Resolução CD/ANPD
nº 19/2024).

## 8. Direitos dos titulares

8.1. Quem responde ao titular é o CONTROLADOR. O OPERADOR dá as ferramentas:
na tela de Clientes, o sistema exporta os dados de um cliente (acesso e
portabilidade) e o elimina, com relatório do que precisou ficar por obrigação
legal.

8.2. Se um titular pedir diretamente ao OPERADOR, o pedido é encaminhado ao
CONTROLADOR em até **2 dias úteis**.

## 9. Incidente de segurança

9.1. Confirmado um incidente que afete dados do CONTROLADOR, o OPERADOR avisa o
CONTROLADOR em até **24 horas**. O aviso segue o modelo de
[incidente de dados pessoais](./incidente-de-dados-pessoais.md#modelo-de-aviso-ao-restaurante)
e traz o que se sabe:

- o que aconteceu e quando;
- quais dados e quais titulares;
- o que já foi feito;
- os riscos;
- o contato do responsável.

O aviso é complementado à medida que a apuração avança.

9.2. A comunicação à ANPD e aos titulares cabe ao CONTROLADOR (art. 48). O
prazo da Resolução CD/ANPD nº 15/2024 é de 3 dias úteis. O OPERADOR entrega as
informações técnicas para essa comunicação.

## 10. Fim do contrato

10.1. Ao fim do contrato, o CONTROLADOR pode exportar os dados por **30
dias**.

10.2. Depois disso, o OPERADOR elimina ou anonimiza os dados em até **90
dias**. Fica apenas o que a lei manda guardar (por exemplo, registro fiscal e
financeiro), pelo prazo legal, e o backup, que expira no ciclo normal.

## 11. Prova e auditoria

O CONTROLADOR pode pedir, uma vez por ano ou após incidente, evidências do
cumprimento deste termo: relatórios, registros e descrição das medidas. O
pedido é feito com 15 dias de antecedência, sem acesso a dados de outros
clientes.

## 12. Responsabilidade

Cada parte responde nos termos dos arts. 42 a 45 da LGPD. O OPERADOR responde
solidariamente quando descumprir a lei ou as instruções lícitas do
CONTROLADOR.

## 13. Contatos

- **OPERADOR:** encarregado Luiz Daniel Oliveira, mawalltecnologia@gmail.com
  (informado pelo dono em 25/09/2026; migra para privacidade@mawall.com.br
  quando o DNS existir).
- **CONTROLADOR:** `[preencher no contrato: nome e e-mail do responsável no
restaurante]`.

Este termo vale enquanto durar o contrato de assinatura, mais o prazo da
cláusula 10.
