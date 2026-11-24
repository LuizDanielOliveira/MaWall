/** `t` da casca do app do dono. */
import { defineTexts } from "../i18n";
import pt from "./texts.pt-BR";

export type ShellKey = keyof typeof pt & string;

export const tShell = defineTexts(pt, () => import("./texts.en-US"));
