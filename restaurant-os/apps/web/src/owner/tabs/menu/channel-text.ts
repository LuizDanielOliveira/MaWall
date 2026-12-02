/**
 * O TEXTO de uma linha "para onde foi a troca" (`channelNotes`, regra pura em
 * `lib/owner-menu-model.js`). A regra decide a chave e as partes; aqui so as
 * partes viram palavras: o provedor com a preposicao certa ("ao iFood", "a
 * 99Food", "No iFood") e a contagem de lojas (" de 3 lojas").
 *
 *  - `long`: a folha (faixa "Preco salvo" e a chave de venda do produto);
 *  - `short`: a linha da lista e a do sabor, onde cabem ~24 letras por linha.
 */
import type { useTranslation } from "react-i18next";
import type { OwnerChannelNote } from "../../../lib/owner-menu-model";

type Translate = ReturnType<typeof useTranslation>["t"];

export function channelText(t: Translate,note: OwnerChannelNote, form: "long" | "short"): string {
  const name = note.name ?? "";
  const part = (kind: "to" | "where" | "subject" | "app") =>
    t(`owner.menu.channel.${kind}.${note.provider}`, { name });
  return t(form === "long" ? note.key : note.short, {
    to: part("to"),
    where: part("where"),
    subject: part("subject"),
    app: part("app"),
    stores: note.stores ? t(note.stores.key, { n: note.stores.n }) : "",
  });
}
