-- Additive and nullable: existing accountant codes stay intact; no rates are inferred.
ALTER TABLE "CategoryFiscalCode"
  ADD COLUMN "icmsRate" VARCHAR(8),
  ADD COLUMN "icmsBaseReduction" VARCHAR(8),
  ADD COLUMN "fcpRate" VARCHAR(8),
  ADD COLUMN "fcpBaseReduction" VARCHAR(8),
  ADD COLUMN "pisRate" VARCHAR(8),
  ADD COLUMN "cofinsRate" VARCHAR(8),
  ADD COLUMN "ibsUfRate" VARCHAR(8),
  ADD COLUMN "ibsMunRate" VARCHAR(8),
  ADD COLUMN "cbsRate" VARCHAR(8),
  ADD COLUMN "ibsReduction" VARCHAR(8),
  ADD COLUMN "cbsReduction" VARCHAR(8),
  ADD COLUMN "icmsBenefitCode" VARCHAR(10),
  ADD COLUMN "pisCst" VARCHAR(2),
  ADD COLUMN "cofinsCst" VARCHAR(2),
  ADD COLUMN "pisCofinsBaseMode" VARCHAR(15);
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_icmsRate_check" CHECK ("icmsRate" IS NULL OR "icmsRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_icmsBaseReduction_check" CHECK ("icmsBaseReduction" IS NULL OR "icmsBaseReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_fcpRate_check" CHECK ("fcpRate" IS NULL OR "fcpRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_pisRate_check" CHECK ("pisRate" IS NULL OR "pisRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_cofinsRate_check" CHECK ("cofinsRate" IS NULL OR "cofinsRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_ibsUfRate_check" CHECK ("ibsUfRate" IS NULL OR "ibsUfRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_ibsMunRate_check" CHECK ("ibsMunRate" IS NULL OR "ibsMunRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_cbsRate_check" CHECK ("cbsRate" IS NULL OR "cbsRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_ibsReduction_check" CHECK ("ibsReduction" IS NULL OR "ibsReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_cbsReduction_check" CHECK ("cbsReduction" IS NULL OR "cbsReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_tax_codes_check" CHECK (
  ("icmsBenefitCode" IS NULL OR "icmsBenefitCode" ~ '^[A-Z0-9]{8,10}$')
  AND ("pisCst" IS NULL OR "pisCst" IN ('01','02','03','04','05','06','07','08','09','49','99'))
  AND ("cofinsCst" IS NULL OR "cofinsCst" IN ('01','02','03','04','05','06','07','08','09','49','99'))
  AND ("pisCofinsBaseMode" IS NULL OR "pisCofinsBaseMode" IN ('NET_OF_ICMS','NET_OF_ICMS_FCP','GROSS'))
);

ALTER TABLE "ProductFiscalCode"
  ADD COLUMN "icmsRate" VARCHAR(8),
  ADD COLUMN "icmsBaseReduction" VARCHAR(8),
  ADD COLUMN "fcpRate" VARCHAR(8),
  ADD COLUMN "fcpBaseReduction" VARCHAR(8),
  ADD COLUMN "pisRate" VARCHAR(8),
  ADD COLUMN "cofinsRate" VARCHAR(8),
  ADD COLUMN "ibsUfRate" VARCHAR(8),
  ADD COLUMN "ibsMunRate" VARCHAR(8),
  ADD COLUMN "cbsRate" VARCHAR(8),
  ADD COLUMN "ibsReduction" VARCHAR(8),
  ADD COLUMN "cbsReduction" VARCHAR(8),
  ADD COLUMN "icmsBenefitCode" VARCHAR(10),
  ADD COLUMN "pisCst" VARCHAR(2),
  ADD COLUMN "cofinsCst" VARCHAR(2),
  ADD COLUMN "pisCofinsBaseMode" VARCHAR(15);
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_icmsRate_check" CHECK ("icmsRate" IS NULL OR "icmsRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_icmsBaseReduction_check" CHECK ("icmsBaseReduction" IS NULL OR "icmsBaseReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_fcpRate_check" CHECK ("fcpRate" IS NULL OR "fcpRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_pisRate_check" CHECK ("pisRate" IS NULL OR "pisRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_cofinsRate_check" CHECK ("cofinsRate" IS NULL OR "cofinsRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_ibsUfRate_check" CHECK ("ibsUfRate" IS NULL OR "ibsUfRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_ibsMunRate_check" CHECK ("ibsMunRate" IS NULL OR "ibsMunRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_cbsRate_check" CHECK ("cbsRate" IS NULL OR "cbsRate" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_ibsReduction_check" CHECK ("ibsReduction" IS NULL OR "ibsReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_cbsReduction_check" CHECK ("cbsReduction" IS NULL OR "cbsReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_tax_codes_check" CHECK (
  ("icmsBenefitCode" IS NULL OR "icmsBenefitCode" ~ '^[A-Z0-9]{8,10}$')
  AND ("pisCst" IS NULL OR "pisCst" IN ('01','02','03','04','05','06','07','08','09','49','99'))
  AND ("cofinsCst" IS NULL OR "cofinsCst" IN ('01','02','03','04','05','06','07','08','09','49','99'))
  AND ("pisCofinsBaseMode" IS NULL OR "pisCofinsBaseMode" IN ('NET_OF_ICMS','NET_OF_ICMS_FCP','GROSS'))
);

ALTER TABLE "CategoryFiscalCode" ADD CONSTRAINT "CategoryFiscalCode_fcpBaseReduction_check" CHECK ("fcpBaseReduction" IS NULL OR "fcpBaseReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
ALTER TABLE "ProductFiscalCode" ADD CONSTRAINT "ProductFiscalCode_fcpBaseReduction_check" CHECK ("fcpBaseReduction" IS NULL OR "fcpBaseReduction" ~ '^(100\.0000|([0-9]|[1-9][0-9])\.[0-9]{4})$');
