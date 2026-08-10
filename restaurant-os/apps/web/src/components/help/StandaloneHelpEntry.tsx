import { useEffect, useState } from "react";
import { useEffectiveFeatureFlags } from "../../app/feature-flags-context";
import { useAuth } from "../../auth/auth-context";
import type { HelpAudience } from "../../../../../packages/help-catalog/dist/index.js";
import { enabledHelpFlags } from "./help-feature";
import { HelpButton } from "./HelpButton";
import { HelpDrawer } from "./HelpDrawer";

export function StandaloneHelpEntry({
  pageId,
  audience,
  compact = true,
  className,
}: Readonly<{
  pageId?: string;
  audience: HelpAudience;
  compact?: boolean;
  className?: string;
}>) {
  const { user } = useAuth();
  const { status, isEnabled } = useEffectiveFeatureFlags();
  const [open, setOpen] = useState(false);
  const enabled = status === "ready" && isEnabled("HELP_CENTER_ENABLED");

  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      <HelpButton compact={compact} className={className} onClick={() => setOpen(true)} />
      <HelpDrawer
        open={open}
        onClose={() => setOpen(false)}
        pathname={typeof window === "undefined" ? "/" : window.location.pathname}
        pageId={pageId}
        audience={audience}
        permissions={user?.permissions ?? []}
        flags={enabledHelpFlags(enabled)}
      />
    </>
  );
}
