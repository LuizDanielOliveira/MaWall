# Sinapse com ações confirmadas (`AI_MODE=confirm`) — 10/10/2026

## O que é

Um modo novo da IA, entre `read-only` e `autonomous`:

- **Lê tudo o que o `read-only` lê.**
- **Prepara ações** que a pessoa pediu no chat:
  - prato novo com a ficha técnica. O insumo que ainda não existe entra no
    estoque junto, com a unidade de controle, o custo (por unidade, ou
    calculado do preço do pacote) e o estoque inicial que a pessoa informar;
    a entrada inicial fica registrada com valor;
  - mudança de nome, preço, descrição, disponibilidade, categoria ou praça de um prato;
  - mudança de configurações da filial, a partir de uma lista fechada.
- **Nada acontece até a pessoa confirmar** no cartão que aparece embaixo da
  resposta. O piloto automático continua exclusivo de `autonomous`, que segue
  bloqueado em produção (BLK-AI-MODES-001).

## Como a confirmação funciona

1. A Sinapse conversa e pergunta o que falta. Quando tem o necessário, chama
   uma ferramenta `prepare_*`. O servidor:
   - troca os nomes pelos ids da filial;
   - converte as quantidades para a unidade do insumo;
   - valida;
   - grava um rascunho em `AiChatAction` (status `PROPOSED`, vale 1 hora).
2. A tela mostra o cartão: o que vai mudar, o antes e o depois, e os avisos.
   No prato novo, o servidor também calcula:
   - custo por porção, CMV e margem;
   - quantas porções o estoque atual permite.

   E avisa quando:
   - o CMV passa de 40%, ou o preço não cobre o custo;
   - "Bloquear venda sem estoque" vai impedir a venda;
   - a quantidade por porção parece de unidade trocada;
   - um insumo novo é parecido com um já cadastrado;
   - o custo por grama ou mililitro perde precisão no arredondamento.
3. **Confirmar** chama `POST /assistant/chat/actions/:id/confirm`:
   - confere de novo a permissão **de quem clicou** (`product.manage`,
     `inventory.manage`, `settings.manage`);
   - executa pelos **mesmos serviços das telas** (Cardápio, Ficha técnica,
     Configurações);
   - roda dentro do recibo idempotente da rota, numa transação só: categoria,
     prato e ficha entram juntos ou nada entra;
   - um segundo clique devolve o mesmo resultado em vez de criar outro prato.
4. Fica na auditoria como `ai.chat_action.executed`, com o usuário que
   confirmou e `viaSinapse: true`. Os serviços das telas gravam as auditorias
   deles (ficha técnica, configurações).

## O que fica de fora

- **Configurações:**
  - segurança (`sessionTimeoutMinutes`, `requireStrongPassword`);
  - regionalização (`currency`, `timezone`, `locale`);
  - usuários e papéis, conta de pagamento, assinatura, link público e integrações.

  Os controles de dinheiro (taxa de serviço, desconto, cortesia, reabrir caixa)
  entram, mas o cartão avisa.
- **Insumo que existe mas está inativo:** a Sinapse pede para reativar em
  Estoque. Ela não cria um segundo cadastro com o mesmo nome.

## Como ligar

É decisão do dono, não parede de certificação:

1. Na Railway, no serviço da API, troque `AI_MODE` de `read-only` para `confirm`.
2. Mantenha `AI_PROVIDER=anthropic` e `AI_PRODUCTION_APPROVED_PROVIDER=anthropic`.

Sem provedor de rede, o modo cai para `read-only`, porque o motor
determinístico não prepara ação. Voltar para `read-only` desliga as ações na
hora: as ferramentas somem do chat e a rota de confirmação responde 404.

O mesmo modo libera o botão **Aplicar** das recomendações de 1 clique do
Comando do turno, que também é um clique humano.
