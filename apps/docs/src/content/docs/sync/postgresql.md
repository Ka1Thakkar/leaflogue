---
title: Sync with PostgreSQL
description: Use a PostgreSQL database you run to sync Leaflogue.
---

If you already run PostgreSQL, Leaflogue can sync through it. You need
**PostgreSQL 16 or newer**, a database and user for Leaflogue, and a
connection URL:

```text
postgresql://leaflogue:PASSWORD@db.example.com:5432/leaflogue?sslmode=require
```

A database on another computer must use TLS (`sslmode=require`, `verify-ca`
or `verify-full`). One on this computer (`localhost`) needn't. The URL
contains a password, so keep it private.

## Connect

1. Open **Settings → Sync → Remote library** and choose **PostgreSQL**.
2. Paste the URL and choose **Save connection**.
3. Choose **Check connection**, then **Initialize schema**. This creates
   Leaflogue's tables in a `leaflogue` schema and nowhere else; running it
   again is safe.
4. Choose **Sync now**.

On each other computer, save the same URL and choose **Sync now**.

## Updating

When a new release changes the database, **Check connection** says so.
Update Leaflogue on every computer, then choose **Initialize schema** to apply
the change.
