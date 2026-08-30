# ResumeCraft Production Starter

A production-oriented full-stack resume builder for India.

## Features

### Customer
- Registration and login
- Session-based authentication
- Password hashing with bcrypt
- Resume CRUD
- Multiple admin-managed templates
- Live resume editor
- Paid PDF download
- Razorpay order creation and payment signature verification
- Payment history
- Download entitlement checked server-side

### Admin
- Admin login
- Dashboard metrics
- User management
- Resume management
- Payment/order management
- Template create/edit/activate/deactivate
- Global resume price setting
- Audit log
- Logout

### Security foundation
- Helmet
- Rate limiting
- HTTP-only signed session cookie
- Password hashing
- Server-side price calculation
- Razorpay signature verification
- Webhook signature verification
- Basic input validation
- Admin authorization middleware
- No payment secrets in browser code

## Setup

1. Install Node.js 20+.
2. Copy `.env.example` to `.env`.
3. Set a strong `SESSION_SECRET`.
4. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
5. Add Razorpay test keys to `.env`.
6. Run:

   npm install
   npm start

7. Open http://localhost:3000

The database is created automatically under `data/resumecraft.db`.

## Razorpay

The server creates the Razorpay Order before opening Checkout. The final amount is read from the server-side settings table, not trusted from the browser. After Checkout, the server verifies the HMAC signature and marks the order paid. A webhook endpoint is also provided.

Razorpay's current documentation requires server-side order creation and signature verification; the secret key must remain on the server. Configure a webhook in Razorpay Dashboard to:

POST /api/payments/webhook

Set its secret in `RAZORPAY_WEBHOOK_SECRET`.

For live mode, use HTTPS, live API keys, complete merchant KYC, configure capture, and verify the live go-live checklist.

## Important production hardening before launch

- Put the app behind HTTPS/reverse proxy.
- Use a strong random session secret.
- Change the default admin credentials immediately.
- Use a managed database/backups for high traffic.
- Add CSRF protection appropriate to your deployment architecture.
- Add email verification and password reset with expiring, hashed tokens.
- Configure a real transactional email provider.
- Add object storage if you accept profile photos or template assets.
- Add structured logging/monitoring.
- Configure a real domain and privacy/terms/refund pages.
- Review retention/deletion requirements for resumes and personal data.
- Test Razorpay in Test Mode before Live Mode.

This package is a deployable foundation, not a claim that every business/legal/security control has been completed for your specific organization.
