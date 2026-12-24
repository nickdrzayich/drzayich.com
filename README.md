# Drzayich Family Archive

GitHub Pages hosts the public sign-in shell at `drzayich.com`. Supabase Auth and Postgres protect family accounts and metadata. A Cloudflare Worker verifies family membership, issues five-minute playback links, and streams private MP4 objects from R2. The Worker uses a separate `workers.dev` address for the video API. No DNS transfer or change is needed for this architecture.

## Deployment gate

Publish the empty, invite-only site before the one-video pilot. **Do not upload the rest of the family videos until one reviewed video has passed the pilot.** Never commit credentials, MP4s, transcript files, `.env`, or `.dev.vars`. R2 must have no public bucket URL or custom domain.

## Supabase

1. Create a project. In **Authentication → Providers → Email**, disable public signups. Set the site URL and allowed redirect URL to `https://drzayich.com`. Keep email confirmation enabled and configure SMTP for invitations and password resets.
2. Run [`supabase/schema.sql`](supabase/schema.sql) in the SQL editor. Copy the project URL and publishable / anon key. Row level security protects all application tables. Never use the service role key in the frontend or Worker.
3. Invite the owner in **Authentication → Users → Invite user**. Find their user ID and run:

   ```sql
   insert into public.family_members (user_id, display_name) values ('OWNER_USER_UUID', 'Archive owner');
   insert into public.archive_admins (user_id) values ('OWNER_USER_UUID');
   ```

4. Invite each family member and add their user ID to `family_members`. Every active family member can upload a private draft and edit their own draft; only an archive admin can publish videos or edit anyone's publication status. Grant `archive_admins` only to people who should manage the library. To revoke access, set `active = false` and revoke their Supabase Auth sessions.

### Temporary public viewing window

[`supabase/public_window.sql`](supabase/public_window.sql) installs public read functions without opening the archive. The functions return published videos only, and return nothing when the window is closed. The Worker also checks the same deadline before serving published photos or issuing a short playback ticket. Drafts, membership records, administrative controls, and uploads remain restricted. Tickets issued to public viewers expire by the window deadline. The R2 bucket stays private. Published footage can be copied while public viewing is open; expiry cannot undo copies.

To open a 48-hour window, deploy the frontend and Worker with `PUBLIC_ACCESS_ENABLED = "1"`, apply the SQL file, verify anonymous reads still fail, then execute the commented `insert` at the bottom of the SQL file. Check the resulting `ends_at` and verify published playback works anonymously, while drafts and uploads remain restricted. The database deadline closes access automatically. Delete the singleton row to close early.

## Cloudflare

1. The Worker deployment workflow creates an R2 bucket named `drzayich-family-archive-private` if it does not exist. Leave public access **off**; do not attach an R2 public URL or custom domain. The Worker is the only path to objects.
2. Deploy `worker/index.js` using [`wrangler.toml`](wrangler.toml). The Worker needs `VIDEOS` bound to the R2 bucket plus four secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `FRONTEND_ORIGIN` (`https://drzayich.com`), and a random 32-byte `MEDIA_SIGNING_KEY`.
3. The optional [Worker workflow](.github/workflows/worker.yml) runs manually after the GitHub repository owner adds GitHub Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The Supabase URL and publishable key are public build configuration in that workflow; private data is protected by RLS and Worker authorization. The Cloudflare token needs account permissions **Workers: Admin** and **Workers R2 Storage: Edit** for this account only. The workflow creates the private bucket if needed and a new signing key on each run; a new key invalidates any outstanding playback links for up to five minutes. The repository owner must review the workflow before adding credentials.
4. Record the deployed `https://...workers.dev` URL. Test that anonymous media requests return 401 and invited non-admin uploads return 403. Confirm the bucket remains private.

## GitHub Pages

The branch is pushed and has a draft PR. The [Pages workflow](.github/workflows/pages.yml) reads the public Supabase and Worker addresses from [`.env.production`](.env.production). These values are public by design; Supabase row level security and Worker authorization protect private data. The repository owner must set **Settings → Pages → Build and deployment → Source** to **GitHub Actions** before merging the PR. The workflow then builds and deploys the site on `main`.

## One-video pilot

1. Use one family-approved MP4. Invite only the archive owner and one test family member.
2. Sign in as admin, upload it as a **draft**, and verify progress, thumbnail, metadata editing, seeking, and resume after an interrupted upload.
3. For uploads from other relatives, an admin can choose **Download MP4 for local transcription** in **Manage videos**. Run a local Whisper app on the admin's trusted computer and export timestamped SRT, VTT, or Whisper JSON. In **Manage videos → Edit**, select that file under **Local Whisper transcript** and save the draft. Other family members do not need Whisper installed. Audio stays on the admin's computer. Review the text before publishing. The optional `scripts/whisper.py` uses the OpenAI API instead and sends extracted audio to OpenAI; do not use it without explicit permission for that video.
4. Publish it, search for a spoken phrase as the test member, and use **Play clip** to hear the matching timestamped excerpt. **Watch full video from here** continues past the excerpt. Then sign out. Playback links expire after five minutes; an already issued link remains valid until expiry. Confirm the Worker rejects the expired link. Only then upload the remaining videos.

## Finding videos by context

When uploading or editing a video, enter the recording date when known, main event or activity, and confirmed places. If only the year is known, put it in the title and leave the exact date blank; the year filter recognizes years in titles. Describe visible events in **What happens in this video?** (for example, basketball, Christmas dinner, or a birthday cake). The library can filter by year, event or activity, and place, and can combine metadata words in search (for example, `basketball 1998`). Whisper transcribes speech; it cannot identify silent visual activities. Searchable spoken-word clips require a timestamped transcript. Context fields currently describe the whole video, not individual time ranges.

### Private visual scene indexing on a Mac

For activity clips, `scripts/visual_index.py` samples one frame every 30 seconds and sends it only to Ollama at `127.0.0.1` on the same computer. It writes a timestamped JSON scene index. It does not upload video, frames, or audio to an online AI service. Model labels are suggestions and must be reviewed before importing; sparse sampling can miss short events or give approximate boundaries. It does not identify people or exact locations.

On the archive owner's M1 Pro Mac, install ffmpeg and Ollama from their official sources, then download a local vision model with `ollama pull qwen2.5vl:3b`. Run `python3 scripts/visual_index.py "/path/to/original.mp4" "/path/to/private-scenes.json"` from a copy of this repository. The script can resume after interruption using the same output path. Review and correct the JSON on the Mac. Then use **Manage videos → Edit → Reviewed local visual scene index (JSON)** to import it. A matched scene will appear as **Visual scene → Play clip**, with the existing private R2 playback protection. Do not place the JSON in the public GitHub repository or a public folder.

### Private face matching pilot on a Mac

Face matching is an admin-reviewed local workflow. No face reference photos, face embeddings, or sampled frames go to the website. Only names and approved time ranges are imported into the private `visual_segments` field, so the existing family permissions and clip playback apply. Matches can be wrong, especially in VHS footage of children; approve each candidate before importing it.

Put single-person reference photos in folders named for the people, for example `~/Desktop/Face References/Nick/` and `~/Desktop/Face References/Zac/`. Use photos from the same era as the video. The pictures pasted into chat are not automatically files on the Mac; use the original image files or save local copies. Keep this folder and the review output **outside the GitHub repository**.

On macOS 13 or newer with Python 3, ffmpeg, and the original MP4:

```sh
python3 -m venv "$HOME/.drzayich-face-venv"
"$HOME/.drzayich-face-venv/bin/python" -m pip install opencv-contrib-python-headless==4.12.0.88
"$HOME/.drzayich-face-venv/bin/python" scripts/face_index.py "/path/to/DVD-4.mp4" "$HOME/Desktop/Face References" "$HOME/Desktop/DVD-4-face-review"
```

The first run downloads two checksum-verified models from a pinned OpenCV Zoo revision. Video frames and reference photos stay on the Mac. The script scans one frame every 10 seconds by default and resumes interrupted scans in the same output folder. Open `~/Desktop/DVD-4-face-review/review.html`, check only correct matches, and click **Download approved matches JSON**. In the family archive, go to **Manage archive → Edit** for DVD #4, choose that downloaded JSON under **Approved local face matches**, and save. This replaces previous face matches for that DVD but preserves its activity scenes and transcript. Search a person's name to see private, playable moments. Sampled time ranges are approximate and may miss brief appearances.

For MP4s already on the Mac, run the batch helper with the same Python environment. It scans MP4s under the video folder and creates a separate private `review.html` for each. Use `--dry-run` first to check the file list. Keep the output outside the repository, and review and import each DVD's JSON separately. If interrupted, run the same command again; completed frames resume. Adding or changing reference photos starts a new set of review folders so previous results remain available.

```sh
"$HOME/.drzayich-face-venv/bin/python" scripts/face_index_batch.py "$HOME/Desktop/Movie/Family Videos" "$HOME/Desktop/Movie/Family Videos/Facial Recognition" "$HOME/Desktop/Family Face Reviews" --dry-run
"$HOME/.drzayich-face-venv/bin/python" scripts/face_index_batch.py "$HOME/Desktop/Movie/Family Videos" "$HOME/Desktop/Movie/Family Videos/Facial Recognition" "$HOME/Desktop/Family Face Reviews"
```

## Local development

Copy `.env.example` to `.env.local` with the public Supabase values and Worker URL. Run `npm ci` and `npm run dev`. Run `npm run check`, `npm run build`, and `npx wrangler deploy --dry-run` before deployment.
