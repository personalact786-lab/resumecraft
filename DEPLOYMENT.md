# ResumeCraft – Free Deployment on Render

## 1. Upload the project to GitHub
1. Create a GitHub account if you do not have one.
2. Create a new repository, for example `resumecraft`.
3. Extract this ZIP and upload all project files to the repository.
4. Make sure `package.json`, `server.js`, `public/`, and `render.yaml` are in the repository root.
5. Do NOT upload `.env`, `data/`, or `node_modules/`.

## 2. Deploy on Render
1. Open Render and sign in with GitHub.
2. Choose **New → Blueprint**.
3. Select the `resumecraft` GitHub repository.
4. Render will detect `render.yaml`.
5. Create/deploy the service.
6. In the service's **Environment** settings, enter:
   - `ADMIN_EMAIL`: your admin email
   - `ADMIN_PASSWORD`: a strong admin password
   - `RAZORPAY_KEY_ID`: your Razorpay key (optional until payments are enabled)
   - `RAZORPAY_KEY_SECRET`: your Razorpay secret (optional until payments are enabled)
   - `RAZORPAY_WEBHOOK_SECRET`: your webhook secret (optional until webhooks are enabled)
7. Open the generated `onrender.com` URL.

## 3. Important
- `SESSION_SECRET` is generated automatically by Render.
- The app creates its SQLite database automatically in `data/resumecraft.db`.
- Render's free web service uses ephemeral local storage. SQLite data can be lost after a service replacement/redeploy. For real production data, move the database to persistent/managed storage before launch.
- The free service may sleep when idle, so the first request can take longer.

## 4. URLs after deployment
- Home: `/`
- Register: `/register`
- Login: `/login`
- Builder: `/builder`
- Admin: `/admin`

## 5. Razorpay
Use Razorpay Test Mode first. After deployment, configure the Razorpay webhook URL as:
`https://YOUR-RENDER-DOMAIN.onrender.com/api/payments/webhook`

Only switch to live keys after testing login, resume creation, payment verification, and PDF download.
