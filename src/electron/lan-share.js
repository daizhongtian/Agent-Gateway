import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { openModelShareProxy, requireLocalGateway } from "./model-share-proxy.js";

const PRIVATE_IPV4 = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/;
const VIRTUAL_ADAPTER = /virtual|vethernet|wsl|hyper-v|vmware|docker|virtualbox|tailscale|vpn|loopback/i;
const WIFI_ADAPTER = /wi-?fi|wlan|wireless|无线/i;

export function listLanAdapters(interfaces = networkInterfaces()) {
  return Object.entries(interfaces).flatMap(([name, addresses]) => (addresses ?? []).flatMap((record) => {
    const prefix = Number(record.cidr?.split("/")[1]);
    return !record.internal && isIPv4(record.address) && PRIVATE_IPV4.test(record.address) && prefix >= 8 && prefix < 32
      ? [{ name, address: record.address, prefix }] : [];
  })).sort((left, right) => {
    const physicalFirst = Number(VIRTUAL_ADAPTER.test(left.name)) - Number(VIRTUAL_ADAPTER.test(right.name));
    return physicalFirst || Number(WIFI_ADAPTER.test(right.name)) - Number(WIFI_ADAPTER.test(left.name));
  });
}

function invalidLanState(code, message) {
  return Object.assign(new Error(message), { code });
}

export class LanShare {
  constructor({ adapters = listLanAdapters, port = 4311 } = {}) {
    this.listAdapters = adapters;
    this.preferredPort = port;
    this.listener = null;
    this.revision = 0;
  }

  status() {
    const adapters = this.listAdapters();
    if (this.listener && !adapters.some((adapter) =>
      adapter.address === this.listener.address && adapter.prefix === this.listener.prefix
    )) {
      void this.stop();
      return { active: false, adapters, error: { code: "LAN_ADDRESS_CHANGED", message: "The LAN address changed." } };
    }
    return {
      active: Boolean(this.listener),
      adapters,
      address: this.listener?.address ?? null,
      baseUrl: this.listener ? `http://${this.listener.address}:${this.listener.port}/v1` : null,
    };
  }

  async start({ address, gateway }) {
    requireLocalGateway(gateway);
    const adapters = this.listAdapters();
    const adapter = address ? adapters.find((item) => item.address === address) : adapters[0];
    if (!adapter) throw invalidLanState("LAN_ADAPTER_UNAVAILABLE", "Connect this computer to a private IPv4 network.");
    if (this.listener?.address === adapter.address && this.listener.prefix === adapter.prefix) return this.status();
    const stopped = this.stop();
    const revision = this.revision;
    await stopped;

    const peers = new BlockList();
    peers.addSubnet(adapter.address, adapter.prefix, "ipv4");
    const allowPeer = (request, port) => {
      const peer = request.socket.remoteAddress;
      return revision === this.revision && peer && peers.check(peer, "ipv4")
        && request.headers.host === `${adapter.address}:${port}`;
    };

    let proxy;
    try {
      proxy = await openModelShareProxy(gateway, { address: adapter.address, port: this.preferredPort, allowPeer });
    } catch (error) {
      if (!["EADDRINUSE", "EACCES"].includes(error.code)) throw error;
      proxy = await openModelShareProxy(gateway, { address: adapter.address, allowPeer });
    }
    if (revision !== this.revision) {
      await proxy.close();
      throw invalidLanState("LAN_START_FAILED", "LAN sharing was stopped.");
    }
    this.listener = { ...proxy, ...adapter };
    return this.status();
  }

  async stop() {
    this.revision += 1;
    const listener = this.listener;
    this.listener = null;
    await listener?.close();
  }
}
