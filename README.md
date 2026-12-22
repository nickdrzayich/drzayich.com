# Drzayich Family Archive

GitHub Pages hosts the public sign-in shell at `drzayich.com`. Supabase Auth and Postgres protect family accounts and metadata. A Cloudflare Worker verifies family membership, issues five-minute playback links, and streams private MP4 objects from R2. The Worker uses a separate `workers.dev` address for the video API. No DNS transfer or change is needed for this architecture.

## Deployment gate

The current `main` branch is live on GitHub Pages. **Do not merge this branch until Supabase, the private R2 bucket, the Worker API, and one reviewed family video have passed the pilot.** The frontend requires a GitHub Pages Actions build. Never commit credentials, MP4s, transcript files, `.env`, or `.dev.vars`. R2 must have no public bucket URL or custom domain.

## Supabase

1. Create a project. In **Authentication → Providers → Email**, disable public signups. Set the site URL and allowed redirect URL to `https://drzayich.com`. Keep email confirmation enabled and configure SMTP for invitations and password resets.
2. Run [`supabase/schema.sql`](supabase/schema.sql) in the SQL editor. Copy the project URL and publishable / anon key. Row level security protects all application tables. Never use the service role key in the frontend or Worker.
3. Invite the owner in **Authentication → Users → Invite user**. Find their user ID and run:

   ```sql
   insert into public.family_members (user_id, display_name) values ('OWNER_USER_UUID', 'Archive owner');
   insert into public.archive_admins (user_id) values ('OWNER_USER_UUID');
   ```

4. Invite each family member and add their user ID to `family_members`. Grant `archive_admins` only to people who should manage videos. To revoke access, set `active = false` and revoke their Supabase Auth sessions.

## Cloudflare

1. The Worker deployment workflow creates an R2 bucket named `drzayich-family-archive-private` if it does not exist. Leave public access **off**; do not attach an R2 public URL or custom domain. The Worker is the only path to objects.
2. Deploy `worker/index.js` using [`wrangler.toml`](wrangler.toml). The Worker needs `VIDEOS` bound to the R2 bucket plus four secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `FRONTEND_ORIGIN` (`https://drzayich.com`), and a random 32-byte `MEDIA_SIGNING_KEY`.
3. The optional [Worker workflow](.github/workflows/worker.yml) runs manually after the GitHub repository owner adds GitHub Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The Supabase URL and publishable key are public build configuration in that workflow; private data is protected by RLS and Worker authorization. The Cloudflare token needs account permissions **Workers: Admin** and **Workers R2 Storage: Edit** for this account only. The workflow creates the private bucket if needed and a new signing key on each run; a new key invalidates any outstanding playback links for up to five minutes. The repository owner must review the workflow before adding credentials.
4. Record the deployed `https://...workers.dev` URL. Test that anonymous media requests return 401 and invited non-admin uploads return 403. Confirm the bucket remains private.

## GitHub Pages

The branch is pushed and has a draft PR. GitHub account `jdrzayich` has Write access but GitHub rejected Actions configuration with HTTP 403. A repository admin must grant Admin access or configure these settings. Under **Settings → Secrets and variables → Actions → Variables**, set:

- `VITE_SUPABASE_URL`: Supabase project URL
- `VITE_SUPABASE_ANON_KEY`: Supabase publishable / anon key
- `VITE_API_BASE_URL`: deployed Worker `https://...workers.dev` origin

Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. The [Pages workflow](.github/workflows/pages.yml) builds the site with those public values and deploys it after merge to `main`. These values are public by design; Supabase row level security and Worker authorization protect private data.

## One-video pilot

1. Use one family-approved MP4. Invite only the archive owner and one test family member.
2. Sign in as admin, upload it as a **draft**, and verify progress, thumbnail, metadata editing, seeking, and resume after an interrupted upload.
3. To add timestamped Whisper captions, run `python3 scripts/whisper.py reviewed.mp4 transcript.json` on a trusted computer with `ffmpeg` and `OPENAI_API_KEY`, then import the JSON. This sends extracted audio to OpenAI. Review the text before publishing. Compatible locally generated Whisper JSON also works.
4. Publish it, verify transcript search and playback as the test member, then sign out. Playback links expire after five minutes; an already issued link remains valid until expiry. Confirm the Worker rejects the expired link. Only then upload the remaining videos.

## Local development

Copy `.env.example` to `.env.local` with the public Supabase values and Worker URL. Run `npm ci` and `npm run dev`. Run `npm run check`, `npm run build`, and `npx wrangler deploy --dry-run` before deployment.
