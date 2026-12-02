// Owner app Today tab text (waves F1 and F5). Only the Today tab edits this pair.
const ownerToday = {
  owner: {
    today: {
      hero: {
        live: "Sold today until {{time}}",
        waiting: "Sold today",
        updating: "Updating…",
      },
      reserved: {
        text: "Comparison with last week is not available yet.",
      },
      pace: {
        none: "No sales up to this time on either day",
        aria: "Cumulative sales for today and {{ref}}, hour by hour",
        valueText: "Until {{time}}, today {{today}} against {{previous}} {{ref}}",
        error: "Could not load the day curve.",
      },
      curve: {
        today: "Today",
        previousUntil: "{{day}} until {{time}}",
        until: "until {{time}}",
        hour: "{{hour}}:00",
        day: {
          sun: "Last Sunday",
          mon: "Last Monday",
          tue: "Last Tuesday",
          wed: "Last Wednesday",
          thu: "Last Thursday",
          fri: "Last Friday",
          sat: "Last Saturday",
          lastWeek: "Last week",
        },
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
          counter: "Counter and phone",
          dining: "Dining room",
        },
        noSale: "No sales today",
        ordersOne: "{{n}} order",
        ordersMany: "{{n}} orders",
      },
    },
  },
};

export default ownerToday;
