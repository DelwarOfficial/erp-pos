# হোস্টিং গাইড (বাংলা)

এই অ্যাপ একটি Linux সার্ভারে (VPS) চালানোর ধাপ। প্রোডাকশন build ২২ ডিসেম্বর ২০২৬-এ পুরোটা চালিয়ে যাচাই করা হয়েছে: `npm run build` সফল হয়, আর `node .next/standalone/server.js` চালু হয়ে লগইন পেজ ও `/api/v1/health` সাড়া দেয়।

## যা লাগবে

| জিনিস | সংস্করণ |
| --- | --- |
| Node.js | ২০.৯ বা তার বেশি (২৪ দিয়ে পরীক্ষিত) |
| MariaDB | ১১.৮ |
| Redis | ৭ |
| ডোমেইন ও HTTPS | যেমন `https://shop.example.com` (প্রোডাকশনে HTTPS বাধ্যতামূলক) |

Nginx বা Caddy দিয়ে HTTPS চালিয়ে ভেতরে পোর্ট ৩০০০-এ পাঠানো সবচেয়ে সহজ।

## ১. কোড ও প্যাকেজ

```sh
git clone https://github.com/arifrtv104-netizen/erp-pos.git
cd erp-pos
npm ci
```

## ২. `.env` ফাইল

`.env.production.example` কপি করে `.env` বানান। **এই কম্পিউটারের টেস্টের `.env` সার্ভারে দেবেন না।** প্রতিটি গোপন key নতুন করে বানান, যেমন `openssl rand -hex 32` দিয়ে।

সার্ভার চালু হতে অন্তত এগুলো ঠিকভাবে লাগবে (না থাকলে সার্ভার নিজেই চালু হতে অস্বীকার করে, `src/lib/config/productionGuards.ts`):

| নাম | কী দেবেন |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | `mysql://ব্যবহারকারী:পাসওয়ার্ড@হোস্ট:3306/ডাটাবেস` |
| `REDIS_URL` | যেমন `redis://127.0.0.1:6379` |
| `JWT_SECRET` | নতুন লম্বা গোপন key |
| `APP_ENCRYPTION_KEY` | নতুন লম্বা গোপন key (MFA ইত্যাদি এনক্রিপ্ট করে; পরে বদলালে পুরনো MFA আর খুলবে না) |
| `BARCODE_SIGNING_KEY` | নতুন লম্বা গোপন key |
| `CSRF_SECRET` | নতুন লম্বা গোপন key |
| `NEXT_PUBLIC_APP_URL` | আপনার ঠিকানা, যেমন `https://shop.example.com` |
| `WEBAUTHN_RP_ID` | শুধু ডোমেইন, যেমন `shop.example.com` |
| `WEBAUTHN_ORIGIN` | `https://shop.example.com` (HTTPS হতে হবে, localhost চলবে না) |
| `PROVIDER_MODE` | আসল প্রোভাইডার; `mock` প্রোডাকশনে চলে না |

SMS রিমাইন্ডারের জন্য অ্যাপের ভেতরে **SMS & Reminders → Settings**-এ MiMSMS অ্যাকাউন্ট বসাতে হবে।

## ৩. ডাটাবেস

```sh
npx prisma migrate deploy --schema=prisma/mariadb/schema.prisma
PLATFORM_ADMIN_PASSWORD='নতুন-শক্ত-পাসওয়ার্ড' npm run seed
```

seed শুধু প্ল্যাটফর্ম অ্যাডমিন আর রোলগুলো বানায়। তারপর অ্যাডমিন হিসেবে লগইন করে **Tenant Onboarding** থেকে দোকান (কোম্পানি) তৈরি করুন, মালিকের MFA চালু হলে **Activate** করুন।

## ৪. Build ও চালু

```sh
npm run build
npm run start      # ওয়েব সার্ভার (.next/standalone/server.js)
npm run worker     # আলাদা প্রসেসে: SMS রিমাইন্ডার, ব্যাকগ্রাউন্ড কাজ
```

দুটো প্রসেস সবসময় চালু রাখতে `pm2` বা `systemd` ব্যবহার করুন, যেমন:

```sh
npm i -g pm2
pm2 start npm --name erp-web -- run start
pm2 start npm --name erp-worker -- run worker
pm2 save
```

`npm run build` আর `npm run start` POSIX শেল কমান্ড (`cp`, `NODE_ENV=...`) ব্যবহার করে, তাই Linux সার্ভারে সরাসরি চলে।

## যাচাই

- `https://আপনার-ডোমেইন/api/v1/health` → `{"status":"ok"}`
- `https://আপনার-ডোমেইন/login` → লগইন পেজ

## মনে রাখুন

- টাকা-পয়সার হিসাবের জন্য ডাটাবেসের নিয়মিত ব্যাকআপ রাখুন।
- PDF ডাউনলোড ব্রাউজারের "Save as PDF" দিয়ে হয়; সার্ভারে আলাদা PDF টুল লাগে না।
