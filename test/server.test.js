import assert from "node:assert/strict";
import test from "node:test";

import { createApp } from "../src/server.js";

async function startServer() {
  const server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

test("mock payment supports idempotency and status lookup", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const options = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "student-order-1",
      },
      body: JSON.stringify({
        amount: 1500,
        currency: "USD",
        outcome: "approved",
      }),
    };
    const first = await fetch(`${baseUrl}/payments`, options);
    assert.equal(first.status, 201);
    const firstBody = await first.json();

    const replay = await fetch(`${baseUrl}/payments`, options);
    assert.equal(replay.status, 200);
    const replayBody = await replay.json();
    assert.equal(replayBody.payment.id, firstBody.payment.id);

    const lookup = await fetch(`${baseUrl}/payments/${firstBody.payment.id}`);
    assert.equal(lookup.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("reusing an idempotency key with different data returns 409", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const headers = {
      "content-type": "application/json",
      "idempotency-key": "conflict-test",
    };
    await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers,
      body: JSON.stringify({ amount: 100, currency: "USD", outcome: "approved" }),
    });
    const conflict = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers,
      body: JSON.stringify({ amount: 200, currency: "USD", outcome: "approved" }),
    });
    assert.equal(conflict.status, 409);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("signed webhook is accepted once and replayed as a duplicate", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const paymentResponse = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "webhook-test",
      },
      body: JSON.stringify({ amount: 100, currency: "USD", outcome: "approved" }),
    });
    const { webhook } = await paymentResponse.json();
    const body = JSON.stringify(webhook.body);

    const headers = {
      "content-type": "application/json",
      "x-mock-timestamp": webhook.headers["x-mock-timestamp"],
      "x-mock-event-id": webhook.headers["x-mock-event-id"],
      "x-mock-signature": webhook.headers["x-mock-signature"],
    };
    const first = await fetch(`${baseUrl}${webhook.url}`, {
      method: "POST",
      headers,
      body,
    });
    assert.equal(first.status, 200);
    assert.equal((await first.json()).duplicate, false);

    const replay = await fetch(`${baseUrl}${webhook.url}`, {
      method: "POST",
      headers,
      body,
    });
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).duplicate, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("invalid webhook signature is rejected", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const response = await fetch(`${baseUrl}/webhooks/mock`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-mock-timestamp": String(Math.floor(Date.now() / 1000)),
        "x-mock-event-id": "evt_fake",
        "x-mock-signature": "sha256=invalid",
      },
      body: JSON.stringify({ id: "evt_fake", type: "payment.succeeded", data: {} }),
    });
    assert.equal(response.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
