import { defineTexts } from "../i18n";
import pt from "./texts.pt-BR";

/** `t` da partida: pt-BR no pacote de entrada, en-US sob demanda. */
export const tBoot = defineTexts(pt, () => import("./texts.en-US"));
