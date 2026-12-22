# Drzayich Family Archive

Private family video library built with a Cloudflare Worker, private Cloudflare R2 bucket, and Supabase Auth/Postgres. The public frontend bundle contains no footage or credentials. Published video metadata is visible only to active family members. Drafts and upload controls are visible only to archive admins.

## Deployment gate

The existing `main` branch is served by GitHub Pages at `drzayich.com`. **Do not merge or point the domain at this Worker until the Supabase project, private R2 bucket, invitations, and one reviewed test video are verified.** A code deployment alone does not make the current public GitHub Pages site private. Never commit `.env`, `.dev.vars`, media, transcript files, or service role credentials.

## Set up Supabase

1. Create a project. In **Authentication → Providers → Email**, disable public signups. Set the site URL to `https://drzayich.com` and allow `https://drzayich.com` as a redirect URL. Keep email confirmation enabled. Configure an SMTP provider for family invitations and password resets.
2. Run [`supabase/schema.sql`](supabase/schema.sql) in the SQL editor. Copy the **project URL** and **publishable / anon key**. This key is safe for browser use because all tables have row level security. Never use the service role key in this app.
3. Invite the archive owner in **Authentication → Users → Invite user**. Find their user ID. In the SQL editor run, substituting the ID:

   ```sql
   insert into public.family_members (user_id, display_name) values ('OWNER_USER_UUID', 'Archive owner');
   insert into public.archive_admins (user_id) values ('OWNER_USER_UUID');
   ```

4. For each family member, use **Invite user** and add their user ID to `family_members`. Do not add them to `archive_admins` unless they should manage the archive. To revoke access, set `active = false` and revoke their Supabase Auth sessions.

## Set up Cloudflare

1. Create an R2 bucket named `drzayich-family-archive-private`. Leave public access and custom domains **off**. The Worker is the only path to R2 objects.
2. From this repository, run `npm ci` and set the following environment values for the build:

   ```sh
   export VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   export VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
   npm run build
   ```

3. Set Worker variables `SUPABASE_URL` and `SUPABASE_ANON_KEY` to those same public values. Configure the R2 binding in `wrangler.toml`, then run `npx wrangler deploy`. Keep the generated workers.dev URL private during the pilot. Configure the Cloudflare zone and route `drzayich.com/*` to this Worker only after the pilot passes. Remove the GitHub Pages custom domain or disable Pages for this repository as part of cutover. Check DNS and the route before announcing the site.
4. Test that an anonymous request to `/api/media/<video-id>` returns 401, and that an invited non-admin cannot call `/api/uploads/start` (403). Confirm R2 public access is disabled. Review Supabase Auth settings and policies after any configuration change.

The Worker checks each token with Supabase Auth and checks admin status through row level security. It sets a short lived, HttpOnly, Secure, SameSite cookie for native MP4 playback, and clears it on sign out. Browser uploads use 16 MiB R2 multipart chunks. Completed chunks are saved in this browser so the same local file can be selected to resume after an interruption. Avoid clearing browser storage until the upload finishes. Unfinished R2 multipart uploads should be cleaned up periodically in Cloudflare.

## One-video pilot

1. Use a family-approved MP4 with consent to store it. Invite only the archive owner and one test family member.
2. Sign in as admin, upload the file as a **draft**, and verify progress, a thumbnail, metadata editing, and playback seeking. Interrupt an upload once and select the same file to verify resume.
3. To add timestamped Whisper captions, run `python3 scripts/whisper.py reviewed.mp4 transcript.json` on a trusted computer with `ffmpeg` and `OPENAI_API_KEY`, then import the JSON in the admin editor. This sends extracted audio to OpenAI. Review the text for names and sensitive content before publishing. The app also accepts compatible timestamped JSON produced by a local Whisper installation.
4. Publish the video, sign in as the test family member, verify search including transcript text and playback, then sign out and verify playback returns 401. Only then proceed with the remaining videos and domain cutover.

## Local development

Copy `.env.example` to `.env.local` with the public Supabase values. Run `npm ci` then `npm run dev`. The full private API needs a Cloudflare Worker and R2 binding. Run `npm run check`, `npm run build`, and `npx wrangler deploy --dry-run` before deployment.
