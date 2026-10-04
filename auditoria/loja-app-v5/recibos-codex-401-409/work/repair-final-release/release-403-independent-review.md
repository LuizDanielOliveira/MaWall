# Revisão independente do release #403

Revisão somente leitura em 01/10/2026 UTC. Nenhuma alteração no repositório, no Railway, nas configurações ou no navegador; nenhuma suíte ampla repetida. Este arquivo é um recibo no workspace da conversa.

**Parecer:** não encontrei P0/P1 novo no delta que impeça promover os frontends **depois** da comprovação de inicialização/strict dos cinco processos no SHA novo. Este parecer não substitui o recibo de rollout do agente responsável e não declara produção validada. A ativação da conta Design deve seguir a publicação dos dois frontends e a prova real de CAPTCHA/autenticação/recuperação.

## Identidade e integridade

- Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`.
- `HEAD` e a referência local `origin/main`: `f394796ffe875050ef45f6826f1adc2f8e7083e2` (#403). Arquivos versionados limpos; comparação com `origin/main` vazia.
- Delta sobre o primeiro pai: 11 arquivos, 261 adições/19 remoções; CAPTCHA, foco local da loja/configuração, CSS de endereço, testes e recibo documental. Nenhuma migration ou rotina financeira alterada neste patch.
- Verificação independente dos 11 blobs do merge: SHA256 e Git objectId coincidem integralmente com `security-staged-bootstrap-focus-address/snapshot.json`; cópias do snapshot também coincidem. A regra Semgrep do merge corresponde à regra escaneada.
- Identidade do snapshot: `cafac5d5b1a577f1b6813eaf60e682f04bec4b18d210bbbd5403eb7718e569f1`. SHA das regras: `4634c84aa3db2781183fb0582c432d1afd1958790ebcbdbe1e1af0395751802e`.

## Provas locais conferidas

| Recorte | Evidência e limite |
| --- | --- |
| Segurança do delta | `security-staged-bootstrap-focus-address/semgrep-sanitized.json`: Semgrep 1.162.0, seis regras inalteradas, seis arquivos JS/TS, zero achados/erros; canário positivo 10 ocorrências/seis regras e negativo zero. `secrets-sanitized.json`: TruffleHog 3.95.2, todos os 11 arquivos, zero achados. Execução isolada de rede; não equivale a verificação externa de credenciais. |
| CAPTCHA compilado | `captcha-bootstrap-hotfix-final.json`: 61 testes em três suítes; revisão independente 58 em duas; typecheck/build/lint/diff-check passaram. Prova do dist com timeout numérico, CAPTCHA ativo, token ausente recusado e zero chamadas de rede. O JS atual compilado contém o tratamento numérico/textual e falha fechada dos campos textuais. |
| Foco único na configuração | `web-focus-specificity-build.log` e gates `web-focus-*`: build e checks afetados passaram. Inspeção do CSS emitido `StorefrontPanel-DMTNmuu_.css` confirma `:not([type=checkbox],[type=radio])`, foco no wrapper e reset interno. CUA do coordenador comprovou campo simples, slug e preparo mínimo com um contorno; teclado/erro preservados. |
| Endereço compilado | `%TEMP%\mawall-address-footer-final-build.log`: build final passou. `%TEMP%\mawall-address-footer-artifact.log`: CSS/orçamento 14/14; entrada 91.996 B, entrada+preloads 116.970 B, JS total 240.491 B Brotli. `%TEMP%\mawall-address-footer-focused.log`: endereço/conta/pins/CSS 39/39 antes apenas da última correção de especificidade, novamente coberta pelo gate CSS final. |
| Endereço visual | `address-footer-cua-final.json`: fixture local no SHA #403, larguras 320/390/487; fundo do corpo rolável coincide com início do rodapé, sem overflow horizontal. Endereço aplicado, taxa e total preservados no retorno à sacola/checkout. Nenhum pedido ou pagamento real. |

A revisão da folha de endereço confirma corpo flexível com `min-height:0`, rolagem apenas na área dos campos e rodapé estático com espaço próprio. Os seletores de altura/overflow são restritos ao formulário diretamente dentro da Sheet. O gerenciador da conta, que o envolve em fieldset, conserva a rolagem externa; o checkout não embutido não recebe essas regras. `AddressStep.tsx` só acrescenta o import de CSS neste patch: envio e cotação não mudaram.

## Configuração e ativação da conta

Fonte sanitizada: `activation-config-readonly.json`, captura `2026-10-01T01:57:25.410Z`. É configuração do plano de controle, não variáveis efetivamente carregadas nem prova de provedor.

- Nos cinco processos: storefront ligado, conta por senha preparada, OTP/SMS desligado, mesa desligada; carteira ausente e portanto desligada por default. Turnstile/provider/secret/sitekey/hosts presentes e consistentes, envio de IP desligado. Os `true` em `consistentAcrossFive` significam igualdade entre serviços, não ativação de cada flag.
- API: mail ligado, provider Resend, referência selada com shape válido, remetente presente e origem HTTPS válida. Nos workers esses campos de mail estão ausentes.
- **Isso não bloqueia a recuperação por dependência do worker.** `store-customer-password.service.ts:479` aguarda `MailService.send`; `mail.service.ts:237` chama diretamente `mailer.send`; `resend.mailer.ts:349` executa `fetch` para o provedor no processo da API. Confirmação de e-mail e recuperação não passam por fila/outbound neste caminho.
- Ainda falta comprovar, no ambiente publicado, resolução da referência do cofre, autorização do remetente, entrega da mensagem e consumo de link com sessão final válida. Presença/configuração não é prova de entrega. Nenhum e-mail foi enviado nesta revisão.
- Conforme observação corrente do coordenador, a conta Design ainda está desligada por filial. Após ambos frontends publicados: **Configurações → Loja online → Promoções e clientes → Contas e privacidade → Conta do cliente → Permitir conta do cliente**. Rota `/app/settings/storefront`; usar o contexto Design. Esse controle grava `customerLoginEnabled` para a filial corrente, com permissão `branch.manage`; não habilita toda a rede.
- Conferir resposta pública depois do save: `customerLogin=true`, `customerPasswordLogin=true`, `customerOtpLogin=false`. O cadastro exige telefone+senha+e-mail; não autentica uma pessoa apenas por conhecer o telefone. Não alterar o limite de SMS como forma de ativar a conta.

## Funcionalidade entregue versus operação ainda pendente

| Área | Implementação/prova local | Limite da ativação |
| --- | --- | --- |
| Conta | Senha, e-mail de recuperação, dados privados e endereços; isolamento e reabertura cobertos nos recibos anteriores da campanha. | Toggle Design desligado até a publicação; CAPTCHA/registro/login/confirmação/reset reais precisam prova. |
| SMS | Adaptador preparado e separação de capacidade. | Continua OFF por decisão explícita; não enviar SMS nem converter conta em telefone apenas. |
| Carteira | Fluxos e autoridade revisados/testados na campanha; pagamento convencional permanece disponível. | `CUSTOMER_SAVED_CARDS_ENABLED` ausente resolve false (`store-customer-wallet.service.ts:42`). Exige prova PSP e tratamento operacional da criação remota de resultado incerto antes da ativação. |
| Na mesa | Modelo, QR, admissão e sessão implementados. | `PUBLIC_TABLE=false`; falta piloto real de mesa aberta/aceite/reabertura. |
| Clube | Catálogo privado, resgate, recibos após F5 e bônus de avaliação atômico implementados; recibo PG final 43/43 inclui conta/Clube/anonimização. | Taxa, expiração, bônus, teto e recompensas da Design são regras comerciais; fixture não configura a produção. Não declarar o programa ativo sem readback e regra aprovada. |
| Montador | Tamanhos e duas metades explícitas, adicionais, multiplicador só sobre metades e preço canônico testados; admin orienta o cadastro real. | Produtos, opções, disponibilidade e preços da Design precisam configuração comercial real. Preços de fixture não devem ser copiados para produção. |
| Vitrine | Banners/stories/CTA e editor em cinco etapas; conteúdo Design e cupom existente foram documentados anteriormente. | Verificar após promoção o conteúdo efetivamente salvo e links/produtos válidos. Ajustes de recorte, ordem e texto coerente são visuais; inventar desconto, estoque, preço ou promessa de entrega é mudança comercial. |

**Condições para o próximo passo:** recibo backend/strict dos cinco no SHA `f394796f…`, publicação coordenada dos dois frontends nesse SHA, leitura de versão/readiness e prova real do fluxo visitante. A conta pode então ser ativada na filial e testada com usuário controlado. Não identifiquei necessidade de ligar SMS, carteira, mesa ou Clube para promover este patch. Nenhuma conclusão desta revisão certifica cobrança/3DS/Pix ou entrega de pedido reais.
