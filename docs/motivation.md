---
title: "Motivation"
description: "Why Cossack exists."
---

# Motivation

I started as a PHP developer and used Laravel for a long time. When the web became more interactive, I wrote a lot of code only to connect a Laravel API with a frontend in Angular, React or Vue. NestJS with Angular gave me one language, but still two applications and the communication between them.

A central server also has one physical location, so users far away wait longer. The edge solves this, because the application runs close to each user. But most frameworks were not built for platforms like Cloudflare Workers.

Cossack is my answer to both problems:

- Frontend and backend code live in one class. The frontend calls the backend directly, so you do not write API routes between them.
- Applications run on Cloudflare Workers, and also on Node.js.
- Middleware, dependency injection and other parts of large applications are included.
- The code is compact, so an LLM needs fewer tokens to write it.
