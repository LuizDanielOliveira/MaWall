import type { HelpProcedure } from "./types.js";
/**
 * Procedimentos por página. A chave é o `pageId`; páginas ausentes daqui
 * simplesmente não têm procedimento escrito ainda, e a tela diz isso em vez de
 * apresentar a referência estrutural como se fosse um passo a passo.
 */
export declare const HELP_PROCEDURES: Readonly<Record<string, readonly HelpProcedure[]>>;
