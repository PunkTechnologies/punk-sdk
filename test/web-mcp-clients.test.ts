import { describe, expect, it } from "bun:test";
import { Punk } from "../src/index";
import { headerOf, installSdkTestHarness, json } from "./sdk-test-harness";

const harness = installSdkTestHarness();

describe("Punk.web sessions", () => {
  it("openSession POSTs the url with auth headers", async () => {
    const punk = new Punk({ apiKey: "sk-test-123" });
    harness.responder = () =>
      json({
        sessionId: "wsess_abc",
        som: { regions: [] },
        source: "builtin",
        session: {
          id: "wsess_abc",
          url: "https://example.com/pricing",
          source: "builtin",
          openedAt: 20,
          ageMs: 1,
        },
        context: "ctx",
      });

    const out = await punk.web.openSession("https://example.com/pricing");

    expect(out.sessionId).toBe("wsess_abc");
    expect(out.source).toBe("builtin");
    expect(out.session.url).toBe("https://example.com/pricing");
    const call = harness.calls.find((c) => c.url.endsWith("/api/v1/web/sessions"))!;
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ url: "https://example.com/pricing" });
    expect(headerOf(call, "authorization")).toBe("Bearer sk-test-123");
  });

  it("rejects malformed successful openSession payloads", async () => {
    const punk = new Punk();
    harness.responder = () => json({ som: { regions: [] }, source: "builtin", context: "ctx" });

    await expect(punk.web.openSession("https://example.com")).rejects.toThrow(
      /POST \/api\/v1\/web\/sessions returned malformed response: missing sessionId string/,
    );
  });

  it("act POSTs the intent to the session-scoped act endpoint", async () => {
    const punk = new Punk();
    harness.responder = () =>
      json({
        result: { ok: true, action: "click", target: "e_123", navigated: true, url: "https://x/y" },
        som: { regions: [] },
        session: { id: "wsess_abc", url: "https://x/y", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "ctx",
      });

    const out = await punk.web.act("wsess_abc", { action: "click", target: "e_123" });

    expect(out.result.ok).toBe(true);
    expect(out.session.url).toBe("https://x/y");
    const call = harness.calls.find((c) => c.url.endsWith("/api/v1/web/sessions/wsess_abc/act"))!;
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ intent: { action: "click", target: "e_123" } });
  });

  it("rejects web action responses for the wrong session", async () => {
    const punk = new Punk();
    harness.responder = () =>
      json({
        result: { ok: true, action: "click", target: "e_123", navigated: true, url: "https://x/y" },
        som: { regions: [] },
        session: { id: "wsess_other", url: "https://x/y", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "ctx",
      });

    await expect(punk.web.act("wsess_abc", { action: "click", target: "e_123" })).rejects.toThrow(
      /session\.id does not match requested session/,
    );
  });

  it("rejects blank web session ids before issuing action requests", async () => {
    const punk = new Punk();

    await expect(punk.web.act("  ", { action: "click", target: "e_123" })).rejects.toThrow(
      /non-empty web session id/,
    );
    await expect(punk.web.closeSession("")).rejects.toThrow(/non-empty web session id/);

    expect(harness.calls.length).toBe(0);
  });

  it("rejects malformed successful web action payloads", async () => {
    const punk = new Punk();
    harness.responder = () => json({ result: { ok: true }, som: { regions: [] }, session: { id: "wsess_abc", url: "https://x", source: "builtin", openedAt: 20, ageMs: 1 }, context: "ctx" });

    await expect(punk.web.act("wsess_abc", { action: "click", target: "e_123" })).rejects.toThrow(
      /POST \/api\/v1\/web\/sessions\/wsess_abc\/act returned malformed response: result.action must be click\|type\|select\|submit/,
    );
  });

  it("act exposes posted form fields from submit results", async () => {
    const punk = new Punk();
    harness.responder = () =>
      json({
        result: {
          ok: true,
          action: "submit",
          target: "r_form",
          navigated: true,
          url: "https://x/thanks",
          posted: { email: "kc@example.com", plan: "pro" },
        },
        som: { regions: [] },
        session: { id: "wsess_abc", url: "https://x/thanks", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "ctx",
      });

    const out = await punk.web.act("wsess_abc", { action: "submit", target: "r_form" });

    expect(out.result.posted?.email).toBe("kc@example.com");
    expect(out.result.posted?.plan).toBe("pro");
  });

  it("act carries the value for type/select intents", async () => {
    const punk = new Punk();
    harness.responder = () =>
      json({
        result: { ok: true, action: "type", target: "e_email", url: "https://x/form" },
        som: { regions: [] },
        session: { id: "wsess_abc", url: "https://x/form", source: "builtin", openedAt: 20, ageMs: 1 },
        context: "",
      });

    await punk.web.act("wsess_abc", { action: "type", target: "e_email", value: "k@g.co" });

    const call = harness.calls.at(-1)!;
    expect(call.body.intent).toEqual({ action: "type", target: "e_email", value: "k@g.co" });
  });

  it("closeSession issues DELETE and listSessions issues GET", async () => {
    const punk = new Punk();
    harness.responder = (url) => (url.endsWith("/api/v1/web/sessions") ? json({
      sessions: [
        {
          id: "wsess_new",
          url: "https://example.com/new",
          source: "builtin",
          openedAt: 20,
          ageMs: 1,
        },
      ],
    }) : json({ ok: true }));

    await punk.web.closeSession("wsess_abc");
    const del = harness.calls.at(-1)!;
    expect(del.init.method).toBe("DELETE");
    expect(del.url.endsWith("/api/v1/web/sessions/wsess_abc")).toBe(true);

    const listed = await punk.web.listSessions();
    expect(listed.sessions[0]!.id).toBe("wsess_new");
    expect(harness.calls.at(-1)!.init.method).toBe("GET");
  });

  it("rejects malformed successful closeSession payloads", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: false });

    await expect(punk.web.closeSession("wsess_abc")).rejects.toThrow(
      /DELETE \/api\/v1\/web\/sessions\/wsess_abc returned malformed response: missing ok true/,
    );
  });

  it("rejects malformed successful session lists", async () => {
    const punk = new Punk();
    harness.responder = () => json({ sessions: [{ id: "wsess_bad", source: "builtin", openedAt: 20, ageMs: 1 }] });

    await expect(punk.web.listSessions()).rejects.toThrow(
      /GET \/api\/v1\/web\/sessions returned malformed response: sessions\[0\]\.url must be a non-empty string/,
    );
  });

  it("surfaces policy 403s from governed submits", async () => {
    const punk = new Punk();
    harness.responder = () =>
      new Response(JSON.stringify({ error: "Blocked by Punk policy: web writes denied" }), {
        status: 403,
        statusText: "Forbidden",
      });

    await expect(
      punk.web.act("wsess_abc", { action: "submit", target: "r_form" }),
    ).rejects.toThrow(/403.*Blocked by Punk policy/);
  });
});
describe("Punk.mcp", () => {
  it("validates MCP server list and create responses instead of masking malformed state", async () => {
    const punk = new Punk();
    harness.responder = (url) => {
      if (url.endsWith("/api/v1/mcp/servers") && harness.calls.at(-1)?.init.method === "POST") {
        return json({ server: { id: "", name: "GitHub", transport: "http" } });
      }
      return json({ ok: true });
    };

    await expect(punk.mcp.listServers()).rejects.toThrow(
      /GET \/api\/v1\/mcp\/servers returned malformed response: missing servers array/,
    );
    await expect(
      punk.mcp.createServer({ name: "GitHub", transport: "http", url: "https://example.com/mcp" }),
    ).rejects.toThrow(
      /POST \/api\/v1\/mcp\/servers returned malformed response: server\.id must be a non-empty string/,
    );
  });

  it("trims MCP server ids before testing connections", async () => {
    const punk = new Punk();
    harness.responder = () => json({ ok: true, tools: [] });

    await punk.mcp.testServer("  mcp_123  ");

    expect(harness.calls[0]!.url).toBe("https://app.punktechnologies.com/api/v1/mcp/servers/mcp_123/test");
  });
});
