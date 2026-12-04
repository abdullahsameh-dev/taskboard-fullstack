# Taskboard: full-stack demo with sign-in and a SQL database

A Kanban-style task board. Users sign up, sign in and manage tasks that only they can see.

Live: https://taskboard-demo.flowarena23.workers.dev

**Stack:** JavaScript on Cloudflare Workers, Durable Object with SQLite for storage, vanilla JS frontend.

- Auth: email + password, PBKDF2-SHA256 (100k iterations, random salt), random session tokens stored hashed, HttpOnly + Secure + SameSite=Strict cookie, 7 day expiry
- SQL tables: `users`, `sessions`, `tasks`, with queries scoped by `user_id` so one user cannot touch another's data
- REST API: `POST /api/signup`, `/api/login`, `/api/logout`, `GET /api/me`, `GET/POST /api/tasks`, `PATCH/DELETE /api/tasks/:id`
- Input is validated server-side; output is escaped in the UI

Run locally: `npm install && npx wrangler dev`. Deploy: `npx wrangler deploy`.
Demo only: all accounts share one small database, so do not use a real password.
