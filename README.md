# Revision Map

A React workspace for organizing revision topics and previous questions. Vite runs and builds the frontend. Supabase handles sign-in and persistence.

## Run locally

1. Install Node.js 20.19+ or 22.12+.
2. Run `npm install` and `npm run dev`.
3. Open the URL printed by Vite.

Without Supabase configuration, the app opens with editable Python and Node.js examples and keeps changes in the current browser.

## Connect Supabase

1. Create or select a Supabase project and run `schema.sql` once in its SQL Editor.
2. Copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the project. Use a browser publishable key, or the legacy anon key.
3. In Supabase Auth URL Configuration, set the Site URL and allow the frontend origin as a redirect URL, typically `http://localhost:5173`. Keep email authentication enabled.
4. Restart Vite and sign in by email. Supabase accounts start with an empty workspace. Browser demo entries stay in the browser.

Use `npm run build` to produce `dist/`.

If you applied an earlier version of the schema, run `topic-edit-migration.sql` once to add the database guard against circular branches.

## Use the app

Create a workspace with **New tab**. Select **Edit map** to add a root topic with **+ Topic** or add a child with the plus on a node. Use the Edit button on a node in edit mode to rename it, choose a new parent for the whole branch, or delete the branch after confirmation. Select **Done editing** to return to revision. The workspace is the root of a left-to-right mind map. Drag empty canvas space or scroll to explore larger branches. Use the zoom buttons to change the scale. Each workspace opens with only its top-level topics visible. Click a circular child count to reveal the next level or collapse that branch. Select any topic name to open its drawer, including parent topics. The workspace root has no drawer. Use **Edit notes** to write Markdown. In **Questionnaire**, add a prompt and an optional Markdown answer. The current topic is selected as a tag by default, and you can select other topics across workspaces. An answer stays collapsed until you reveal it.
