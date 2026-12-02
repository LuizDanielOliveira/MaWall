import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
  type ValidationArguments,
} from 'class-validator';
import { AlertSeverity } from '@prisma/client';
import {
  SUPPORTED_CURRENCIES,
  SUPPORTED_LOCALES,
  SUPPORTED_TIME_ZONES,
} from '@restaurant-os/money-core';
import {
  READY_AUTHORITIES,
  READY_OVERDUE_ALERTS,
  type ReadyAuthority,
  type ReadyOverdueAlert,
} from '../../kitchen/ready-clock';

/*
 * `@Omittable()` e nao `@IsOptional()` (16/11/2026), pelo motivo escrito no
 * bloco de `theme` do `update-storefront.dto.ts`: o segundo pula as regras do
 * campo para `undefined` E para `null`, e toda coluna desta tela e NOT NULL
 * (so a cor do sistema aceita null, e segue com `@IsOptional()`). O null
 * atravessava o DTO, o servico o mantinha e ele morria no update do Prisma:
 * 500 por um corpo que a fronteira tinha aceitado. Ausente continua sendo
 * "nao mexe"; null passa pelas regras do campo e volta 400.
 */
const Omittable = () =>
  ValidateIf((_object: unknown, value: unknown) => value !== undefined);

/** Ultimo minuto do dia: as colunas guardam minutos desde a meia-noite da filial. */
const LAST_MINUTE_OF_DAY = 1439;

type QuietHoursField = 'alertQuietHoursStart' | 'alertQuietHoursEnd';

/**
 * O silencio do push e UM par: `alert-delivery.policy.ts` (`estaNoSilencio`)
 * so silencia com os dois numeros e trata qualquer null como "sem silencio".
 * Um PATCH com so uma ponta deixaria a outra velha valendo (ligar o fim de
 * ontem com o inicio de hoje) ou um par meio nulo que a tela mostraria como
 * ligado e o envio como desligado. Entao: os dois inteiros 0..1439, diferentes
 * (inicio igual ao fim e "sem silencio" para o envio: quem quer desligar manda
 * os dois null), ou os dois null. A janela pode cruzar a meia-noite (1320 ->
 * 420), por isso inicio maior que o fim e valido.
 */
const QuietHoursPair = (partner: QuietHoursField) =>
  ValidateBy({
    name: 'quietHoursPair',
    constraints: [partner],
    validator: {
      validate(value: unknown, args: ValidationArguments) {
        const other = (args.object as Record<string, unknown>)[partner];
        if (value === null) return other === null;
        if (!isMinuteOfDay(value) || !isMinuteOfDay(other)) return false;
        return value !== other;
      },
      defaultMessage(args: ValidationArguments) {
        return `${args.property} e ${partner} vão juntos: os dois em minutos do dia (0 a ${LAST_MINUTE_OF_DAY}) e diferentes, ou os dois null para desligar o silêncio.`;
      },
    },
  });

function isMinuteOfDay(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= LAST_MINUTE_OF_DAY
  );
}

export class UpdateBranchSettingsDto {
  // Regionalização
  @Omittable()
  @IsIn(SUPPORTED_TIME_ZONES)
  timezone?: string;
  @Omittable() @IsIn(SUPPORTED_CURRENCIES) currency?: string;
  @Omittable() @IsIn(SUPPORTED_LOCALES) locale?: string;

  // Financeiro
  @Omittable() @IsNumber() @Min(0) @Max(100) serviceFeePercent?: number;
  @Omittable() @IsBoolean() allowDiscounts?: boolean;
  @Omittable()
  @IsNumber()
  @Min(0)
  @Max(100)
  defaultDiscountLimitPercent?: number;
  @Omittable() @IsBoolean() requireDiscountReason?: boolean;
  @Omittable() @IsBoolean() allowCourtesy?: boolean;
  @Omittable() @IsBoolean() requireCourtesyReason?: boolean;
  @Omittable() @IsBoolean() allowPartialPayments?: boolean;
  @Omittable() @IsBoolean() allowOverpayment?: boolean;

  // Caixa
  @Omittable() @IsBoolean() requireOpenCashRegisterForPayments?: boolean;
  @Omittable() @IsBoolean() blockCashCloseWithPendingBills?: boolean;
  @Omittable() @IsBoolean() requireCloseNoteOnCashDifference?: boolean;
  @Omittable() @IsBoolean() allowCashRegisterReopen?: boolean;

  // Estoque
  @Omittable() @IsBoolean() allowNegativeStock?: boolean;
  @Omittable() @IsBoolean() blockSaleWithoutStock?: boolean;
  @Omittable() @IsBoolean() autoMarkProductUnavailableWithoutStock?: boolean;
  @Omittable() @IsBoolean() lowStockAlertEnabled?: boolean;
  @Omittable()
  @IsIn([
    'ON_ORDER_SENT',
    'ON_ITEM_READY',
    'ON_ITEM_DELIVERED',
    'ON_BILL_CLOSED',
  ])
  stockConsumptionTiming?: string;

  // Pedidos e conta
  @Omittable() @IsBoolean() blockBillRequestWithPendingProduction?: boolean;
  @Omittable() @IsBoolean() allowNewOrdersAfterBillRequested?: boolean;
  @Omittable() @IsBoolean() allowCancelSentOrderBeforePreparation?: boolean;
  @Omittable() @IsBoolean() requireCancelReason?: boolean;

  // Reservas
  @Omittable()
  @IsInt()
  @Min(15)
  @Max(480)
  defaultReservationDurationMinutes?: number;
  @Omittable()
  @IsInt()
  @Min(0)
  @Max(240)
  reservationArrivalToleranceMinutes?: number;
  @Omittable()
  @IsInt()
  @Min(0)
  @Max(480)
  reservationNoShowAfterMinutes?: number;
  @Omittable() @IsBoolean() allowReservationWithoutCustomer?: boolean;
  @Omittable() @IsBoolean() allowReservationWithoutTable?: boolean;
  @Omittable() @IsBoolean() blockReservationConflict?: boolean;

  // Produção
  @Omittable() @IsInt() @Min(1) @Max(240) lateOrderThresholdMinutes?: number;
  @Omittable()
  @IsInt()
  @Min(1)
  @Max(360)
  criticalOrderThresholdMinutes?: number;
  @Omittable() @IsBoolean() allowDirectReadyFromOpen?: boolean;
  @Omittable() @IsBoolean() showDeliveredTicketsInKds?: boolean;
  // Pronto pelo tempo: quem diz que ficou pronto, "Balcao tambem" e quando
  // avisar o gerente. O vocabulario e o mesmo das CHECKs da migracao.
  @Omittable() @IsIn(READY_AUTHORITIES) readyAuthority?: ReadyAuthority;
  @Omittable() @IsBoolean() readyClockCounter?: boolean;
  @Omittable()
  @IsIn(READY_OVERDUE_ALERTS)
  readyOverdueAlert?: ReadyOverdueAlert;

  // Mesa
  @Omittable() @IsInt() @Min(0) @Max(1440) dirtyTableAlertMinutes?: number;
  @Omittable() @IsInt() @Min(0) @Max(1440) occupiedTableAlertMinutes?: number;
  @Omittable() @IsInt() @Min(0) @Max(1440) waitingPaymentAlertMinutes?: number;
  @Omittable() @IsBoolean() autoSetTableDirtyAfterSessionClose?: boolean;
  @Omittable() @IsBoolean() requireCleanBeforeNewSession?: boolean;

  // Impressão
  @Omittable() @IsBoolean() printKitchenTickets?: boolean;
  @Omittable() @IsBoolean() printBarTickets?: boolean;
  @Omittable() @IsBoolean() printCustomerBill?: boolean;
  @Omittable() @IsBoolean() autoPrintKitchenOnOrderSent?: boolean;
  @Omittable() @IsBoolean() autoPrintBarOnOrderSent?: boolean;
  @Omittable() @IsInt() @Min(1) @Max(5) autoPrintTicketCopies?: number;
  @Omittable() @IsInt() @Min(0) @Max(5) autoPrintCourierCopies?: number;

  // Mapa
  @Omittable() @IsBoolean() showTableTimers?: boolean;
  @Omittable() @IsBoolean() showReservationBadgesOnMap?: boolean;
  @Omittable() @IsBoolean() showCustomerNameOnOccupiedTable?: boolean;
  @Omittable() @IsInt() @Min(8) @Max(80) floorMapGridSize?: number;
  @Omittable() @IsBoolean() floorMapSnapToGrid?: boolean;

  // Alertas
  @Omittable() @IsBoolean() enableOperationalAlerts?: boolean;
  @Omittable() @IsBoolean() enableSoundAlerts?: boolean;
  @Omittable() @IsBoolean() enableBrowserNotifications?: boolean;
  // Push (aviso no celular): a gravidade minima que interrompe e o silencio
  // noturno, lidos por `alert-delivery.service.ts`. A gravidade e NOT NULL
  // (padrao CRITICAL no banco): null volta 400 como nos vizinhos; o silencio
  // aceita null nos dois para desligar.
  @Omittable()
  @IsIn(Object.values(AlertSeverity))
  alertDeliveryMinSeverity?: AlertSeverity;
  @Omittable()
  @QuietHoursPair('alertQuietHoursEnd')
  alertQuietHoursStart?: number | null;
  @Omittable()
  @QuietHoursPair('alertQuietHoursStart')
  alertQuietHoursEnd?: number | null;

  // Segurança
  @Omittable() @IsInt() @Min(0) @Max(1440) sessionTimeoutMinutes?: number;
  @Omittable() @IsBoolean() requireStrongPassword?: boolean;

  // Personalização — hex #rrggbb, ou null para voltar ao coral padrão.
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @Matches(/^#[0-9a-fA-F]{6}$/, {
    message: 'accentColor deve ser um hex #rrggbb.',
  })
  accentColor?: string | null;
}
