# Preparação do SMS Twilio — integração desligada

30/09/2026, checkout `C:/Users/Luiz/Documents/GitHub/MaWall`, branch
`feat/loja-app-v5`, base local `082d3d17`. Este checkpoint prepara o transporte;
não ativa conta de cliente nem envia mensagem real.

## Direção atual

O dono informou ter Twilio trial e depois pediu entrada **apenas por telefone
até sair do trial**. O produto usa perfil local do aparelho (D25), sem OTP,
sem sessão verificada e sem recuperar conta/histórico/endereço/saldo por número.
`PUBLIC_CUSTOMER_LOGIN` permanece desligado. A tela local não depende dessa
capability. A conta sincronizada fica preparada para SMS posterior.

O adaptador usa Programmable Messaging para entregar o código de seis dígitos
gerado pela API existente. Não usa Twilio Verify; geração, HMAC, validade,
reemissão, consumo, limites e sessões continuam no serviço da loja.

## Configuração preparada, sem valores reais

Destino futuro: serviço API `intelligent-charm`, projeto Railway
`e479532f-934b-48c4-a03b-e4fb52b685e2`, ambiente `production`.
Não gravar credencial em menu/web, HTML, `VITE_*`, Git ou chat.

| Chave | Conteúdo/destino |
| --- | --- |
| `CUSTOMER_OTP_CHANNEL` | `sms`, somente na ativação preparada; hoje permanece desligado/noop |
| `MESSAGING_TWILIO_ACCOUNT_SID` | Account SID, formato AC + 32 dígitos hexadecimais |
| `MESSAGING_TWILIO_API_KEY_SID` | API Key SID exclusivo do MaWall, SK + 32 hex, na região do endpoint US1 |
| `MESSAGING_PROVIDER_SECRET_REF` | Referência `sealed:`/`scoped:` do cofre, contendo **apenas API key secret** resolvido em memória |
| `MESSAGING_TWILIO_FROM` | Remetente SMS autorizado em E.164; não é o telefone pessoal do cliente |
| `MESSAGING_TWILIO_MESSAGING_SERVICE_SID` | Alternativa a From: MG + 32 hex, com sender pool autorizado |

From e Messaging Service são mutuamente exclusivos. Metadados incompletos ou
ambíguos mantêm a capability fechada mesmo com canal/secret ref presentes.
Ter formato válido não prova permissão, resolução do cofre, sender autorizado
ou entrega. CAPTCHA e sua prova continuam pré-requisitos da conta verificada.

O procedimento de criação/selagem da chave e o manifesto exato da gravação
devem ser apresentados quando a implementação estiver pronta. Não buscar
segredo, instalar CLI de terceiros ou ligar capability antes desse ponto.
Usar key restrita a criação de Messages quando disponível; o Auth Token
principal da conta não é necessário para este adaptador.

## Saída e erro

- Uma chamada HTTPS ao endpoint fixo Messages da Twilio, Basic com API key,
  URLSearchParams e sinal de cancelamento; redirect recusado.
- Só celular brasileiro, código de seis dígitos e validade 1–60 minutos.
  Texto contém código, marca normalizada limitada e prazo; sem nome/endereço
  do cliente, link, pedido ou challengeId.
- Sem retry automático. Timeout pode ter ocorrido depois do aceite e não
  demonstra que o provedor deixou de enviar. `idempotencyKey` não é anunciado
  como dedupe suportado pela Twilio.
- Recibo exige 2xx, JSON válido, SID SM e estado de aceite reconhecido.
  `accepted`/`queued` não comprovam chegada ao aparelho. Falhas não viram noop
  de sucesso; corpos, exceções, telefone, código e credencial não são logados.
- Cancelamento antes ou durante a espera do cofre impede saída tardia.

## Verificação local

Node portátil 22.23.3. Sete suites dirigidas: **268 testes passaram**, incluindo
**23/23 freeze API**, sem alterar pins. Arquivos testados: Twilio adapter,
factory, WhatsApp existente, env schema, release capabilities, production
preflight e payment freeze. Prettier dos arquivos próprios passou.

As provas cobrem Basic/cofre, body/exclusividade de sender, configurações
inválidas, bloqueio de mensagens fora do contrato, todos os estados de aceite,
malformação/erro/timeout sem retry ou vazamento, cancelamento e redirect nativo.
Transporte é falso; nenhum SMS ou cobrança foi executado.

Revisão independente `wave2-SMS-review.md`: sem P1/P2 concreto; os dois gaps de
cobertura apontados foram fechados e relidos. Isso não é build/gate completo,
entrega externa ou liberação de produção.

## Limite do trial e próximo passo externo

O trial atual restringe destinatários e usa templates predefinidos; não aceita
o body personalizado deste adaptador como prova de login real. Quando o dono
sair do trial e a integração estiver pronta, confirmar conta liberada, remetente,
destino Brasil, permissão mínima, cofre e CAPTCHA. Provar um envio controlado
e a validação/consumo/replay do código antes de ligar a conta sincronizada.
Não comprar número local brasileiro presumindo que suporte OTP A2P.

Fontes primárias consultadas em 30/09/2026:

- [Trial](https://www.twilio.com/docs/usage/trials)
- [Messages API](https://www.twilio.com/docs/messaging/api/message-resource)
- [API keys](https://www.twilio.com/docs/iam/api-keys)
- [Regras de SMS para Brasil](https://www.twilio.com/en-us/guidelines/br/sms)

Nenhuma variável Railway, widget Cloudflare, credencial, schema financeiro,
função de pagamento ou configuração externa mudou neste checkpoint.
