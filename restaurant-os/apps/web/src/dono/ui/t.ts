/** O `t` das pecas (`defineTexts` do i18n do app; chave errada quebra o tipo). */
import { defineTexts } from "../i18n";
import pt from "./texts.pt-BR";

export const t = defineTexts(pt, () => import("./texts.en-US"));
