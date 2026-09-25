# LGPD do piloto — o que falta para o primeiro restaurante real

> Rascunho técnico de 25/09/2026, escrito a partir do código e do inventário.
> **Não é parecer jurídico.** Antes de assinar ou publicar, um advogado revisa
> o contrato e o aviso. Os campos `[preencher: …]` só o dono pode preencher.

O [baseline](../lgpd-baseline-operacional.md) diz: _"Nenhum piloto começa sem
controlador, canal de contato, DPA, subprocessadores e responsável por
incidente definidos nominalmente."_ Esta pasta fecha essa frase:

| Item do piloto                                             | Documento                                                          | Estado                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------- |
| Contrato de operador (DPA) com o restaurante               | [contrato-de-operador.md](./contrato-de-operador.md)               | rascunho pronto para revisão                        |
| Aviso de privacidade do MaWall e modelo para o restaurante | [aviso-de-privacidade.md](./aviso-de-privacidade.md)               | rascunho; publicar em mawall.com.br depois do canal |
| Suboperadores, com dado, região e estado                   | [suboperadores.md](./suboperadores.md)                             | lido do código; três confirmações do dono           |
| Responsável e comunicação de incidente                     | [incidente-de-dados-pessoais.md](./incidente-de-dados-pessoais.md) | responsável nomeado; tabletop a marcar              |

O **inventário campo a campo** continua em
[lgpd-inventario-dados-pessoais.md](../lgpd-inventario-dados-pessoais.md) e é
conferido por teste contra `PERSONAL_DATA_MODELS`. Os documentos daqui citam
esse inventário, sem repeti-lo.

## Papéis

- **Restaurante: controlador** dos dados dos clientes dele, da equipe, dos
  entregadores e dos fornecedores. Ele decide para que servem.
- **MaWall: operador** desses dados, por conta do restaurante e dentro do
  contrato. É **controlador** só dos dados da própria conta: cadastro dos
  usuários do sistema, segurança, cobrança da assinatura e suporte.
- **Encarregado e responsável por incidente:** Luiz Daniel Oliveira. O canal
  público está em `[preencher: e-mail do canal de privacidade]`.

## O que só o dono preenche

1. `[preencher: razão social]`, `[preencher: CNPJ]` e
   `[preencher: endereço]` do MaWall, no contrato e no aviso.
2. `[preencher: e-mail do canal de privacidade]`. Sugestão:
   `privacidade@mawall.com.br`, encaminhando para a caixa do dono. O endereço
   precisa existir e ser lido **antes** de o aviso ir ao ar.
3. As três confirmações da [lista de suboperadores](./suboperadores.md#o-que-o-dono-confirma):
   região do projeto na Railway, e-mail transacional ligado ou não, e IA ligada
   ou não em produção.
4. **A purga de retenção ligada em produção:** `RETENTION_SWEEP_ENABLED=true`
   e `RETENTION_PURGE_ENABLED=true`, conforme a decisão D-5 do inventário. O
   contrato promete prazo de retenção, e essa promessa só vale com as duas
   ligadas. O preflight de produção já exige que elas sejam declaradas.

## O que ainda fica em aberto (e não trava o piloto)

- **Tabletop de incidente:** um exercício de 30 minutos com o roteiro de
  [incidente-de-dados-pessoais.md](./incidente-de-dados-pessoais.md#tabletop).
- **Cláusulas-padrão de transferência internacional** com os fornecedores fora
  do Brasil (Resolução CD/ANPD nº 19/2024). A decisão é jurídica. A lista
  de quem transfere já está nos suboperadores.
- **Exportação cifrada** do pedido de titular: segue como o baseline registra
  (o arquivo sai em texto claro, e a mitigação é a permissão `customer.manage`).
