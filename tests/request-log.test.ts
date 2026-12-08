import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";
import { attachRequestLog } from "../src/server.js";

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

describe("request log", () => {
  test("one line names the route, status, and duration, without the query string", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((message?: unknown) => {
      logs.push(String(message));
    });
    const server = createServer((request, response) => {
      attachRequestLog(request, response);
      response.writeHead(204, { connection: "close" });
      response.end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const response = await fetch(`http://127.0.0.1:${port}/queue/preview?code=secret`);
      expect(response.status).toBe(204);
      await vi.waitFor(() => {
        expect(logs.filter((line) => line.startsWith("[pirate-radio] "))).toHaveLength(1);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const lines = logs.filter((line) => line.startsWith("[pirate-radio] "));
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0].slice("[pirate-radio] ".length)) as {
        route: string;
        status: number;
        durationMs: number;
      };
      expect(payload.route).toBe("GET /queue/preview");
      expect(payload.status).toBe(204);
      expect(payload.durationMs).toBeGreaterThanOrEqual(0);
      expect(lines[0]).not.toContain("secret");
    } finally {
      spy.mockRestore();
    }
  });
});
