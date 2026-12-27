# Create applications with the Copilot CLI

<img src="https://octodex.github.com/images/Professortocat_v2.png" align="right" height="200px" />

Hey mmonjezi817-hue!

Mona here. I'm done preparing your exercise. Hope you enjoy! 💚

Remember, it's self-paced so feel free to take a break! ☕️

[![](https://img.shields.io/badge/Go%20to%20Exercise-%E2%86%92-1f883d?style=for-the-badge&logo=github&labelColor=197935)](https://github.com/mmonjezi817-hue/skills-create-applications-with-the-copilot-cli/issues/1)

## آزمایشگاه mock درگاه پرداخت

این پروژه یک API آموزشی است و هیچ پرداخت واقعی انجام نمی‌دهد. برای درس‌های امضای webhook، replay protection و idempotency ساخته شده است.

### اجرای پروژه

```bash
npm start
```

سرور روی `http://localhost:3000` اجرا می‌شود.

### ایجاد پرداخت آزمایشی

مقادیر ممکن برای `outcome` عبارت‌اند از `approved`، `declined` و `pending`.

```bash
curl -i -X POST http://localhost:3000/payments \
  -H 'content-type: application/json' \
  -H 'idempotency-key: student-order-001' \
  -d '{"amount":1500,"currency":"USD","outcome":"approved"}'
```

پاسخ شامل شناسه پرداخت و یک webhook امضاشده است. `amount` به واحد کوچک‌شده ارز است؛ مثلاً `1500` یعنی ۱۵ دلار.

### مشاهده پرداخت

```bash
curl http://localhost:3000/payments/PAYMENT_ID
```

### ارسال webhook

پاسخ ایجاد پرداخت فیلدهای `webhook.headers` و `webhook.body` را فراهم می‌کند. آن‌ها را در یک درخواست POST به `/webhooks/mock` ارسال کنید.

```bash
curl -X POST http://localhost:3000/webhooks/mock \
  -H 'content-type: application/json' \
  -H 'x-mock-timestamp: TIMESTAMP' \
  -H 'x-mock-event-id: EVENT_ID' \
  -H 'x-mock-signature: sha256=SIGNATURE' \
  -d @webhook.json
```

برای ایجاد `webhook.json`، مقدار `webhook.body` را به‌صورت JSON روی دیسک ذخیره کنید.

### مفاهیم آموزشی

- **Idempotency:** ارسال دوباره همان کلید با همان پارامترها همان پاسخ را برمی‌گرداند.
- **HMAC:** امضای webhook با `SHA-256` اثبات می‌کند بدن پیام بدون تغییر منتقل نشده است.
- **Replay protection:** سرور زمان‌روی امضا را بررسی و event ID تکراری را یکبار پردازش می‌کند.
- **Reconciliation:** وضعیت پرداخت از طریق API و webhook قابل تطبیق است.

### تست‌ها

```bash
npm test
```

همه داده‌ها فقط در حافظه ذخیره می‌شوند و در هر اجرای مجدد سرور پاک می‌شوند.

