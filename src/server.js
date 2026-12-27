import http from "node:http";
import crypto from "node:crypto";
import { URL } from "node:url";

export const MOCK_WEBHOOK_SECRET =
  process.env.MOCK_WEBHOOK_SECRET || "lab-only-not-a-real-secret";
export const MAX_CLOCK_SKEW_SECONDS = 300;

const payments = new Map();
const idempotencyKeys = new Map();
const processedEventIds = new Set();

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body is too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
  });
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString("hex")}`;
}

function signWebhook(rawBody, timestamp, secret = MOCK_WEBHOOK_SECRET) {
  return crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
}

function verifySignature(rawBody, timestampHeader, signatureHeader) {
  if (!timestampHeader || !signatureHeader) return false;

  const timestamp = Number(timestampHeader);
  if (!Number.isInteger(timestamp)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > MAX_CLOCK_SKEW_SECONDS) {
    return false;
  }

  const expected = signWebhook(rawBody, timestampHeader);
  const actual = Buffer.from(signatureHeader.replace(/^sha256=/, ""), "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return (
    actual.length === expectedBuffer.length &&
    crypto.timingSafeEqual(actual, expectedBuffer)
  );
}

export function createApp() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");

    try {
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { status: "ok", mode: "mock-only" });
      }

      if (req.method === "POST" && url.pathname === "/payments") {
        const body = await readJson(req);
        const idempotencyKey = req.headers["idempotency-key"];

        if (!idempotencyKey || typeof idempotencyKey !== "string") {
          return json(res, 400, {
            error: "idempotency-key header is required",
          });
        }
        if (!Number.isInteger(body.amount) || body.amount <= 0) {
          return json(res, 400, { error: "amount must be a positive integer" });
        }
        if (!/^[A-Z]{3}$/.test(body.currency || "")) {
          return json(res, 400, { error: "currency must be a 3-letter code" });
        }
        if (!["approved", "declined", "pending"].includes(body.outcome)) {
          return json(res, 400, {
            error: "outcome must be approved, declined, or pending",
          });
        }

        const requestFingerprint = JSON.stringify({
          amount: body.amount,
          currency: body.currency,
          outcome: body.outcome,
        });
        const previous = idempotencyKeys.get(idempotencyKey);
        if (previous) {
          if (previous.fingerprint !== requestFingerprint) {
            return json(res, 409, {
              error: "Idempotency key reused with different parameters",
            });
          }
          return json(res, 200, previous.response);
        }

        const payment = {
          id: randomId("pay"),
          amount: body.amount,
          currency: body.currency,
          status: body.outcome,
          created_at: new Date().toISOString(),
        };
        payments.set(payment.id, payment);

        const event = {
          id: randomId("evt"),
          type:
            body.outcome === "approved"
              ? "payment.succeeded"
              : body.outcome === "declined"
                ? "payment.failed"
                : "payment.pending",
          data: { payment },
        };
        const rawBody = JSON.stringify(event);
        const timestamp = String(Math.floor(Date.now() / 1000));

        const response = {
          payment,
          webhook: {
            url: "/webhooks/mock",
            headers: {
              "content-type": "application/json",
              "x-mock-timestamp": timestamp,
              "x-mock-event-id": event.id,
              "x-mock-signature": `sha256=${signWebhook(rawBody, timestamp)}`,
            },
            body: event,
          },
          warning: "This is a mock payment. No money is moved.",
        };
        idempotencyKeys.set(idempotencyKey, {
          fingerprint: requestFingerprint,
          response,
        });

        return json(res, 201, response);
      }

      if (req.method === "GET" && url.pathname.startsWith("/payments/")) {
        const id = decodeURIComponent(url.pathname.slice("/payments/".length));
        const payment = payments.get(id);
        if (!payment) return json(res, 404, { error: "Payment not found" });
        return json(res, 200, { payment });
      }

      if (req.method === "POST" && url.pathname === "/webhooks/mock") {
        const rawBody = await readRawBody(req);
        const timestamp = req.headers["x-mock-timestamp"];
        const eventId = req.headers["x-mock-event-id"];
        const signature = req.headers["x-mock-signature"];

        if (!verifySignature(rawBody, timestamp, signature)) {
          return json(res, 401, { error: "Invalid or stale webhook signature" });
        }
        if (!eventId || typeof eventId !== "string") {
          return json(res, 400, { error: "x-mock-event-id header is required" });
        }
        if (processedEventIds.has(eventId)) {
          return json(res, 200, { received: true, duplicate: true });
        }

        let event;
        try {
          event = JSON.parse(rawBody);
        } catch {
          return json(res, 400, { error: "Invalid JSON" });
        }
        if (event.id !== eventId || !event.type || !event.data?.payment?.id) {
          return json(res, 400, { error: "Malformed webhook event" });
        }

        const payment = payments.get(event.data.payment.id);
        if (!payment) return json(res, 404, { error: "Referenced payment not found" });

        processedEventIds.add(eventId);
        return json(res, 200, {
          received: true,
          duplicate: false,
          event_id: eventId,
          payment_status: payment.status,
        });
      }

      return json(res, 404, { error: "Not found" });
    } catch (error) {
      const status = error.message === "Request body is too large" ? 413 : 400;
      return json(res, status, { error: error.message });
    }
  });
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body is too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(body));
  });
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, () => {
    console.log(`Mock payment gateway listening on http://localhost:${port}`);
  });
}
