import {
  IsBoolean,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * O ATO DO TRABALHADOR: aceitar (ou retirar) aparecer ao cliente no
 * acompanhamento do pedido — nome, veiculo e posicao (D14 / S-04 (3)).
 *
 * `consentVersion` e obrigatoria nas duas direcoes: "aceitou" sem dizer O QUE
 * aceitou nao prova nada seis meses depois, e "retirou" precisa dizer de qual
 * versao esta se retirando. Mesmo desenho de `CourierRunToken.trackingConsentVersion`.
 */
export class CourierShareConsentDto {
  @IsBoolean()
  accepted!: boolean;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  @Matches(/^[A-Za-z0-9._-]+$/, {
    message: 'consentVersion: use letras, numeros, ponto, hifen ou sublinhado',
  })
  consentVersion!: string;
}
