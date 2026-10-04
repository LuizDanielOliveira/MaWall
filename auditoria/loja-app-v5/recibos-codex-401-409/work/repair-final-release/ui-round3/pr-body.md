O cliente passa a usar uma conta por telefone e senha, com entrada antes do pagamento e retorno ao checkout já preparado. O telefone da conta substitui dados antigos do aparelho; endereços, pedidos e contatos da filial ficam ligados à identidade real da pessoa. O cadastro exige somente telefone e senha.

A sessão usa autoridade revogável em cookie HttpOnly de primeira parte, com prova curta em memória, rotação e proteção CSRF. Sair da conta, redefinir a senha, revogar administrativamente ou apagar a conta encerra essa autoridade. Contas com senha e seus endereços deixam de ser removidos apenas por inatividade; os processos explícitos de exclusão e encerramento continuam aplicáveis.

O checkout preserva a sacola e recalcula a entrega após a entrada, salva o endereço preparado na conta e separa a apresentação do aviso de privacidade de consentimento afirmativo. A carteira mantém os limites de filial, comerciante e ambiente, reconcilia criação ambígua no PSP e permite remover cartões existentes com novas adesões desabilitadas. E-mail continua fora do cadastro; só é solicitado depois caso a pessoa opte pela carteira do PSP.

Também melhora o aviso de loja fechada, os controles da capa, a identidade visual do Clube, o desenho e as bandeiras do cartão e a consistência dos cartões de pedidos. O painel oferece configurações de conta obrigatória e cartões salvos por filial. SMS permanece desligado.

Validação local concluída:

- Build de API, painel e loja; typecheck e lint da API, sem aumentar o orçamento de dívida.
- 282 testes unitários de backend e 63 testes em PostgreSQL descartável; 292 migrações com verificação estrita e zero achados.
- Contratos de isolamento, revogação, retenção, encerramento, exportação, proxy e continuidade do checkout.
- Snapshot de 106 arquivos conferido no índice; Semgrep cobriu os 95 arquivos de código e TruffleHog todo o snapshot, com controles positivos e zero achados.
- Navegador local confirmou endereço → entrada → etapa de pagamento, telefone canônico, restauração de sessão, saída, pedidos, Clube e carteira simulada.

A migração aditiva é `20261001005000_customer_persistent_identity`. A publicação será conferida com API e quatro workers no schema estrito, seguida de painel e loja no mesmo SHA. Testes locais usam PSP/CAPTCHA simulados: cartão real, 3DS e teclado em aparelho físico ainda exigem validação separada, sem cobrança automática.
