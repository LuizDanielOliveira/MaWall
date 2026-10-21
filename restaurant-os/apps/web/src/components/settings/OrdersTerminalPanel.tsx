import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { usePermissions } from "../../auth/permissions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { newIdempotencyKey } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import {
  operatorErrorMessage,
  serverErrorCode,
} from "../../lib/operator-error";
import {
  terminalOrdersApi,
  type OrdersDevice,
  type OrdersPairInput,
  type OrdersTerminal,
  type OrdersTerminalsPanel,
} from "../../lib/terminal-orders-api";
import { formatDateTime } from "../../ui/formatters";
import "./point-terminal-panel.css";

const ERROR_KEYS = new Set([
  "TERMINAL_POS_REQUIRED",
  "TERMINAL_SETUP_BUSY",
  "TERMINAL_SETUP_STALE",
  "TERMINAL_BUSY",
  "TERMINAL_CLAIMED_ELSEWHERE",
  "TERMINAL_ORDERS_SOFTWARE_NOT_READY",
  "TERMINAL_ORDERS_CERTIFICATION_REQUIRED",
  "TERMINAL_ORDERS_GRANT_REQUIRED",
]);
type Props = { token: string | null; canManage: boolean };

export function OrdersTerminalPanel(props: Props) {
  const { user } = usePermissions();
  const scopeKey = `${user?.id}:${user?.tenantId}:${user?.branchId}:${user?.supportSession?.id ?? "direct"}`;
  return (
    <ScopedOrdersTerminalPanel
      key={`${scopeKey}:${props.token}`}
      {...props}
      scopeKey={scopeKey}
    />
  );
}

function ScopedOrdersTerminalPanel({
  token,
  canManage,
  scopeKey,
}: Props & { scopeKey: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [devices, setDevices] = useState<OrdersDevice[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activateId, setActivateId] = useState<string | null>(null);
  const inFlight = useRef(false);
  const gestures = useRef(new Map<string, string>());
  const mounted = useRef(true);
  const queryKey = ["payment-terminals-orders", scopeKey];
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => terminalOrdersApi.list(token as string, signal),
    enabled: Boolean(token),
    // Setup remains visible even when new payments are disabled. Refetching
    // only reads our server; it never configures the remote device implicitly.
    refetchInterval: (state) =>
      state.state.data?.terminals.some((row) => row.setupInProgress)
        ? 5000
        : false,
  });

  function adopt(panel: OrdersTerminalsPanel) {
    if (mounted.current) queryClient.setQueryData(queryKey, panel);
  }

  async function run(
    signature: string,
    action: (key: string) => Promise<void>,
  ) {
    if (!token || !canManage || inFlight.current) return;
    inFlight.current = true;
    setPending(signature);
    setError(null);
    setNotice(null);
    const key = gestures.current.get(signature) ?? newIdempotencyKey();
    gestures.current.set(signature, key);
    try {
      await action(key);
      gestures.current.delete(signature);
    } catch (failure) {
      const code = serverErrorCode(failure);
      setError(
        code && ERROR_KEYS.has(code)
          ? t(`settings.ordersTerminal.errors.${code}`)
          : operatorErrorMessage(
              failure,
              t,
              t("settings.ordersTerminal.errors.generic"),
            ),
      );
      // A rejected command can be tried again after fixing its prerequisite.
      // An unknown transport outcome must retain its original receipt key.
      if (
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500 &&
        failure.status !== 408
      ) {
        gestures.current.delete(signature);
      }
      if (mounted.current) void queryClient.invalidateQueries({ queryKey });
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  if (!token) return null;
  const panel = query.data;
  const busy = pending !== null;
  const canConfigure =
    canManage && panel?.accountLinked === true && panel.branchReleased;
  const selected = panel?.terminals.find((row) => row.publicId === editingId);
  const activeLabel =
    panel?.terminals.find((row) => row.active)?.label ??
    t("settings.ordersTerminal.noneActive");

  return (
    <section className="ptp" aria-label={t("settings.ordersTerminal.title")}>
      <header className="ptp__head">
        <h3>{t("settings.ordersTerminal.title")}</h3>
        <p>{t("settings.ordersTerminal.intro")}</p>
      </header>
      {query.isPending && (
        <p role="status">{t("settings.pointTerminal.loading")}</p>
      )}
      {query.isError && (
        <div role="alert" className="ptp__failure">
          <p>{t("settings.pointTerminal.loadFailed")}</p>
          <button
            type="button"
            className="ptp__btn"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("common.retry")}
          </button>
        </div>
      )}
      {panel && (
        <>
          {!panel.accountLinked ? (
            <p className="ptp__notice">
              {t("settings.ordersTerminal.noAccount")}
            </p>
          ) : (
            !panel.branchReleased && (
              <p className="ptp__notice" role="status">
                {t("settings.ordersTerminal.notReleased")}
              </p>
            )
          )}
          <p className="ptp__hint">
            {t("settings.ordersTerminal.providerSetup")}
          </p>
          {error && (
            <p role="alert" className="ptp__failure">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="ptp__hint">
              {notice}
            </p>
          )}
          {panel.terminals.length === 0 && (
            <p>{t("settings.ordersTerminal.empty")}</p>
          )}
          <ul className="ptp__devices">
            {panel.terminals.map((terminal) => {
              const occupied =
                terminal.setupInProgress || Boolean(terminal.busy);
              const disabled = busy || occupied;
              const ready =
                terminal.active &&
                terminal.inService &&
                terminal.readiness === "READY";
              return (
                <li className="ptp__device" key={terminal.publicId}>
                  <strong>{terminal.label}</strong>
                  <code>{terminal.deviceId}</code>
                  <span>
                    {terminal.family ??
                      t("settings.ordersTerminal.familyMissing")}
                  </span>
                  <p role="status">
                    {t(
                      `settings.ordersTerminal.state.${terminal.setupInProgress ? "SETTING_UP" : terminal.busy ? "BUSY" : terminal.readiness === "NEEDS_RESTART" || terminal.readiness === "NOT_PDV" ? terminal.readiness : !terminal.active || !terminal.inService ? "INACTIVE" : terminal.readiness}`,
                    )}
                  </p>
                  {terminal.modeCheckedAt && (
                    <p className="ptp__hint">
                      {t("settings.ordersTerminal.checkedAt", {
                        date: formatDateTime(terminal.modeCheckedAt),
                      })}
                    </p>
                  )}
                  {!ready &&
                    terminal.modeRequestedAt &&
                    terminal.readiness === "NEEDS_RESTART" && (
                      <p className="ptp__hint">
                        {t("settings.ordersTerminal.restart")}
                      </p>
                    )}
                  {canManage && (
                    <div className="ptp__actions">
                      {canConfigure && (
                        <>
                          {!terminal.active && (
                            <button
                              type="button"
                              className="ptp__btn"
                              disabled={disabled}
                              aria-expanded={activateId === terminal.publicId}
                              onClick={() => setActivateId(terminal.publicId)}
                            >
                              {t("settings.ordersTerminal.activate")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="ptp__btn"
                            disabled={disabled}
                            onClick={() =>
                              void run(
                                `setup:${terminal.publicId}`,
                                async (key) => {
                                  adopt(
                                    await terminalOrdersApi.setup(
                                      token,
                                      terminal.publicId,
                                      key,
                                    ),
                                  );
                                  setNotice(
                                    t("settings.ordersTerminal.restart"),
                                  );
                                },
                              )
                            }
                          >
                            {t("settings.ordersTerminal.setup")}
                          </button>
                          <button
                            type="button"
                            className="ptp__btn ptp__btn--primary"
                            disabled={disabled || !terminal.active}
                            onClick={() =>
                              void run(
                                `verify:${terminal.publicId}`,
                                async () => {
                                  adopt(
                                    await terminalOrdersApi.verify(
                                      token,
                                      terminal.publicId,
                                    ),
                                  );
                                },
                              )
                            }
                          >
                            {t("settings.ordersTerminal.verify")}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="ptp__btn"
                        disabled={disabled}
                        onClick={() => setEditingId(terminal.publicId)}
                      >
                        {t("settings.ordersTerminal.edit")}
                      </button>
                      {terminal.inService && (
                        <button
                          type="button"
                          className="ptp__btn"
                          disabled={disabled}
                          onClick={() =>
                            void run(
                              `stop:${terminal.publicId}`,
                              async (key) => {
                                adopt(
                                  await terminalOrdersApi.update(
                                    token,
                                    terminal.publicId,
                                    { inService: false },
                                    key,
                                  ),
                                );
                              },
                            )
                          }
                        >
                          {t("settings.ordersTerminal.stop")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="ptp__btn"
                        disabled={disabled}
                        aria-expanded={removeId === terminal.publicId}
                        onClick={() => setRemoveId(terminal.publicId)}
                      >
                        {t("settings.pointTerminal.actions.unpair")}
                      </button>
                    </div>
                  )}
                  {activateId === terminal.publicId && canConfigure && (
                    <div className="ptp__confirm">
                      <p>
                        {t("settings.ordersTerminal.activateWarning", {
                          current: activeLabel,
                          next: terminal.label,
                        })}
                      </p>
                      <div className="ptp__actions">
                        <button
                          type="button"
                          className="ptp__btn ptp__btn--primary"
                          disabled={disabled}
                          onClick={() =>
                            void run(
                              `activate:${terminal.publicId}`,
                              async (key) => {
                                adopt(
                                  await terminalOrdersApi.update(
                                    token,
                                    terminal.publicId,
                                    { active: true, inService: false },
                                    key,
                                  ),
                                );
                                setActivateId(null);
                                setNotice(t("settings.ordersTerminal.paired"));
                              },
                            )
                          }
                        >
                          {t("settings.ordersTerminal.activate")}
                        </button>
                        <button
                          type="button"
                          className="ptp__btn"
                          disabled={busy}
                          onClick={() => setActivateId(null)}
                        >
                          {t("common.cancel")}
                        </button>
                      </div>
                    </div>
                  )}
                  {removeId === terminal.publicId && canManage && (
                    <div className="ptp__confirm">
                      <p>
                        {t("settings.ordersTerminal.removeWarning", {
                          label: terminal.label,
                        })}
                      </p>
                      <div className="ptp__actions">
                        <button
                          type="button"
                          className="ptp__btn ptp__btn--danger"
                          disabled={disabled}
                          onClick={() =>
                            void run(
                              `unpair:${terminal.publicId}`,
                              async (key) => {
                                adopt(
                                  await terminalOrdersApi.unpair(
                                    token,
                                    terminal.publicId,
                                    key,
                                  ),
                                );
                                setRemoveId(null);
                              },
                            )
                          }
                        >
                          {t("settings.pointTerminal.unpair.confirm")}
                        </button>
                        <button
                          type="button"
                          className="ptp__btn"
                          disabled={busy}
                          onClick={() => setRemoveId(null)}
                        >
                          {t("common.cancel")}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {selected && canManage && (
            <TerminalForm
              key={selected.publicId}
              terminal={selected}
              disabled={busy}
              onCancel={() => setEditingId(null)}
              onSave={(body) =>
                void run(
                  `update:${selected.publicId}:${JSON.stringify(body)}`,
                  async (key) => {
                    const { deviceId: _deviceId, ...patch } = body;
                    adopt(
                      await terminalOrdersApi.update(
                        token,
                        selected.publicId,
                        patch,
                        key,
                      ),
                    );
                    setEditingId(null);
                  },
                )
              }
            />
          )}
          {canConfigure && (
            <button
              type="button"
              className="ptp__btn"
              disabled={busy}
              onClick={() =>
                void run("discover", async () => {
                  const result = await terminalOrdersApi.discover(token);
                  adopt(result.panel);
                  setDevices(result.devices);
                })
              }
            >
              {t("settings.pointTerminal.actions.discover")}
            </button>
          )}
          {devices !== null && canConfigure && (
            <section className="ptp__card">
              {devices.length === 0 ? (
                <p>{t("settings.pointTerminal.discover.empty")}</p>
              ) : (
                <TerminalForm
                  devices={devices}
                  disabled={busy}
                  onCancel={() => setDevices(null)}
                  onSave={(body) =>
                    void run(`pair:${JSON.stringify(body)}`, async (key) => {
                      adopt(await terminalOrdersApi.pair(token, body, key));
                      setDevices(null);
                      setNotice(t("settings.ordersTerminal.paired"));
                    })
                  }
                />
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}

function TerminalForm({
  terminal,
  devices = [],
  disabled,
  onSave,
  onCancel,
}: {
  terminal?: OrdersTerminal;
  devices?: OrdersDevice[];
  disabled: boolean;
  onSave: (body: OrdersPairInput) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [deviceId, setDeviceId] = useState(
    terminal?.deviceId ?? devices[0]?.id ?? "",
  );
  const [label, setLabel] = useState(terminal?.label ?? "");
  const [family, setFamily] = useState(terminal?.family ?? "");
  const [home, setHome] = useState(terminal?.homeSurface ?? "");
  const [print, setPrint] = useState(terminal?.printOnTerminal ?? false);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (
      disabled ||
      !deviceId ||
      !label.trim() ||
      (family !== "SMART" && family !== "PRO")
    )
      return;
    onSave({
      deviceId,
      label: label.trim(),
      family,
      homeSurface:
        home === "FLOOR" || home === "COUNTER" || home === "CASH" ? home : null,
      printOnTerminal: print,
    });
  }
  return (
    <form className="ptp__card" onSubmit={submit}>
      <fieldset disabled={disabled} className="ptp__orders-fields">
        <legend>
          {t(
            terminal
              ? "settings.ordersTerminal.edit"
              : "settings.ordersTerminal.pairTitle",
          )}
        </legend>
        {!terminal && (
          <label className="ptp__field" htmlFor={`${id}-device`}>
            <span>{t("settings.ordersTerminal.device")}</span>
            <select
              id={`${id}-device`}
              value={deviceId}
              onChange={(event) => setDeviceId(event.target.value)}
            >
              {devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.id}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="ptp__field" htmlFor={`${id}-label`}>
          <span>{t("settings.pointTerminal.discover.labelLabel")}</span>
          <input
            id={`${id}-label`}
            value={label}
            maxLength={40}
            required
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
        <label className="ptp__field" htmlFor={`${id}-family`}>
          <span>{t("settings.ordersTerminal.family")}</span>
          <select
            id={`${id}-family`}
            value={family}
            required
            onChange={(event) => setFamily(event.target.value)}
          >
            <option value="">
              {t("settings.ordersTerminal.chooseFamily")}
            </option>
            <option value="SMART">{t("settings.ordersTerminal.smart")}</option>
            <option value="PRO">{t("settings.ordersTerminal.pro")}</option>
          </select>
        </label>
        <p className="ptp__hint">{t("settings.ordersTerminal.miniHint")}</p>
        <label className="ptp__field" htmlFor={`${id}-home`}>
          <span>{t("settings.ordersTerminal.home")}</span>
          <select
            id={`${id}-home`}
            value={home}
            onChange={(event) => setHome(event.target.value)}
          >
            {["", "FLOOR", "COUNTER", "CASH"].map((value) => (
              <option key={value} value={value}>
                {t(`settings.ordersTerminal.homeOptions.${value || "NONE"}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="ptp__orders-check">
          <input
            type="checkbox"
            checked={print}
            onChange={(event) => setPrint(event.target.checked)}
          />
          {t("settings.ordersTerminal.print")}
        </label>
      </fieldset>
      <div className="ptp__actions">
        <button
          type="submit"
          className="ptp__btn ptp__btn--primary"
          disabled={disabled || !label.trim() || !family}
          aria-busy={disabled}
        >
          {t(terminal ? "common.save" : "settings.pointTerminal.actions.pair")}
        </button>
        <button
          type="button"
          className="ptp__btn"
          disabled={disabled}
          onClick={onCancel}
        >
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
