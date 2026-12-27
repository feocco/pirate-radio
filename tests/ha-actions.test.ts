import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createServer as createTcpServer } from "node:net";
import type { Socket } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";
import { HomeAssistantActionListener } from "../src/haActions.js";

const TOKEN = "ha-test-token-must-not-log";
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("HomeAssistantActionListener reconnect logging", () => {
  test("logs one warning and retries after a handled handshake failure", async () => {
    const port = await unusedPort();
    const haUrl = `http://127.0.0.1:${port}`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const attempts = countWebSocketAttempts();

    const listener = new HomeAssistantActionListener({
      haUrl,
      token: TOKEN,
      onAction: async () => {},
      reconnectDelayMs: 25,
      sustainedOutageMs: 5_000,
    });
    const running = listener.start();

    try {
      await waitFor(() => warn.mock.calls.length >= 1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/Home Assistant listener disconnected; retrying/);
      expect(error).not.toHaveBeenCalled();
      expect(joinedLogs(warn, error)).not.toMatch(/\n\s+at /);
      expect(joinedLogs(warn, error)).not.toContain(TOKEN);
      expect(joinedLogs(warn, error)).not.toContain(haUrl);
      expect(joinedLogs(warn, error)).not.toContain("127.0.0.1");
      expect(joinedLogs(warn, error)).not.toContain(String(port));

      await waitFor(() => attempts() >= 2);
      expect(attempts()).toBeGreaterThanOrEqual(2);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
    } finally {
      listener.stop();
      await settle(running);
    }
  });

  test("logs one error for a sustained outage and does not dump a stack on retry", async () => {
    const port = await unusedPort();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const attempts = countWebSocketAttempts();

    const listener = new HomeAssistantActionListener({
      haUrl: `http://127.0.0.1:${port}`,
      token: TOKEN,
      onAction: async () => {},
      reconnectDelayMs: 20,
      sustainedOutageMs: 50,
    });
    const running = listener.start();

    try {
      await waitFor(() => error.mock.calls.length >= 1);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledTimes(1);
      expect(String(error.mock.calls[0]?.[0])).toMatch(/Home Assistant listener still disconnected/);
      expect(error.mock.calls[0]).toHaveLength(1);
      expect(joinedLogs(warn, error)).not.toMatch(/\n\s+at /);
      expect(joinedLogs(warn, error)).not.toContain(TOKEN);

      const attemptsAtError = attempts();
      await waitFor(() => attempts() >= attemptsAtError + 2);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      listener.stop();
      await settle(running);
    }
  });

  test("reconnects after a normal close that follows a successful subscription", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const subscribed = vi.spyOn(console, "log").mockImplementation(() => {});
    const ha = await startMockHomeAssistant({
      token: TOKEN,
      closeAfterSubscribe: true,
    });

    const listener = new HomeAssistantActionListener({
      haUrl: ha.url,
      token: TOKEN,
      onAction: async () => {},
      reconnectDelayMs: 25,
    });
    const running = listener.start();

    try {
      await waitFor(() => ha.subscriptionCount() >= 2);
      expect(ha.subscriptionCount()).toBe(2);
      expect(
        subscribed.mock.calls.filter((call) => String(call[0]).includes("subscribed to Home Assistant")),
      ).toHaveLength(2);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
      expect(joinedLogs(warn, error)).not.toContain(TOKEN);
      expect(joinedLogs(warn, error)).not.toContain(ha.url);
    } finally {
      listener.stop();
      await ha.close();
      await settle(running);
    }
  });
});

function countWebSocketAttempts(): () => number {
  let attempts = 0;
  const OriginalWebSocket = globalThis.WebSocket;
  class CountingWebSocket extends OriginalWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      attempts += 1;
      super(url, protocols);
    }
  }
  vi.stubGlobal("WebSocket", CountingWebSocket);
  return () => attempts;
}

async function unusedPort(): Promise<number> {
  const server = createTcpServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("expected a TCP address");
  }
  const { port } = address;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function startMockHomeAssistant(options: {
  token: string;
  closeAfterSubscribe?: boolean;
}): Promise<{
  url: string;
  subscriptionCount: () => number;
  close: () => Promise<void>;
}> {
  let subscriptions = 0;
  const sockets = new Set<Socket>();
  const server = createServer();

  server.on("upgrade", (request: IncomingMessage, socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const key = request.headers["sec-websocket-key"];
    if (typeof key !== "string") {
      socket.destroy();
      return;
    }
    const accept = createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n` +
        "\r\n",
    );
    sendText(socket, JSON.stringify({ type: "auth_required", ha_version: "2026.12.0" }));

    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const decoded = decodeClientFrames(buffer);
      buffer = Buffer.from(decoded.rest);
      for (const message of decoded.messages) {
        const payload = JSON.parse(message) as { type?: string; access_token?: string };
        if (payload.type === "auth") {
          if (payload.access_token === options.token) {
            sendText(socket, JSON.stringify({ type: "auth_ok" }));
          } else {
            sendText(socket, JSON.stringify({ type: "auth_invalid" }));
            socket.end();
          }
        } else if (payload.type === "subscribe_events") {
          subscriptions += 1;
          sendText(socket, JSON.stringify({ type: "result", success: true }));
          if (options.closeAfterSubscribe && subscriptions === 1) {
            socket.end();
          }
        }
      }
    });
  });

  await listen(server);
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("expected a TCP address");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    subscriptionCount: () => subscriptions,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await closeServer(server);
    },
  };
}

function sendText(socket: Socket, text: string): void {
  const payload = Buffer.from(text);
  if (payload.length > 125) {
    throw new Error("test helper only encodes short frames");
  }
  socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
}

function decodeClientFrames(buffer: Buffer): { messages: string[]; rest: Buffer } {
  const messages: string[] = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const first = buffer[offset]!;
    const second = buffer[offset + 1]!;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let header = 2;
    if (length === 126) {
      if (offset + 4 > buffer.length) break;
      length = buffer.readUInt16BE(offset + 2);
      header = 4;
    } else if (length === 127) {
      throw new Error("test helper does not decode huge frames");
    }
    const maskLength = masked ? 4 : 0;
    if (offset + header + maskLength + length > buffer.length) break;
    const mask = masked ? buffer.subarray(offset + header, offset + header + 4) : undefined;
    const payload = Buffer.from(buffer.subarray(offset + header + maskLength, offset + header + maskLength + length));
    if (mask) {
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] = payload[i]! ^ mask[i % 4]!;
      }
    }
    offset += header + maskLength + length;
    if (opcode === 0x1) messages.push(payload.toString("utf8"));
  }
  return { messages, rest: buffer.subarray(offset) };
}

function listen(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function joinedLogs(...spies: Array<ReturnType<typeof vi.spyOn>>): string {
  return spies
    .flatMap((spy) => spy.mock.calls)
    .map((args) =>
      args
        .map((arg: unknown) => (arg instanceof Error ? `${arg.message}\n${arg.stack ?? ""}` : String(arg)))
        .join(" "),
    )
    .join("\n");
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("timed out waiting for Home Assistant listener condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function settle(running: Promise<void>): Promise<void> {
  await Promise.race([running, new Promise((resolve) => setTimeout(resolve, 200))]);
}
