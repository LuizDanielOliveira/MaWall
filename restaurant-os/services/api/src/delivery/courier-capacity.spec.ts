import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCourierDto, UpdateCourierDto } from './delivery.dto';
import { changedCourierFields } from './delivery.service';

/**
 * A CAPACIDADE DO ENTREGADOR NO CADASTRO (Entregas V3 8.4, V3-AI03): as
 * faixas sao as CHECKs do banco, `null` limpa (volta a herdar o padrao da
 * filial), e a trilha diz so o que mudou — mexer na capacidade nao aparece
 * como mexida na remuneracao.
 */
describe('capacidade do entregador — DTO e trilha', () => {
  const errorsOf = async (dto: object, cls = UpdateCourierDto) =>
    (await validate(plainToInstance(cls, dto))).map((e) => e.property);

  it('faixas: 1..50 itens e 1..10 paradas; null e ausente passam', async () => {
    expect(await errorsOf({ capacityUnits: 8, maxStops: 4 })).toEqual([]);
    expect(await errorsOf({ capacityUnits: null, maxStops: null })).toEqual([]);
    expect(await errorsOf({})).toEqual([]);
    expect(await errorsOf({ capacityUnits: 0 })).toEqual(['capacityUnits']);
    expect(await errorsOf({ capacityUnits: 51 })).toEqual(['capacityUnits']);
    expect(await errorsOf({ capacityUnits: 2.5 })).toEqual(['capacityUnits']);
    expect(await errorsOf({ maxStops: 11 })).toEqual(['maxStops']);
    expect(
      await errorsOf({ name: 'Ana', maxStops: 0 }, CreateCourierDto),
    ).toEqual(['maxStops']);
  });

  it('a trilha lista so os campos que mudaram; capacidade nao vira remuneracao', () => {
    const before = {
      name: 'Ana',
      payModel: 'PER_KM',
      payPerKmCents: 150,
      payZoneCents: [100, 200],
      capacityUnits: null,
      maxStops: null,
    };
    expect(
      changedCourierFields(before, {
        ...before,
        capacityUnits: 8,
        maxStops: 3,
      }),
    ).toEqual(['capacityUnits', 'maxStops']);
    expect(
      changedCourierFields(before, { ...before, payZoneCents: [100, 250] }),
    ).toEqual(['payZoneCents']);
    expect(changedCourierFields(before, { ...before })).toEqual([]);
  });
});
