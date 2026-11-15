import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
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

export class UpdateBranchSettingsDto {
  // Regionalização
  @IsOptional()
  @IsIn(SUPPORTED_TIME_ZONES)
  timezone?: string;
  @IsOptional() @IsIn(SUPPORTED_CURRENCIES) currency?: string;
  @IsOptional() @IsIn(SUPPORTED_LOCALES) locale?: string;

  // Financeiro
  @IsOptional() @IsNumber() @Min(0) @Max(100) serviceFeePercent?: number;
  @IsOptional() @IsBoolean() allowDiscounts?: boolean;
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  defaultDiscountLimitPercent?: number;
  @IsOptional() @IsBoolean() requireDiscountReason?: boolean;
  @IsOptional() @IsBoolean() allowCourtesy?: boolean;
  @IsOptional() @IsBoolean() requireCourtesyReason?: boolean;
  @IsOptional() @IsBoolean() allowPartialPayments?: boolean;
  @IsOptional() @IsBoolean() allowOverpayment?: boolean;

  // Caixa
  @IsOptional() @IsBoolean() requireOpenCashRegisterForPayments?: boolean;
  @IsOptional() @IsBoolean() blockCashCloseWithPendingBills?: boolean;
  @IsOptional() @IsBoolean() requireCloseNoteOnCashDifference?: boolean;
  @IsOptional() @IsBoolean() allowCashRegisterReopen?: boolean;

  // Estoque
  @IsOptional() @IsBoolean() allowNegativeStock?: boolean;
  @IsOptional() @IsBoolean() blockSaleWithoutStock?: boolean;
  @IsOptional() @IsBoolean() autoMarkProductUnavailableWithoutStock?: boolean;
  @IsOptional() @IsBoolean() lowStockAlertEnabled?: boolean;
  @IsOptional()
  @IsIn([
    'ON_ORDER_SENT',
    'ON_ITEM_READY',
    'ON_ITEM_DELIVERED',
    'ON_BILL_CLOSED',
  ])
  stockConsumptionTiming?: string;

  // Pedidos e conta
  @IsOptional() @IsBoolean() blockBillRequestWithPendingProduction?: boolean;
  @IsOptional() @IsBoolean() allowNewOrdersAfterBillRequested?: boolean;
  @IsOptional() @IsBoolean() allowCancelSentOrderBeforePreparation?: boolean;
  @IsOptional() @IsBoolean() requireCancelReason?: boolean;

  // Reservas
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(480)
  defaultReservationDurationMinutes?: number;
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(240)
  reservationArrivalToleranceMinutes?: number;
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(480)
  reservationNoShowAfterMinutes?: number;
  @IsOptional() @IsBoolean() allowReservationWithoutCustomer?: boolean;
  @IsOptional() @IsBoolean() allowReservationWithoutTable?: boolean;
  @IsOptional() @IsBoolean() blockReservationConflict?: boolean;

  // Produção
  @IsOptional() @IsInt() @Min(1) @Max(240) lateOrderThresholdMinutes?: number;
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(360)
  criticalOrderThresholdMinutes?: number;
  @IsOptional() @IsBoolean() allowDirectReadyFromOpen?: boolean;
  @IsOptional() @IsBoolean() showDeliveredTicketsInKds?: boolean;
  // Pronto pelo tempo: quem diz que ficou pronto, "Balcao tambem" e quando
  // avisar o gerente. O vocabulario e o mesmo das CHECKs da migracao.
  @IsOptional() @IsIn(READY_AUTHORITIES) readyAuthority?: ReadyAuthority;
  @IsOptional() @IsBoolean() readyClockCounter?: boolean;
  @IsOptional()
  @IsIn(READY_OVERDUE_ALERTS)
  readyOverdueAlert?: ReadyOverdueAlert;

  // Mesa
  @IsOptional() @IsInt() @Min(0) @Max(1440) dirtyTableAlertMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1440) occupiedTableAlertMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1440) waitingPaymentAlertMinutes?: number;
  @IsOptional() @IsBoolean() autoSetTableDirtyAfterSessionClose?: boolean;
  @IsOptional() @IsBoolean() requireCleanBeforeNewSession?: boolean;

  // Impressão
  @IsOptional() @IsBoolean() printKitchenTickets?: boolean;
  @IsOptional() @IsBoolean() printBarTickets?: boolean;
  @IsOptional() @IsBoolean() printCustomerBill?: boolean;
  @IsOptional() @IsBoolean() autoPrintKitchenOnOrderSent?: boolean;
  @IsOptional() @IsBoolean() autoPrintBarOnOrderSent?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(5) autoPrintTicketCopies?: number;
  @IsOptional() @IsInt() @Min(0) @Max(5) autoPrintCourierCopies?: number;

  // Mapa
  @IsOptional() @IsBoolean() showTableTimers?: boolean;
  @IsOptional() @IsBoolean() showReservationBadgesOnMap?: boolean;
  @IsOptional() @IsBoolean() showCustomerNameOnOccupiedTable?: boolean;
  @IsOptional() @IsInt() @Min(8) @Max(80) floorMapGridSize?: number;
  @IsOptional() @IsBoolean() floorMapSnapToGrid?: boolean;

  // Alertas
  @IsOptional() @IsBoolean() enableOperationalAlerts?: boolean;
  @IsOptional() @IsBoolean() enableSoundAlerts?: boolean;
  @IsOptional() @IsBoolean() enableBrowserNotifications?: boolean;

  // Segurança
  @IsOptional() @IsInt() @Min(0) @Max(1440) sessionTimeoutMinutes?: number;
  @IsOptional() @IsBoolean() requireStrongPassword?: boolean;

  // Personalização — hex #rrggbb, ou null para voltar ao coral padrão.
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @Matches(/^#[0-9a-fA-F]{6}$/, {
    message: 'accentColor deve ser um hex #rrggbb.',
  })
  accentColor?: string | null;
}
