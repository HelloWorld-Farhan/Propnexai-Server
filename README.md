# 🚀 PropnexAI API Server - Core REST Backend

<p align="center">
  <img src="https://img.shields.io/badge/NestJS-E0234E?style=for-the-badge&logo=nestjs&logoColor=white"/>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white"/>
  <img src="https://img.shields.io/badge/MongoDB-47A248?style=for-the-badge&logo=mongodb&logoColor=white"/>
  <img src="https://img.shields.io/badge/JWT-000000?style=for-the-badge&logo=jsonwebtokens&logoColor=white"/>
  <img src="https://img.shields.io/badge/Swagger-85EA2D?style=for-the-badge&logo=swagger&logoColor=black"/>
  <img src="https://img.shields.io/badge/License-MIT-brightgreen?style=for-the-badge"/>
</p>

<p align="center">
  <strong>PropnexAI API Server</strong> is the core NestJS REST backend powering user authentication, organizations, approval workflows, credit requests, DIDs, billing, and dashboard analytics for the PropnexAI ecosystem.
</p>

---

## ✨ Features

- **JWT Authentication & Approval Workflows:** Secure sign-up, sign-in, password hashing with `bcryptjs`, and admin approval state management.
- **MongoDB & Mongoose Layer:** Clean schema definitions and service layer for users, companies, billing, and reporting.
- **Environment-Driven Webhooks:** Optional notification webhooks configured exclusively via environment variables — zero hardcoded URLs or credentials.
- **Interactive API Docs:** Built-in Swagger/OpenAPI documentation for rapid inspection and testing.
- **Production Process Ready:** Includes PM2 `ecosystem.config.cjs`, TypeScript strict build output, ESLint, and Jest unit/e2e test scripts.

---

## 📥 Environment Setup

Create a `.env` file in the project root and fill in your values before running (never commit `.env*` files):

Required variables:
- `PORT` — HTTP port (e.g. `3002`)
- `DATABASE_CONNECTION_URL` — MongoDB connection string
- `JWT_SECRET` — Secret used to sign access tokens
- `GOOGLE_SCRIPT_WEBHOOK_URL` *(optional)* — Notification webhook endpoint

---

## 💻 How to Build & Run (For Developers)

Before you begin, ensure you have **Node.js (v18+)** and **npm** installed.

### Step 1 — Clone the Repository
```bash
git clone https://github.com/HelloWorld-Farhan/Propnexai-Server.git
cd Propnexai-Server
```

### Step 2 — Install Dependencies
```bash
npm install
```

### Step 3 — Run Locally (Development)
```bash
npm run start:dev
```

### Step 4 — Build for Production
```bash
npm run build
npm run start
```

### Step 5 — Run Tests
```bash
npm test
```

---

## 👨‍💻 Author

**Farhan Khalid**  
📧 farhankhalid17968@gmail.com  
🔗 [LinkedIn](https://www.linkedin.com/in/farhan-khalid-117514259/)  
🐙 [GitHub](https://github.com/HelloWorld-Farhan)  

---

## 📄 License

```text
MIT License

Copyright (c) 2026 Farhan Khalid

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished
to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
```

---

## 🌟 Support

If you found this project helpful, please consider giving it a ⭐ on GitHub!

<p align="center">Made with ❤️ in India</p>
