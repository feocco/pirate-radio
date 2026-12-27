import { parsePirateRadioAction, type ParsedPirateRadioAction } from "./notifications.js";

const DEFAULT_RECONNECT_DELAY_MS = 5000;
const DEFAULT_SUSTAINED_OUTAGE_MS = 120_000;

export interface HomeAssistantActionListenerOptions {
  haUrl?: string;
  token?: string;
  onAction: (action: ParsedPirateRadioAction) => Promise<void>;
  reconnectDelayMs?: number;
  sustainedOutageMs?: number;
}

export class HomeAssistantActionListener {
  private stopped = false;
  private disconnectEpisodeStartedAt?: number;
  private loggedDisconnectWarning = false;
  private loggedSustainedOutage = false;

  constructor(private readonly options: HomeAssistantActionListenerOptions) {}

  async start(): Promise<void> {
    if (!this.options.haUrl || !this.options.token) {
      console.log("[pirate-radio] Home Assistant action listener disabled: missing HA_URL or token");
      return;
    }

    while (!this.stopped) {
      try {
        await this.connectOnce();
        if (!this.stopped) {
          this.logHandledDisconnect();
        }
      } catch {
        if (!this.stopped) {
          this.logHandledDisconnect();
          await delay(this.options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS);
        }
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }

  private async connectOnce(): Promise<void> {
    const wsUrl = toWebSocketUrl(this.options.haUrl!);
    const socket = new WebSocket(wsUrl);
    let nextId = 1;

    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("Home Assistant WebSocket error")), {
        once: true,
      });
    });

    socket.addEventListener("message", async (event) => {
      const message = JSON.parse(String(event.data)) as Record<string, unknown>;
      if (message.type === "auth_required") {
        socket.send(JSON.stringify({ type: "auth", access_token: this.options.token }));
      } else if (message.type === "auth_ok") {
        socket.send(
          JSON.stringify({
            id: nextId++,
            type: "subscribe_events",
            event_type: "mobile_app_notification_action",
          }),
        );
        console.log("[pirate-radio] subscribed to Home Assistant mobile actions");
        this.clearDisconnectEpisode();
      } else if (message.type === "event") {
        const eventPayload = message.event as { data?: { action?: string } } | undefined;
        const actionName = eventPayload?.data?.action;
        if (actionName) {
          const parsed = parsePirateRadioAction(actionName);
          if (parsed) {
            await this.options.onAction(parsed);
          }
        }
      }
    });

    await new Promise<void>((resolve) => {
      socket.addEventListener("close", () => resolve(), { once: true });
    });
  }

  private logHandledDisconnect(): void {
    const now = Date.now();
    if (this.disconnectEpisodeStartedAt === undefined) {
      this.disconnectEpisodeStartedAt = now;
    }
    if (!this.loggedDisconnectWarning) {
      console.warn("[pirate-radio] Home Assistant listener disconnected; retrying");
      this.loggedDisconnectWarning = true;
      return;
    }
    const sustainedOutageMs = this.options.sustainedOutageMs ?? DEFAULT_SUSTAINED_OUTAGE_MS;
    if (!this.loggedSustainedOutage && now - this.disconnectEpisodeStartedAt >= sustainedOutageMs) {
      console.error("[pirate-radio] Home Assistant listener still disconnected");
      this.loggedSustainedOutage = true;
    }
  }

  private clearDisconnectEpisode(): void {
    this.disconnectEpisodeStartedAt = undefined;
    this.loggedDisconnectWarning = false;
    this.loggedSustainedOutage = false;
  }
}

function toWebSocketUrl(haUrl: string): string {
  const url = new URL(haUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/api/websocket";
  url.search = "";
  return url.toString();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
