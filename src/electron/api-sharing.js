import { LanShare } from "./lan-share.js";
import { TailscaleShare } from "./tailscale-share.js";
import { TailscaleFunnelController } from "./tailscale-funnel.js";
import { requireLocalGateway } from "./model-share-proxy.js";

export function createApiSharing({
  gateway, platform, suspendRelay,
  lan = new LanShare(), tailscale = new TailscaleShare(), funnel = new TailscaleFunnelController(),
}) {
  let legacyActive = false;

  async function inspectLegacy() {
    const port = gateway()?.port;
    if (port) legacyActive = (await funnel.status(port)).active === true;
  }

  async function stopLegacy() {
    const port = gateway()?.port;
    if (!port) return;
    const status = await funnel.status(port);
    legacyActive = status.active;
    if (!status.active) {
      if (status.connected && status.error) {
        throw Object.assign(new Error("Could not verify the current Tailscale Funnel configuration."), { code: "SHARING_STOP_FAILED" });
      }
      return;
    }
    if (!status.publicUrl || new URL(status.publicUrl).port || status.hasOtherHandlers) {
      throw Object.assign(new Error("A custom Tailscale Funnel must be stopped before switching sharing modes."), { code: "SHARING_STOP_FAILED" });
    }
    const stopped = await funnel.disable(port);
    legacyActive = stopped.active;
    if (stopped.active || (stopped.connected && stopped.error)) {
      throw Object.assign(new Error("Could not stop the Gateway's Tailscale Funnel."), { code: "SHARING_STOP_FAILED" });
    }
  }

  async function stopPrivate() {
    await Promise.all([lan.stop(), tailscale.stop()]);
  }

  async function snapshot(checkTailscale = false) {
    if (legacyActive && checkTailscale) await inspectLegacy();
    const privateStatus = checkTailscale || tailscale.active ? await tailscale.status() : { active: false, baseUrl: null };
    const network = lan.status();
    const mode = legacyActive ? "legacy" : network.active ? "lan" : privateStatus.active ? "tailscale"
      : platform().sharingRequested ? "public" : "local";
    return { mode, lan: network, tailscale: privateStatus };
  }

  async function change(mode, address) {
    let account;
    let error;
    try {
      if (mode === "local") {
        account = suspendRelay();
        await stopPrivate();
        await stopLegacy();
      } else {
        const handle = gateway();
        requireLocalGateway(handle);
        const beforeActivate = async () => {
          await stopLegacy();
          requireLocalGateway(gateway());
          account = suspendRelay();
          if (mode === "lan") await tailscale.stop();
          else await lan.stop();
        };
        if (mode === "lan") await lan.start({ gateway: handle, address, beforeActivate });
        else if (mode === "tailscale") await tailscale.start(handle, { beforeActivate });
        else throw new Error("Unknown sharing mode.");
      }
    } catch (cause) {
      const fallback = { lan: "LAN_START_FAILED", tailscale: "TAILSCALE_SERVE_NOT_READY", local: "SHARING_STOP_FAILED" };
      error = { code: cause.code || fallback[mode] };
    }
    return { ...await snapshot(mode === "tailscale"), account, error };
  }

  // While validating a replacement Relay, the old private listener remains
  // usable. The Relay is limited to unauthenticated readiness checks.
  function allowRelay() {
    return !lan.active && !tailscale.active && !legacyActive;
  }

  async function activateRelay() {
    requireLocalGateway(gateway());
    await stopLegacy();
    await stopPrivate();
  }

  return { snapshot, change, stopPrivate, allowRelay, activateRelay, inspectLegacy };
}
