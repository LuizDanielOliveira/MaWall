import type { HelpProcedure, LocalizedText } from "./types.js";
const text = (pt: string, en: string): LocalizedText => ({
  "pt-BR": pt,
  "en-US": en,
});
const step = (
  pt: string,
  en: string,
  expectedPt: string,
  expectedEn: string,
) => ({ action: text(pt, en), expect: text(expectedPt, expectedEn) });

export const MARKETING_HELP_PROCEDURES: readonly HelpProcedure[] = [
  {
    procedureId: "marketing.prepare-and-download",
    title: text(
      "Criar, conferir e baixar uma divulgação",
      "Create, review and download a campaign",
    ),
    whenToUse: text(
      "Para preparar um kit com produto, preço e condições do catálogo real, sem depender de créditos de IA.",
      "To prepare a kit using a real catalog product, price and conditions without depending on AI credits.",
    ),
    preconditions: [
      text(
        "Acesse a filial correta com branch.manage e product.view. Cadastre o produto no Cardápio antes de começar.",
        "Select the correct branch with branch.manage and product.view. Create the product in the Menu first.",
      ),
      text(
        "Para liberar um kit, o produto precisa estar disponível e a loja pública precisa ter um link configurado. Promoções usam cupons existentes elegíveis.",
        "To release a kit, the product must be available and the public store must have a configured link. Promotions use existing eligible coupons.",
      ),
    ],
    steps: [
      step(
        "Abra Divulgação e escolha o objetivo, produto e canal.",
        "Open Marketing and choose the objective, product and channel.",
        "O preço vem do catálogo. A tela informa quando há escolhas obrigatórias e preço inicial.",
        "The price comes from the catalog. Required choices and starting prices are identified.",
      ),
      step(
        "Se houver cupom, confira validade, pedido mínimo e limites de uso. Salve o rascunho.",
        "If there is a coupon, check its validity, minimum order and redemption limits. Save the draft.",
        "O kit reúne as condições sem inventar desconto, estoque ou margem. O limite planejado da campanha não reserva estoque.",
        "The kit includes the conditions without inventing discounts, stock or margins. A planned campaign limit does not reserve inventory.",
      ),
      step(
        "Revise o texto e a imagem reais. O refinamento com Sinapse é opcional; revise qualquer sugestão de IA antes de aprovar.",
        "Review the real text and image. Sinapse refinement is optional; review any AI suggestion before approving it.",
        "Sem créditos ou com falha de IA, o kit básico continua disponível. Refinar ou editar exige nova aprovação.",
        "Without credits or if AI fails, the base kit remains available. Refining or editing requires approval again.",
      ),
      step(
        "Marque a conferência e clique em Preparar kit para usar. Use Baixar PNG ou copie o texto e o link. Confira o arquivo antes de publicar no canal escolhido.",
        "Confirm your review and choose Prepare kit for use. Use Download PNG or copy the text and link. Check the file before publishing to your chosen channel.",
        "O MaWall prepara o material; não publica nem envia mensagens automaticamente. Mudanças no catálogo ou cupom pedem nova revisão.",
        "MaWall prepares the material; it does not publish or send messages automatically. Catalog or coupon changes require another review.",
      ),
    ],
    outcome: text(
      "Você tem um kit revisado para publicação manual. Resultados, quando autorizados por report.view, mostram pedidos associados ao link; não comprovam pagamento, margem ou venda incremental.",
      "You have a reviewed kit for manual publication. Results, when authorized by report.view, show orders associated with the link; they do not prove payment, margin or incremental sales.",
    ),
    troubleshooting: [
      {
        symptom: text(
          "O kit não fica pronto ou não libera o download.",
          "The kit cannot be marked ready or downloaded.",
        ),
        resolution: text(
          "Leia os bloqueios: confira disponibilidade, loja pública, validade do cupom e mudanças de preço. Revise, salve e aprove novamente.",
          "Read the blockers: check availability, the public store, coupon validity and price changes. Review, save and approve again.",
        ),
      },
      {
        symptom: text(
          "As condições não cabem na arte.",
          "The conditions do not fit in the artwork.",
        ),
        resolution: text(
          "Escolha outro formato ou reduza o texto opcional. Não apague condições do cupom para fazê-las caber.",
          "Choose another format or shorten optional wording. Do not remove coupon conditions to make them fit.",
        ),
      },
    ],
    requiredPermissions: ["branch.manage", "product.view"],
    permissionMode: "all",
    surfaceIds: ["dashboard.marketing.main"],
    contentStatus: "STRUCTURAL_ONLY",
  },
  {
    procedureId: "marketing.import-review-activate",
    title: text(
      "Importar, revisar e ativar itens do cardápio",
      "Import, review and activate menu items",
    ),
    whenToUse: text(
      "Para trazer um cardápio em imagem, CSV ou texto e evitar redigitar cada item.",
      "To bring a menu image, CSV or text without retyping every item.",
    ),
    preconditions: [
      text(
        "Use a filial correta, com moeda BRL e permissões branch.manage, product.view e product.manage.",
        "Use the correct branch, BRL currency and branch.manage, product.view and product.manage permissions.",
      ),
      text(
        "Imagem PNG, JPG ou WebP: até 8 MB e 12 megapixels. CSV ou TXT: até 128 KB. PDF deve ser exportado como imagem ou copiado como texto.",
        "PNG, JPG or WebP: up to 8 MB and 12 megapixels. CSV or TXT: up to 128 KB. Export PDF pages as images or copy their text.",
      ),
    ],
    steps: [
      step(
        "Em Divulgação, abra Importar cardápio e escolha a imagem, arquivo ou texto.",
        "In Marketing, open Import menu and choose an image, file or text.",
        "O OCR roda no dispositivo, sem créditos de IA; no primeiro uso baixa cerca de 4,5 MB. Você pode cancelar a leitura.",
        "OCR runs on your device without AI credits; first use downloads about 4.5 MB. You can cancel recognition.",
      ),
      step(
        "Clique em Revisar itens e compare cada nome, preço, categoria e descrição com o original.",
        "Choose Review items and compare each name, price, category and description with the original.",
        "Até 100 itens são lidos; preços ausentes ou ambíguos não viram zero. Categorias devem existir e nomes duplicados, inclusive desativados, ficam bloqueados.",
        "Up to 100 items are read; missing or ambiguous prices never become zero. Categories must exist and duplicate names, including inactive products, are blocked.",
      ),
      step(
        "Selecione até 30 itens, marque a conferência individual e confirme Cadastrar itens desativados.",
        "Select up to 30 items, confirm the individual review and choose Create inactive items.",
        "Nenhum produto existente é sobrescrito. Os novos produtos ainda não aparecem no cardápio público.",
        "No existing products are overwritten. New products do not appear on the public menu yet.",
      ),
      step(
        "Abra Conferir e ativar no Cardápio. Confira fotos, custos, variações e disponibilidade antes de ativar.",
        "Open Review and activate in the Menu. Check photos, costs, variations and availability before activating products.",
        "A ativação é uma etapa explícita no Cardápio. O importador não inventa ingredientes, alergênicos ou variações de pizza.",
        "Activation is an explicit Menu step. The importer does not invent ingredients, allergens or pizza variations.",
      ),
    ],
    outcome: text(
      "Os itens escolhidos ficam cadastrados para revisão no Cardápio; só são publicados após ativação explícita.",
      "Selected items are created for review in the Menu; they are published only after explicit activation.",
    ),
    troubleshooting: [
      {
        symptom: text(
          "Um envio ficou sem confirmação.",
          "A submission was not confirmed.",
        ),
        resolution: text(
          "Use Tentar confirmar novamente no recibo. O mesmo conteúdo e identificador são reutilizados; não edite nem recrie o item incerto. Se o prazo terminou, confira o Catálogo antes de outro cadastro.",
          "Use Try confirming again on the receipt. It reuses the same content and identifier; do not edit or recreate an uncertain item. If the safe period ended, check the Catalog before creating it again.",
        ),
      },
      {
        symptom: text(
          "A imagem ficou ilegível ou a moeda da filial é diferente.",
          "The image is unreadable or the branch uses another currency.",
        ),
        resolution: text(
          "Recorte uma foto mais nítida ou cole o texto. Para moeda diferente de BRL, cadastre os preços diretamente no Cardápio.",
          "Crop a clearer photo or paste the text. For currencies other than BRL, enter prices directly in the Menu.",
        ),
      },
    ],
    requiredPermissions: ["branch.manage", "product.view", "product.manage"],
    permissionMode: "all",
    surfaceIds: ["dashboard.marketing.main"],
    contentStatus: "STRUCTURAL_ONLY",
  },
];
