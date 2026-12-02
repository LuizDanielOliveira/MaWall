/** Textos da casca do app do dono (topo, abas, sino, conta, sem conexao). */
const texts = {
  "app.name": "MaWall Dono",
  "tab.agora": "Agora",
  "tab.cardapio": "Cardápio",
  "tab.numeros": "Números",
  "tabs.label": "Seções do app",

  "bell.label": "Avisos",
  "bell.labelCount.one": "Avisos: 1 aberto",
  "bell.labelCount.many": "Avisos: {n} abertos",
  "bell.title": "Avisos",
  "bell.empty": "Nenhum aviso agora.",
  "bell.more": "Mais {n} na fila. A fila completa chega na próxima etapa.",

  "account.label": "Sua conta",
  "account.title": "Conta",
  "account.store": "Loja",
  "account.signOut": "Sair",
  "account.signingOut": "Saindo",
  "account.signOutNote": "Sair apaga deste celular os números guardados.",

  "offline.at": "Sem conexão: mostrando {time}",
  "offline.plain": "Sem conexão",
};

export default texts;
export type DonoShellTexts = typeof texts;
