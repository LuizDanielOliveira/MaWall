/*
 * Part "settingsReady" of the en-US catalog: Settings > Production > Order
 * ready (2026-11-15). Outside the core, outside `LOCALE_PARTS` and outside the
 * `en-US.settings` chunk: the Settings route sits a few bytes below its
 * ceiling. It arrives through a STATIC import inside the lazy chunk of
 * `components/settings/branch-tabs/BranchReadyExtras.tsx`, which registers it
 * before the first render (never a raw key). Same keys as pt-BR.
 */
const enUSSettingsReady = {
  settingsReady: {
    parts: {
      label: "Parts of Order ready",
      who: "Choice",
      time: "Time",
      more: "Counter and alert",
      scene: "Effect",
    },
    // The key is the `readyAuthority` value.
    cards: {
      KITCHEN_SCREEN:
        "The kitchen taps Ready when the dish leaves. The Everything screen shows the time and calls you if the deadline passes.",
      TIME_CONFIRM:
        "At the prep time, the order rises in Preparing and says 'should be ready'. You confirm with one tap.",
      today: "Default: today's behavior",
    },
    early:
      "Ready early? You can mark it in the kitchen or inside the order, in both modes.",
    // `*Same`: the store accepts min = max (1/1, 240/240): "1 min", never
    // "1 to 1 min". `note`: `count` is the minimum.
    time: {
      title: "Prep time",
      fact: "Store prep time: {{min}} to {{max}} min",
      factSame: "Store prep time: {{min}} min",
      change: "Change in Public store",
      kitchen: "The kitchen counts",
      customer: "The delivery customer sees",
      range: "{{min}} to {{max}} min",
      rangeSame: "{{min}} min",
      note_one:
        "Asks for confirmation at {{count}} min. The store deadline is {{max}}.",
      note_other:
        "Asks for confirmation at {{count}}. The store deadline is {{max}}.",
      noteSame_one:
        "Asks for confirmation at {{count}} min, which is already the store deadline.",
      noteSame_other:
        "Asks for confirmation at {{count}}, which is already the store deadline.",
      delivery:
        "On delivery the customer sees {{from}} to {{to}} min: the store adds {{extra}} min of road. The kitchen does not add it.",
      deliverySame:
        "On delivery the customer sees {{from}} min: the store adds {{extra}} min of road. The kitchen does not add it.",
      missing:
        "The store prep time has not arrived yet. Check it in Public store.",
    },
    counter: {
      always:
        "Delivery and takeaway always count (panel, online store, iFood and 99Food).",
      table: "Tables don't count: the waiter and the kitchen handle them.",
      bar: "Bar drinks are ready at the product's own time.",
    },
    who: "Whoever can mark ready in the kitchen confirms (by default: Owner, Manager and Kitchen).",
    scene: {
      ruler: "Timeline of the example order",
      entered: "Arrived",
      due: "Should be ready",
      deadline: "Store deadline",
      moments: "Example moment",
      at: "At {{time}}",
      play: "Play the scene",
      pause: "Pause the scene",
      order: "Example order",
      kind: "Takeaway",
      fire: "ready in {{minutes}} min",
      sealDue: "should be ready",
      sealLate: "past the deadline",
      confirm: "Confirm ready",
      kitchenPending: "The kitchen hasn't marked it yet",
      before: "Before {{min}} min: 'ready in N min' and the blue timeline.",
      dueKitchen:
        "At {{min}} min: only the 'should be ready' seal. It doesn't rise or get a button: the kitchen handles it.",
      dueTime: "At {{min}} min: it rises in Preparing with 'Confirm ready'.",
      lateKitchen:
        "At the deadline: it rises with 'The kitchen hasn't marked it yet' and a soft Confirm.",
      lateTime:
        "At the deadline: light amber background and Confirm stays. It never becomes ready by itself.",
      // The key is the `readyOverdueAlert` value.
      alert: {
        AT_DEADLINE:
          "The Operations center alerts the manager at the deadline.",
        AFTER_5:
          "The Operations center alerts the manager 5 min after the deadline.",
        AFTER_10:
          "The Operations center alerts the manager 10 min after the deadline.",
        OFF: "The Operations center doesn't alert. The order keeps asking for ready.",
      },
      alertsOff:
        "Branch alerts are off in Security & alerts: the Operations center doesn't alert.",
    },
  },
};

export default enUSSettingsReady;
