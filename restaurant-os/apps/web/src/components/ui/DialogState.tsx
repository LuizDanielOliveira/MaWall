import { AlertTriangle, FileQuestion, LoaderCircle, LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";

type DialogStateKind = "loading" | "empty" | "error" | "restricted" | "disabled";

const ICONS = {
  loading: LoaderCircle,
  empty: FileQuestion,
  error: AlertTriangle,
  restricted: LockKeyhole,
  disabled: LockKeyhole,
} as const;

export function DialogState({
  kind,
  title,
  detail,
  action,
}: Readonly<{
  kind: DialogStateKind;
  title: ReactNode;
  detail?: ReactNode;
  action?: ReactNode;
}>) {
  const Icon = ICONS[kind];
  return (
    <div className={`help-dialog-state is-${kind}`} role={kind === "error" ? "alert" : "status"}>
      <Icon size={22} aria-hidden="true" />
      <strong>{title}</strong>
      {detail ? <p>{detail}</p> : null}
      {action}
    </div>
  );
}
