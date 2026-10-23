export function ifoodOrderFixture() {
  return {
    id: 'order-ifood-1',
    merchant: { id: 'merchant-1' },
    orderType: 'DELIVERY',
    salesChannel: 'IFOOD',
    isTest: true,
    customer: { name: 'Cliente de teste', documentNumber: '12345678909' },
    delivery: {
      deliveredBy: 'MERCHANT',
      deliveryAddress: {
        streetName: 'Rua Flores',
        streetNumber: '10',
        neighborhood: 'Centro',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
    },
    items: [
      {
        id: 'external-product-1',
        uniqueId: 'unique-1',
        index: 1,
        externalCode: 'sku-1',
        name: 'Produto',
        quantity: 1,
        unit: 'UN',
        unitPrice: 25,
        optionsPrice: 0,
        totalPrice: 25,
      },
    ],
    total: {
      subTotal: 25,
      deliveryFee: 5,
      additionalFees: 0,
      benefits: 0,
      orderAmount: 30,
    },
    benefits: [] as Array<{
      value: number;
      target: string;
      targetId?: string;
      sponsorshipValues: Array<{ name: string; value: number }>;
    }>,
    additionalFees: [] as Array<{
      type: string;
      value: number;
      liabilities: Array<{ name: string; percentage: number }>;
    }>,
    payments: {
      prepaid: 30,
      pending: 0,
      methods: [
        {
          method: 'CREDIT',
          type: 'ONLINE',
          prepaid: true,
          value: 30,
          currency: 'BRL',
          card: { brand: 'VISA' },
          transaction: {
            authorizationCode: 'AUTH-123',
            acquirerDocument: '10573521000191',
          },
          cash: { changeFor: null as number | null },
        },
      ],
    },
  };
}
