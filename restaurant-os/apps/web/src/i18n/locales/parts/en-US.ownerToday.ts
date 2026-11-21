// Owner app Today tab text (wave F1). Only that wave edits this pair.
const ownerToday = {
  owner: {
    today: {
      hero: {
        live: "Sold today until {{time}}",
        waiting: "Sold today",
      },
      reserved: {
        text: "Comparison with last week is coming soon.",
      },
      need: {
        clearTitle: "All good",
        clearBody: "No open alerts right now.",
        only: "It is the only open alert",
        onlyHouse: "Whole house · The only open one",
        moreOne: "And {{count}} more open alert",
        moreMany: "And {{count}} more open alerts",
        moreOneHouse: "Whole house · {{count}} more open",
        moreManyHouse: "Whole house · {{count}} more open",
        caredOnly: "Someone is already on it",
        caredMoreOne: "Someone is already on it · {{count}} more open",
        caredMoreMany: "Someone is already on it · {{count}} more open",
      },
      cells: {
        aria: "Today's numbers",
        orders: "Orders",
        ticket: "Average ticket",
        live: "In progress",
        none: "No orders",
      },
      hot: {
        title: "Most ordered today",
        soldOne: "sold",
        soldMany: "sold",
        noPhoto: "No photo",
        note: "By quantity sold today.",
        noteTables: "Open tables count once the bill is closed.",
        empty: "No orders today yet.",
      },
      where: {
        title: "Where it sold",
        segment: "View sales",
        byChannel: "By channel",
        byBrand: "By brand",
        channel: {
          ifood: "iFood",
          link: "Online store",
          ninetynine: "99Food",
          house: "Counter and dining",
        },
        noSale: "No sales today",
        ordersOne: "{{n}} order",
        ordersMany: "{{n}} orders",
      },
    },
  },
};

export default ownerToday;
