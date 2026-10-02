# Aviso de privacidade da loja online — rascunho da versão 2026-10-02

Este é o texto que aparece em "Seus dados e privacidade", na entrada da conta e no fechamento do pedido. Ele substitui a versão `2026-09-02`. A versão antiga dizia "não são usados para propaganda", e isso deixou de ser verdade quando a conta, o Clube e a caixa de novidades entraram.

**Para revisar.** Leia como cliente. O que mudar aqui eu levo para o código palavra por palavra. Por ser texto jurídico, vale uma passada de um advogado antes de muitas lojas usarem. Os trechos entre `{chaves}` saem do cadastro de cada loja.

---

## O texto que o cliente lê

**Quem cuida dos seus dados**
Quem trata seus dados é **{nome da loja}**{, endereço}. É o restaurante que recebe o seu pedido. O aplicativo da loja é fornecido pela MaWall, que opera o sistema em nome do restaurante.

**Para que usamos**
- **Pedido:** nome, telefone e endereço são usados para preparar, cobrar e entregar o pedido.
- **Conta:** telefone e senha servem para você entrar. A conta guarda seus pedidos, endereços e pontos do Clube.
- **Clube:** os pontos são calculados pelos pedidos que você faz com a conta.
- **Novidades e promoções:** só se você marcar a opção no cadastro. Você pode desmarcar quando quiser, em Conta → Privacidade.

Não vendemos seus dados.

**Quem mais participa**
Só o necessário para o pedido acontecer:
- **Mercado Pago:** processa o pagamento online. Os dados do cartão são digitados direto no campo seguro do Mercado Pago. Se você salvar um cartão, quem guarda é o Mercado Pago. Nós guardamos só uma referência, nunca o número.
- **Cloudflare:** faz a verificação anti-robô.
- **Mapbox:** localiza o endereço de entrega.
- **Resend:** envia o e-mail de recuperação de senha, quando você cadastrar um e-mail.

**Por quanto tempo**
- **Pedidos:** guardados pelo prazo da obrigação fiscal.
- **Conta e pontos:** apagados depois de 24 meses sem nenhum pedido ou acesso.
- **Este aparelho:** guarda nome, telefone e endereço por 30 dias, só se você marcar "Lembrar meus dados".

**Seus direitos**
Você pode ver, corrigir, levar ou apagar seus dados, e desmarcar as novidades:
- pelo **{telefone ou WhatsApp da loja}**;
- em Conta → Privacidade → **Excluir minha conta**.

Excluir a conta apaga os pontos do Clube.

*Versão deste aviso: 2026-10-02.*

---

## Notas de implementação (para a onda R1)

1. **Versão e gravação.** `PRIVACY_NOTICE_VERSION` passa a `2026-10-02`. O aceite continua gravado no pedido e no cadastro, com data e versão. O servidor já aceita o formato.
2. **Base legal.** A base continua a mesma:
   - pedido: execução de contrato, LGPD art. 7, V;
   - conta e Clube: execução do contrato de fidelidade, art. 7, V;
   - novidades: consentimento, art. 7, I, livre e revogável. É a única linha que depende da caixa marcada.
3. **Marketing só com telefone verificado (decisão D5).** O opt-in de quem ainda não confirmou o telefone fica gravado, mas marcado como **não utilizável** até a verificação. Isso impede que alguém que ocupou o número de outra pessoa dê consentimento em nome dela.
4. **Excluir minha conta.** O botão entra na tela de privacidade, com confirmação digitada. Ele reaproveita a eliminação LGPD que o painel já tem.
5. **24 meses de inatividade (m7).** O prazo entra na política de retenção, com aviso por e-mail quando houver e-mail confirmado.
6. **Dados da empresa ainda faltam.** O sistema não tem campo de razão social nem de CNPJ (conferido em 02/09). A nova aba Loja pública ganha esses campos, opcionais, em "Dados da empresa". Quando preenchidos, aparecem na primeira linha do aviso.
7. **Inventário LGPD.** `docs/lgpd-inventario-dados-pessoais.md` ganha:
   - a conta com senha;
   - a carteira, com a referência do MP;
   - o opt-in com o estado de verificação;
   - os operadores listados acima.
