import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  PartnerBranch as PartnerBranchContract,
  PartnerOrder as PartnerOrderContract,
  PartnerOrderItem as PartnerOrderItemContract,
  PartnerPage as PartnerPageContract,
  PartnerPayment as PartnerPaymentContract,
  PartnerProblemDetails as PartnerProblemDetailsContract,
  PartnerProduct as PartnerProductContract,
} from '@restaurant-os/contracts';

export class PartnerPageMetaDto {
  @ApiPropertyOptional({
    nullable: true,
    description: 'Cursor opaco da próxima página.',
  })
  nextCursor!: string | null;

  @ApiProperty()
  hasMore!: boolean;
}

export class PartnerBranchDto implements PartnerBranchContract {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ example: 'America/Sao_Paulo' })
  timezone!: string;

  @ApiProperty({ example: 'BRL' })
  currency!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export class PartnerProductDto implements PartnerProductContract {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  categoryId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  sku!: string | null;

  @ApiProperty()
  type!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  description!: string | null;

  @ApiProperty({ type: 'integer', minimum: 0 })
  priceCents!: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, nullable: true })
  preparationTimeMinutes!: number | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  isAvailable!: boolean;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export class PartnerOrderItemDto implements PartnerOrderItemContract {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  productId!: string | null;

  @ApiProperty({ type: 'integer', minimum: 1 })
  quantity!: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  unitPriceCents!: number;

  @ApiProperty()
  status!: string;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  sentAt!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  startedAt!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  readyAt!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  deliveredAt!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  cancelledAt!: string | null;
}

export class PartnerOrderDto implements PartnerOrderContract {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  tableSessionId!: string | null;

  @ApiProperty()
  channel!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  subtotalCents!: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  totalCents!: number;

  @ApiProperty()
  status!: string;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  sentAt!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;

  @ApiProperty({ type: () => PartnerOrderItemDto, isArray: true })
  items!: PartnerOrderItemDto[];
}

export class PartnerPaymentDto implements PartnerPaymentContract {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  billId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  cashRegisterId!: string | null;

  @ApiProperty()
  method!: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  amountCents!: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, nullable: true })
  tenderedCents!: number | null;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, nullable: true })
  changeCents!: number | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class PartnerBranchesPageDto implements PartnerPageContract<PartnerBranchDto> {
  @ApiProperty({ type: () => PartnerBranchDto, isArray: true })
  data!: PartnerBranchDto[];

  @ApiProperty({ type: () => PartnerPageMetaDto })
  page!: PartnerPageMetaDto;
}

export class PartnerProductsPageDto implements PartnerPageContract<PartnerProductDto> {
  @ApiProperty({ type: () => PartnerProductDto, isArray: true })
  data!: PartnerProductDto[];

  @ApiProperty({ type: () => PartnerPageMetaDto })
  page!: PartnerPageMetaDto;
}

export class PartnerOrdersPageDto implements PartnerPageContract<PartnerOrderDto> {
  @ApiProperty({ type: () => PartnerOrderDto, isArray: true })
  data!: PartnerOrderDto[];

  @ApiProperty({ type: () => PartnerPageMetaDto })
  page!: PartnerPageMetaDto;
}

export class PartnerPaymentsPageDto implements PartnerPageContract<PartnerPaymentDto> {
  @ApiProperty({ type: () => PartnerPaymentDto, isArray: true })
  data!: PartnerPaymentDto[];

  @ApiProperty({ type: () => PartnerPageMetaDto })
  page!: PartnerPageMetaDto;
}

export class PartnerProblemDetailsDto implements PartnerProblemDetailsContract {
  @ApiProperty({ format: 'uri' })
  type!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: 'integer' })
  status!: number;

  @ApiProperty()
  detail!: string;

  @ApiPropertyOptional()
  instance?: string;

  @ApiPropertyOptional()
  requestId?: string;

  @ApiPropertyOptional()
  code?: string;

  @ApiPropertyOptional({ type: 'integer', nullable: true })
  limit?: number | null;

  @ApiPropertyOptional({ type: 'integer', nullable: true })
  remaining?: number | null;
}
