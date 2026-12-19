# Alumni Mentorship Connect (CodeSpire 4.0)

Students with the same career goal are pooled into groups of 3 to 4 and meet one alumni mentor. Node.js + Express backend, PostgreSQL database, plain HTML/CSS/JS frontend (works in Chrome and on mobile).

## Features
- Student sign up and login (email and password), mentor login (ID and password)
- Group finder: mentors ranked by fit, join an existing group or start one
- A group needs 3 students to be confirmed (max 4), then shows a shared meeting link
- Mentor desk (mentors only): own groups with each student's goal, needs and free days; mark sessions completed
- Ratings and feedback after completion, mentor load view, no double booking (database-locked)

## Files
```
server.js                  API, auth, database setup (tables and mentors are created on first start)
public/index.html, styles.css, app.js    Frontend
scripts/set-mentor-password.js           Change a mentor's password
.env.example  render.yaml  package.json
```

## Run locally
1. Install Node.js 18+ and PostgreSQL (or use a free Neon database).
2. Create a database: `createdb amc`
3. `cp .env.example .env` and set `DATABASE_URL` and `JWT_SECRET`.
4. `npm install` then `npm start`, and open http://localhost:3000

## Environment variables
| Name | Required | Purpose |
|---|---|---|
| DATABASE_URL | Yes | PostgreSQL connection string |
| JWT_SECRET | Yes in production | Long random string that signs login cookies |
| NODE_ENV | Set `production` when deployed | Turns on secure cookies |
| PORT | No | Provided by the host (default 3000) |
| PGSSL | No | `true` if the database needs SSL (Neon, Supabase, Render external URL) |
| SEED_MENTOR_PASSWORD_SUFFIX | No | First-start mentor password = mentor ID + this (default `@123`) |

## Database requirements
PostgreSQL 12+ (tested on 16). Tables `users`, `mentors`, `mentor_groups` are created automatically. Use a plan that does not delete your data.

## Deploy (free): Neon + Render
1. **Database:** sign up at neon.tech, create a project, copy the connection string (ends with `?sslmode=require`).
2. **GitHub:** create a repository and upload all files from this folder (not `node_modules`, not `.env`).
3. **Render:** render.com > New > Web Service > connect the repository.
   - Runtime Node, Build `npm install`, Start `npm start`, Health check path `/health`
   - Environment: `NODE_ENV=production`, `DATABASE_URL=<Neon string>`, `JWT_SECRET=<long random text>`, `PGSSL=true`
4. Click Deploy. You get a public `https://...onrender.com` link that works on Chrome and phones. Free Render apps sleep after inactivity, so the first load can take about 50 seconds.
5. **Change mentor passwords now** (the defaults are in this README). With `DATABASE_URL` set in your terminal or `.env`:
   `npm run set-mentor-password -- aarav YourNewPassword` (repeat for priya, rohan, sneha, kabir, meera, imran)

Other hosts (Railway, Fly.io, a VPS) work the same way: set the same variables and run `npm start`.

## Default mentor logins (first start)
IDs: aarav, priya, rohan, sneha, kabir, meera, imran. Password: ID + `@123` (example `aarav@123`).

## Editing mentors
The mentor list is in two places that must match in order: `M` in `public/app.js` and `MENTORS` in `server.js`.

## Troubleshooting
- "DATABASE_URL is required" or startup failed: check the variable and that the database is reachable.
- SSL error or "no pg_hba.conf entry": set `PGSSL=true`.
- Login does not stick: open the site over https and make sure `NODE_ENV=production` is set.

## Deploy on Vercel (alternative to Render)
The project is Vercel-ready: `public/` is served as static files, and `api/index.js` runs the Express backend as a serverless function (`vercel.json` routes `/api/*` and `/health` to it).
1. Create a free Neon database. Use its **pooled** connection string (host contains `-pooler`).
2. Upload the project to a GitHub repository.
3. vercel.com > Add New > Project > import the repository. Leave Framework Preset as "Other" and the build settings empty.
4. Add environment variables before deploying: `DATABASE_URL`, `JWT_SECRET`, `NODE_ENV=production`, `PGSSL=true`.
5. Deploy. Your public link will look like `https://your-project.vercel.app`.
6. Change the mentor passwords with `npm run set-mentor-password` (see above).
Or with the CLI: `npm i -g vercel`, then run `vercel` and `vercel --prod` in this folder.
Vercel has no sleeping delay like Render's free tier, but serverless functions have a short cold start on the first request.
