import { PublicOrderPaymentIntent } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Max,
  Min,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import {
  CUSTOMER_CONTEXT_SHAPE,
  TABLE_CONTEXT_SHAPE,
} from '../public-order-context';

export class PublicOrderModifierDto {
  @IsString()
  @MaxLength(64)
  modifierId!: string;

  @IsInt()
  @Min(1)
  @Max(10)
  quantity!: number;
}

export class PublicOrderItemDto {
  @IsString()
  @MaxLength(64)
  productId!: string;

  /**
   * Complementos escolhidos. Só ids e quantidades — o PREÇO nunca vem daqui,
   * pelo mesmo motivo do troco e da taxa de entrega: quem calcula é o servidor.
   * O teto de 20 impede uma linha com centenas de escolhas inflar o ticket.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PublicOrderModifierDto)
  modifiers?: PublicOrderModifierDto[];

  @IsInt()
  @Min(1)
  // Teto por linha. O teto do pedido inteiro é configurável por filial; este
  // existe para que uma única linha não consiga expressar 5.000 unidades.
  @Max(20)
  quantity!: number;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  note?: string;
}

// [freeze:dto:card:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts — PublicOrderCardDto, a fronteira do escopo PCI
/**
 * O CARTÃO DEPOIS DE CIFRADO — e a fronteira do escopo PCI é a lista de campos
 * desta classe.
 *
 * NÃO HÁ `number`, `expMonth`, `expYear`, `cvv`, `holder` NEM `taxId` AQUI, e a
 * ausência é a feature: o número do cartão, a validade, o código de segurança,
 * o nome e o CPF do portador entram no cifrador do provedor DENTRO do navegador
 * (chave pública do PagBank) e o que chega neste servidor é `encrypted`, um
 * blob opaco que só o provedor abre. Enquanto isso for verdade, a empresa fica
 * FORA do escopo do PCI-DSS. Um campo a mais aqui — nem que fosse "só os quatro
 * últimos dígitos" — é um dado de portador a mais atravessando o nosso
 * processo, e o custo disso não é um bug: é uma auditoria.
 *
 * ELE NÃO É PERSISTIDO EM LUGAR NENHUM. `canonicalIdempotencyRequest` remove
 * este campo antes de o kernel gravar o `request` no journal — se não
 * removesse, o blob ficaria no banco, no backup e na réplica. E ele também sai
 * da identidade do pedido pelo motivo prático: é de uso único, então a
 * retentativa legítima traz um blob NOVO com o mesmo `clientRequestId`, e um
 * pedido que mudou de identidade a cada tentativa colidiria na idempotência.
 */
export class PublicOrderCardDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  savedCardId?: string;
  /**
   * O TOKEN DE USO UNICO, emitido pelo SDK do provedor dentro do navegador.
   *
   * O campo que existia aqui era `encrypted`: um blob que o SDK do PagBank
   * produzia a partir dos digitos que os inputs da loja seguravam. A troca nao
   * e de nome. Com Secure Fields, o numero do cartao nao passa nem pelo
   * JavaScript da loja — nasce e morre dentro de um iframe de outra origem — e
   * o que chega aqui e um identificador que nao e reversivel, nao vale duas
   * vezes e expira.
   *
   * A RESTRICAO DE FORMA e defesa de recurso, e nao validacao do token: quem
   * sabe se ele vale e o provedor. O que ela impede e esta rota anonima
   * repassar bytes arbitrarios adiante — sem teto e sem alfabeto, o campo
   * vira um canal para empurrar payload para dentro de uma requisicao
   * autenticada com a credencial do lojista.
   */
  @ValidateIf((card: PublicOrderCardDto) => !card.encrypted)
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{16,128}$/)
  token!: string;

  /**
   * O CARTAO CIFRADO PELO SDK DO PAGBANK — so quando a filial recebe cartao
   * pelo PagBank (`onlinePayment.card.provider = 'pagbank'`).
   *
   * E o blob RSA que `PagSeguro.encryptCard` produz NO NAVEGADOR com a chave
   * publica da conta do restaurante: base64, algumas centenas de caracteres,
   * irreversivel sem a chave privada que so o PagBank tem. Atravessa opaco,
   * como o token do Mercado Pago, e sai da identidade do pedido junto com o
   * resto de `card` (`canonicalIdempotencyRequest`).
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9+/=]{100,2048}$/)
  encrypted?: string;

  /**
   * NOME IMPRESSO NO CARTAO — o PagBank exige `card.holder.name` ao lado do
   * blob. So viaja com `encrypted`; o Mercado Pago o recebe na tokenizacao.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[\p{L}][\p{L} .'-]{1,59}$/u)
  holderName?: string;

  /**
   * Parcelas escolhidas. O teto REAL e a politica da filial
   * (`publicOrderCardMaxInstallments`), conferida no servico; o 12 daqui e o
   * limite do vocabulario, para um corpo montado a mao nao pedir 900 parcelas
   * e fazer a divisao do piso por parcela virar zero.
   */
  @IsInt()
  @Min(1)
  @Max(12)
  installments!: number;

  /**
   * A BANDEIRA, como o provedor a nomeia (`master`, `visa`, `elo`...).
   *
   * Ela vem do navegador porque quem a descobre e o SDK, a partir do BIN — os
   * seis primeiros digitos, que identificam o EMISSOR e nao o portador. E o
   * unico jeito de a API saber a bandeira sem ver o cartao.
   *
   * NAO E CONFIAVEL, e nao precisa ser: o provedor confere a bandeira contra o
   * proprio token e recusa a divergencia. Uma bandeira mentida nao cobra
   * ninguem; produz uma recusa.
   */
  @IsString()
  @Matches(/^[a-z0-9_]{2,32}$/)
  paymentMethodId!: string;

  /**
   * O emissor, quando o SDK o resolve. Opcional porque a resolucao depende de
   * o BIN estar na base do provedor, e um BIN novo legitimamente nao esta —
   * exigir aqui recusaria cartoes bons.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,16}$/)
  issuerId?: string | null;

  /**
   * E-MAIL DO PAGADOR — opcional, e a opcionalidade tem um custo declarado.
   *
   * O provedor exige o campo na cobranca. Sem ele, o servico manda uma
   * constante nossa, que nao afirma nada sobre o cliente e por isso e o sinal
   * mais pobre que o antifraude pode receber — taxa de aprovacao pior. E um
   * preco escolhido: obrigar quem quer um lanche a entregar e-mail custa mais
   * pedidos do que o antifraude devolve.
   */
  @IsOptional()
  @IsEmail()
  @MaxLength(120)
  payerEmail?: string | null;

  /**
   * CPF DO TITULAR, so digitos. O banco confere o CPF contra o cartao, entao a
   * ausencia dele e uma recusa a mais em cartao de terceiro.
   *
   * ONZE DIGITOS EXATOS e nao "ate 14": o adapter envia
   * `identification.type: 'CPF'`, e mandar um CNPJ debaixo desse rotulo e uma
   * divergencia que o provedor recusa sem dizer por que. Quando houver cartao
   * empresarial nesta loja, o tipo entra junto com o numero, no mesmo campo —
   * nunca um numero maior sob o rotulo antigo.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{11}$/)
  payerDocument?: string | null;

  /**
   * O PERFIL DE DISPOSITIVO colhido pelo `security.js` do provedor.
   *
   * OPACO PARA NOS, de propósito: nao lemos, nao interpretamos e nao guardamos
   * — ele atravessa direto para o cabecalho `X-meli-session-id` da cobranca. A
   * restricao de forma existe pelo mesmo motivo do token: impedir que a rota
   * anonima repasse bytes arbitrarios adiante.
   *
   * AUSENCIA E LEGITIMA. Bloqueador de conteudo, rede lenta, ou o cliente que
   * tocou em "Pagar" antes de a coleta terminar. A cobranca sai sem ele, com
   * nota de risco pior — que e melhor que nao sair.
   *
   * A FORMA REAL DO VALOR, medida e nao suposta. A versao anterior desta regra
   * era `/^[A-Za-z0-9_-]{8,128}$/`, e ela RECUSAVA cem por cento dos perfis que
   * o provedor emite. O `security.js` servido hoje traz o valor cravado no
   * proprio arquivo:
   *
   *   Z = "armor.<64 hex>...<32 hex>"   // 231 caracteres, DOIS pontos
   *
   * e faz `window.MP_DEVICE_SESSION_ID = dps`. Dois motivos independentes de
   * recusa: o ponto esta fora da classe, e 231 estoura o teto de 128. O efeito
   * era mudo dos dois lados — o navegador devolvia `null` e a cobranca saia sem
   * cabecalho, exatamente como se o cliente usasse bloqueador. Um gate que
   * recusa TUDO e indistinguivel de um gate que nunca roda.
   *
   * O PONTO ENTRA, O RESTO NAO. A classe continua sendo lista de permissao, e
   * nao de proibicao, porque este valor vira CABECALHO HTTP: aceitar CR, LF ou
   * espaco aqui seria oferecer injecao de cabecalho a uma rota anonima. Ponto,
   * hifen e sublinhado sao seguros nesse contexto; o teto de 512 da folga sobre
   * os 231 observados sem deixar a rota carregar um cabecalho de tamanho
   * arbitrario. E a mesma classe que o proprio provedor usa para validar o
   * valor no `localStorage` (`/^\d+-\d+-[a-zA-Z0-9._-]+$/`).
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_.-]{8,512}$/)
  deviceId?: string | null;
}
// [freeze:dto:card:end]

export class CreatePublicOrderDto {
  /** Protocolo canonico; credenciais ficam exclusivamente nos headers/ephemeros. */
  @IsOptional()
  @IsIn(['v5'])
  orderProtocol?: 'v5';

  @IsOptional()
  @IsString()
  @Matches(CUSTOMER_CONTEXT_SHAPE)
  @MaxLength(80)
  customerContextRef?: string;

  @IsOptional()
  @IsString()
  @Matches(TABLE_CONTEXT_SHAPE)
  @MaxLength(100)
  tableContextRef?: string;

  /**
   * Idempotência do duplo-toque, gerada pelo cliente.
   *
   * Deliberadamente FORA do `IdempotencyService`: aquele conta chaves ambíguas
   * por tenant sem separar origem anônima da origem do operador, e ao atingir o
   * teto TODO comando idempotente do tenant passa a receber 429 — inclusive
   * fluxo de pagamento. Aqui a colisão bate numa `@@unique` e devolve a linha
   * que já existe.
   */
  @IsUUID('4')
  clientRequestId!: string;

  @IsString()
  @MaxLength(80)
  customerName!: string;

  @IsString()
  @MaxLength(24)
  customerPhone!: string;

  /** Documento do destinatario da nota; nunca substitui o CPF do pagador. */
  @IsOptional()
  @IsString()
  @MaxLength(18)
  fiscalRecipientTaxId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PublicOrderItemDto)
  items!: PublicOrderItemDto[];

  /**
   * Retirada, entrega ou NA MESA. O `channel` do pedido sai DAQUI — antes era
   * `TAKEAWAY` fixo, o que fazia todo pedido de entrega virar retirada em
   * silencio, mesmo com a entrega ligada na filial.
   *
   * `TABLE` (Loja App v5, D5) e o pedido feito pelo QR impresso na mesa: vira
   * `channel: DINE_IN` e exige `tableToken`. Nao ha endereco, nao ha taxa e
   * nao ha agendamento — a mesa e um atendimento vivo, e o servico recusa
   * `scheduledFor` junto com `TABLE` (D26).
   */
  @IsIn(['PICKUP', 'DELIVERY', 'TABLE'])
  fulfillment!: 'PICKUP' | 'DELIVERY' | 'TABLE';

  /**
   * O TOKEN LIDO DO QR DA MESA (D5/D28) — obrigatorio com `fulfillment:
   * 'TABLE'`, ignorado nos outros dois; a exigencia vive no servico, que sabe
   * dizer o que fazer ("leia o QR de novo") em vez de so acusar a falta.
   *
   * E CREDENCIAL, NAO IDENTIDADE DO PEDIDO: `canonicalIdempotencyRequest` o
   * remove antes de o kernel gravar o corpo no journal, pelo mesmo motivo do
   * `captchaToken` — ele prova onde o cliente esta sentado, nao o que ele
   * pediu, e uma retentativa legitima com o mesmo `clientRequestId` nao pode
   * virar "outro pedido" porque o QR foi relido. Nunca e gravado em claro: o
   * ticket guarda `tableId` + `tableQrTokenHash` (SHA-256), e o servidor o
   * procura pelo hash DENTRO da loja do slug — um QR de outra filial nao abre
   * mesa nenhuma aqui (S-06).
   *
   * O teto de 128 e defesa de recurso, como o do captcha: o formato real
   * (base64url de `randomBytes`) tem 43 caracteres, e sem teto esta rota
   * anonima aceitaria um hash de megabytes.
   */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  tableToken?: string;

  /**
   * A cotacao de entrega, assinada e congelada por `POST /quote`.
   *
   * OBRIGATORIO quando `fulfillment === "DELIVERY"` — a validacao vive no
   * servico, e nao aqui, porque depende de outro campo e porque a mensagem
   * precisa dizer o que fazer ("confirme o endereco"), nao apenas que faltou.
   *
   * Endereco, coordenada, precisao, distancia e TAXA saem daqui de dentro.
   * Nenhum deles tem campo proprio no corpo: se tivesse, o cliente escolheria
   * quanto pagar de entrega, que e a mesma falha que o troco calculado no
   * servidor evita do outro lado.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  quoteToken?: string;

  /**
   * O CUPOM QUE A TELA MOSTROU APLICADO quando a pessoa tocou em "Fazer
   * pedido" (02/10/2026) — o `coupon.code` da cotacao cujo `quoteToken` vai
   * neste mesmo corpo.
   *
   * NAO E DINHEIRO E NAO APLICA NADA. O desconto continua saindo SO do token
   * assinado (`quoteToken`); este campo e a outra metade de uma conferencia:
   * "o token que voce esta mandando carrega o cupom que voce viu?". Se nao
   * carrega (ou carrega outro), o envio recusa com 422
   * `PUBLIC_COUPON_UNAVAILABLE` + `couponReason: 'QUOTE_STALE'` ANTES de
   * qualquer escrita ou cobranca — o defeito de 01/10 era exatamente o
   * contrario: o token da cotacao refeita no login saiu sem o cupom, e o
   * pedido nasceu pelo preco cheio, calado.
   *
   * OPCIONAL, e ausente significa o comportamento de sempre: bundle anterior
   * nao manda e continua funcionando. A loja so o manda quando o status
   * anuncia `capabilities.couponConfirmation` — com `forbidNonWhitelisted`,
   * um campo novo contra uma API anterior seria 400 em todo pedido com cupom.
   *
   * ENTRA NA IDENTIDADE DO PEDIDO (`canonicalIdempotencyRequest`) — ver la.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  confirmedCouponCode?: string;

  /**
   * Como o cliente vai pagar. OBRIGATORIO e sem default: sem isso o pedido
   * chega na cozinha e alguem descobre na porta que ninguem sabe como receber.
   */
  @IsEnum(PublicOrderPaymentIntent)
  paymentIntent!: PublicOrderPaymentIntent;

  /**
   * Com quanto o cliente vai pagar em dinheiro. O TROCO nao vem daqui — ele e
   * calculado pelo servidor. Se viesse do corpo, bastaria declarar "paguei com
   * 200, devolva 195" num pedido de R$ 5 para transformar o entregador num
   * caixa eletronico.
   *
   * Ausente ou `null` significa "levo contado", que e resposta legitima.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  cashTenderedCents?: number;

  /** Ex.: "vou pagar com nota de 100". Texto livre, sanitizado. */
  @IsOptional()
  @IsString()
  @MaxLength(140)
  paymentIntentNote?: string;

  /**
   * PARA QUANDO. Ausente significa "para agora", que e o comportamento de todo
   * pedido que existe hoje.
   *
   * ISO com fuso, e nao "HH:MM": o cliente pode estar em outro fuso que o da
   * loja (viajando, ou com o aparelho errado), e um horario sem fuso obrigaria
   * o servidor a adivinhar de quem e o relogio. As tres travas — antecedencia
   * minima, teto de dias e a agenda da filial — vivem no servico, porque
   * dependem de dados da loja que o DTO nao conhece.
   */
  @IsOptional()
  @IsISO8601()
  scheduledFor?: string;

  /**
   * Isca. Campo invisível no formulário: gente não preenche, robô preenche
   * tudo. Preenchido, a resposta é indistinguível de sucesso e nada é gravado —
   * responder com erro ensinaria o autor do robô a contornar.
   */
  @IsOptional()
  @IsString()
  @MaxLength(0)
  website?: string;

  /**
   * Milissegundos desde a abertura da tela, medido no cliente.
   *
   * É uma barreira de custo, não uma prova: dá para forjar. Vale porque robô de
   * formulário genérico envia em menos de um segundo, e três segundos não
   * atrapalham ninguém que realmente escolheu comida.
   *
   * CONTINUA `@IsOptional` NO DTO, E ISSO É PROPOSITAL. Recusar aqui devolveria
   * 400 com a lista de campos faltando — que é um mapa de como passar. A
   * ausência é tratada em `looksAutomated`, onde a resposta é indistinguível
   * de sucesso. A validação diz o formato; a decisão é do serviço.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  elapsedMs?: number;

  /**
   * Token do captcha, quando a instalação tiver captcha configurado.
   *
   * `@IsOptional` PELO MESMO MOTIVO DO `elapsedMs`: recusar aqui devolveria 400
   * com a lista de campos faltando, que é um mapa de como passar. Quem decide é
   * `CaptchaService` + `captchaAdmission`, onde a ausência tem o mesmo destino
   * de um token inválido — e onde a política sabe distinguir "o provedor disse
   * não" de "o provedor não respondeu".
   *
   * O TAMANHO É A ÚNICA COISA VALIDADA AQUI, e é uma defesa de recurso, não de
   * fraude: sem teto, esta rota anônima viraria um amplificador que repassa
   * megabytes para o `siteverify` do provedor a cada requisição.
   *
   * NÃO ENTRA NA IDENTIDADE DO PEDIDO. `canonicalIdempotencyRequest` remove
   * este campo junto com `elapsedMs`: o token é de uso único e muda a cada
   * tentativa, então mantê-lo faria a retentativa legítima (mesmo
   * `clientRequestId`, token novo) ser lida como OUTRO pedido e colidir na
   * idempotência. Ele mede a sessão, não a comida.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  captchaToken?: string;

  // [freeze:dto:card-field:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts — o campo `card` do pedido
  /**
   * O CARTÃO — já cifrado pelo navegador, e SÓ isso.
   *
   * Ver `PublicOrderCardDto`. Ausente em todo pedido que não é `CARD_ONLINE`;
   * obrigatório quando é (a exigência mora no serviço, que conhece a política
   * da filial, e não aqui).
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => PublicOrderCardDto)
  card?: PublicOrderCardDto;
  // [freeze:dto:card-field:end]

  /**
   * A VERSÃO DO AVISO DE PRIVACIDADE QUE A PESSOA LEU E ACEITOU.
   *
   * `@IsOptional` E NÃO OBRIGATÓRIO, e a escolha é deliberada. A vitrine pode
   * subir depois da API ou ficar num rollback — é a mesma regra que governa
   * cada campo novo desta rota. Exigir aqui transformaria "bundle antigo" em
   * "loja que não recebe pedido", que é o pior desfecho possível para uma
   * frente de privacidade: ninguém fica mais protegido, e o restaurante para
   * de vender.
   *
   * AUSENTE SIGNIFICA "NÃO ACEITOU AVISO NENHUM", e o ticket registra isso
   * como nulo. Não há default: um default fabricaria consentimento, que é o
   * oposto exato do que a coluna existe para provar.
   *
   * O INSTANTE NÃO VEM DAQUI. O corpo diz QUAL versão foi mostrada; o carimbo
   * `privacyConsentAt` é do relógio do servidor. Um horário de aceite que o
   * próprio interessado escolhe não prova nada.
   *
   * O formato é fechado (`AAAA-MM-DD` mais um sufixo curto opcional) para que
   * a coluna continue sendo uma VERSÃO e não um campo de texto livre anônimo
   * escrevendo o que quiser num banco.
   */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/, {
    message: 'privacyNoticeVersion invalido',
  })
  privacyNoticeVersion?: string;
  /** Informational notice was shown; never interpreted as explicit consent. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/)
  privacyNoticePresentedVersion?: string;
}
