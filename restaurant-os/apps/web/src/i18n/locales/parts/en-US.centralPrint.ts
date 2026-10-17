export default {
  centralPrint: {
    title: "Print station",
    updateRequired: "Update the MaWall app on this computer to enable automatic printing with a protected destination. In this version, use the print preview in Orders.",
    history: "Submitted to the queue in the last 24 hours",
    historyEmpty: "No recent queue submissions.",
    submittedState: "Submitted to queue; paper not confirmed",
    active: "Receiving orders from every device",
    paused: "Automatic printing paused",
    hint: "Keep MaWall open on this computer. Each ticket goes to its printer, even when you change screens. Queue acceptance does not confirm paper output.",
    failure:
      "Could not update the queue. Orders remain pending; we will try again.",
    missingRoute:
      "Some tickets are waiting for a configured, installed printer. Check destinations in Devices.",
    devices: "Devices",
    pause: "Pause on this computer",
    resume: "Enable on this computer",
    review: "Review pending prints ({{count}})",
    empty: "No prints awaiting review.",
    submitted: "{{count}} tickets submitted to the queue in this session",
    ticket: "Ticket {{id}}",
    kitchen: "Kitchen",
    bar: "Bar",
    cashier: "Register",
    reserved: "Submission without acknowledgement",
    uncertain: "Uncertain outcome",
    failed: "Not submitted",
    pendingHint:
      "Check the paper and printer queue before deciding. A missing response does not mean no paper was printed. If the local submission is uncertain, also review its attempt in Devices before reprinting.",
    confirmPaper: "I checked: paper was printed",
    reprint: "Request a reprint",
    reason: "Reason for reprint",
    reasonPlaceholder: "E.g. paper ran out; queue checked",
    duplicateRisk:
      "I checked the printer and queue. I understand that reprinting may produce a duplicate copy.",
    sendAgain: "Reprint on this printer",
    cancel: "Cancel",
    actionFailed:
      "Could not complete the action. Check the printout and try again; submissions without acknowledgement are not repeated automatically.",
    busy: "Wait for the current submission before reviewing this item.",
  },
};
