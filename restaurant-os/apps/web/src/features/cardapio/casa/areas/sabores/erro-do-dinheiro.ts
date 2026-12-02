import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { chaveDoErroDoDinheiro } from "../../casa-dinheiro";

/*
 * O ERRO DO CAMPO DE DINHEIRO em fala de gente (o ramo comum da casa): o
 * codigo da leitura (`parseMoneyTyped`) e o "ZERO" do campo que recusa zero.
 * A tabela e a unica da casa (casa-dinheiro.ts); aqui so o gancho com o `t`.
 * Comentario sem acento (catraca de i18n).
 */

export function useErroDoDinheiro(): (codigo: string) => string {
  const { t } = useTranslation();
  return useCallback((codigo: string) => t(chaveDoErroDoDinheiro(codigo)), [t]);
}
