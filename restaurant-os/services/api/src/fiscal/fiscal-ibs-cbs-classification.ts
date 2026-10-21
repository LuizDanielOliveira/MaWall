/** Official SVRS table captured 2026-10-21. Only indNFCe=true entries.
 * https://dfe-portal.svrs.rs.gov.br/DFE/TabelaClassificacaoTributaria
 * Source JSON SHA256: 3b8511bf1537deabe1db6e5cdd5f583c97cc6c61a8ef346796a3adcad3c29a19
 * These flags validate the accountant's choice; they never choose a tax treatment.
 */
export const IBS_CBS_NFCE_CLASSIFICATIONS: Readonly<
  Record<
    string,
    {
      cst: string;
      ibsReduction: string;
      cbsReduction: string;
      validFrom: string;
      validUntil: string | null;
      requiresAdditionalGroups: boolean;
      description: string;
    }
  >
> = {
  '200002': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento ou importação para produtor rural não contribuinte ou TAC',
  },
  '200003': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Vendas de produtos destinados à alimentação humana (Anexo I)',
  },
  '200004': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Fornecimento de dispositivos médicos (Anexo XII)',
  },
  '200006': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Situação de emergência de saúde pública reconhecida pelo Poder público',
  },
  '200007': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos dispositivos de acessibilidade próprios para pessoas com deficiência (Anexo XIII)',
  },
  '200009': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Fornecimento dos medicamentos registrados na Anvisa',
  },
  '200010': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos medicamentos registrados na Anvisa, adquiridos por órgãos da administração pública',
  },
  '200012': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Situação de emergência de saúde pública reconhecida pelo Poder público',
  },
  '200013': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento de tampões higiênicos, absorventes higiênicos internos ou externos',
  },
  '200014': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos produtos hortícolas, frutas e ovos (Anexo XV)',
  },
  '200015': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Venda de automóveis de passageiros de fabricação nacional adquiridos por motoristas profissionais ou pessoas com deficiência',
  },
  '200020': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Operação praticada por sociedades cooperativas optantes por regime específico do IBS e CBS',
  },
  '200030': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Venda dos dispositivos médicos  (Anexo IV)',
  },
  '200031': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos dispositivos de acessibilidade próprios para pessoas com deficiência (Anexo V)',
  },
  '200032': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos medicamentos registrados na Anvisa ou produzidos por farmácias de manipulação, ressalvados os medicamentos sujeitos à alíquota zero',
  },
  '200033': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento das composições para nutrição enteral e parenteral (Anexo VI)',
  },
  '200034': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos alimentos destinados ao consumo humano (Anexo VII)',
  },
  '200035': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos produtos de higiene pessoal e limpeza (Anexo VIII)',
  },
  '200036': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento de produtos agropecuários, aquícolas, pesqueiros, florestais e extrativistas vegetais in natura',
  },
  '200038': {
    cst: '200',
    ibsReduction: '60',
    cbsReduction: '60',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento dos insumos agropecuários e aquícolas (Anexo IX)',
  },
  '200047': {
    cst: '200',
    ibsReduction: '40',
    cbsReduction: '40',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Bares e Restaurantes',
  },
  '200053': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2026-01-01',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento de medicamentos registrados na Anvisa, quando  classificados como soros ou vacinas',
  },
  '200054': {
    cst: '200',
    ibsReduction: '100',
    cbsReduction: '100',
    validFrom: '2026-01-01',
    validUntil: null,
    requiresAdditionalGroups: true,
    description:
      'Fornecimento de bem material pela cooperativa de produção agropecuária a associado não sujeito ao regime regular do IBS e da CBS',
  },
  '410001': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento de bonificações quando constem no documento fiscal e que não dependam de evento posterior',
  },
  '410003': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: true,
    description: 'Doações sem contraprestação em benefício do doador',
  },
  '410005': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimentos realizados pela União, pelos Estados, pelo Distrito Federal e pelos Municípios',
  },
  '410006': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimentos realizados por entidades religiosas e templos de qualquer culto',
  },
  '410007': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimentos realizados por partidos políticos, entidades sindicais e instituições de educação e de assistência social',
  },
  '410008': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimentos de livros, jornais, periódicos e do papel destinado a sua impressão',
  },
  '410009': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimentos de fonogramas e videofonogramas musicais produzidos no Brasil',
  },
  '410012': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Fornecimento de condomínio edilício não optante pelo regime regular',
  },
  '410014': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Fornecimento de produtor rural não contribuinte',
  },
  '410019': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Exclusão da gorjeta na base de cálculo no fornecimento de alimentação',
  },
  '410020': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Exclusão do valor de intermediação na base de cálculo no fornecimento de alimentação',
  },
  '410026': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-09-30',
    validUntil: null,
    requiresAdditionalGroups: true,
    description: 'Doação com anulação de crédito',
  },
  '410029': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-11-19',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Operações acobertadas somente pelo ICMS',
  },
  '410035': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2026-01-01',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Fornecimento realizado por nanoempreendedor',
  },
  '410999': {
    cst: '410',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description:
      'Operações não onerosas sem previsão de tributação, não especificadas anteriormente',
  },
  '620006': {
    cst: '620',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: true,
    description:
      'Tributação monofásica sobre combustíveis cobrada anteriormente',
  },
  '000001': {
    cst: '000',
    ibsReduction: '0',
    cbsReduction: '0',
    validFrom: '2025-05-05',
    validUntil: null,
    requiresAdditionalGroups: false,
    description: 'Situações tributadas integralmente pelo IBS e CBS.',
  },
};
