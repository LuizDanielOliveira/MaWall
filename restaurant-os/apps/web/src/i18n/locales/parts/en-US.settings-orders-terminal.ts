export default {
  smart: "Point Smart",
  pro: "Point Pro",
  activate: "Use this device",
  noneActive: "none",
  activateWarning:
    "The active device will change from {{current}} to {{next}}. Verify its mode before taking payments.",
  title: "Point Smart and Pro",
  intro:
    "Configure each device, verify integrated mode and choose where it will be used.",
  noAccount:
    "Link this branch's receiving account before searching for devices.",
  notReleased:
    "Integrated card payments are not yet enabled for this branch. Paired devices remain visible and can be taken out of service.",
  providerSetup:
    "In production, assign the device to a store and a register in Mercado Pago. Then verify its configuration here.",
  empty: "No Smart or Pro device paired.",
  familyMissing: "Model not specified",
  checkedAt: "Mode verified on {{date}}",
  restart:
    "Restart the terminal after changing its mode. Then select Verify device.",
  setup: "Configure integrated mode",
  verify: "Verify device",
  edit: "Edit device",
  stop: "Take out of service",
  removeWarning:
    "Unpairing {{label}} requests standalone mode. If the provider does not confirm, the device remains registered and out of service.",
  paired:
    "Device paired and out of service. Configure integrated mode, restart and verify before taking payments.",
  pairTitle: "Pair device",
  device: "Serial number",
  family: "Model",
  chooseFamily: "Select the physical model",
  miniHint:
    "Point Mini uses manual payment verification. Do not select Smart or Pro for a Mini.",
  home: "Preferred location",
  homeOptions: {
    NONE: "No preference",
    FLOOR: "Dining room",
    COUNTER: "Counter",
    CASH: "Cash desk",
  },
  print: "Print the merchant copy on the terminal",
  active: "Allow this device to be used",
  legacy: "Devices using the previous integration",
  legacyHint:
    "Use this section only for devices already configured with the previous integration.",
  state: {
    SETTING_UP: "Configuration in progress",
    BUSY: "Payment in progress",
    INACTIVE: "Out of service",
    NEEDS_RESTART: "Restart and verify the device",
    NOT_PDV: "Integrated mode not confirmed",
    READY: "Ready to receive payments",
  },
  errors: {
    generic:
      "Could not complete the action. Check the connection and try again.",
    TERMINAL_POS_REQUIRED:
      "Assign the terminal to a store and register in Mercado Pago. Then select Verify device.",
    TERMINAL_SETUP_BUSY: "Configuration is in progress. Wait for it to finish.",
    TERMINAL_SETUP_STALE:
      "The configuration changed during verification. Verify the device again.",
    TERMINAL_BUSY:
      "Complete or cancel the current payment before changing the device.",
    TERMINAL_CLAIMED_ELSEWHERE:
      "Unpair this device from its previous branch first.",
    TERMINAL_ORDERS_SOFTWARE_NOT_READY:
      "The integration is still being validated. New payments remain unavailable.",
    TERMINAL_ORDERS_CERTIFICATION_REQUIRED:
      "Provider and physical device validation has not been completed.",
    TERMINAL_ORDERS_GRANT_REQUIRED:
      "This branch still needs authorization to use the integration.",
  },
};
