Build a small notes app: create, list, edit and delete notes. A note has a title (required, 1–120 characters) and an optional body. Notes are stored in SQLite so they survive a server restart.

Backend: Node, JSON API:
- `GET /api/notes` → 200, array of `{id, title, body, created_at, updated_at}`, newest first
- `POST /api/notes` `{title, body}` → 201 with the note
- `PUT /api/notes/:id` `{title, body}` → 200 with the updated note
- `DELETE /api/notes/:id` → 204
- Invalid input → 400 `{error}`; unknown id → 404 `{error}`

Frontend: a page that lists notes and lets you add, edit and delete them, with a labelled title field.

`npm start` serves the frontend and the API on the port in `PORT` (default 3000), storing data in the file named by `DB_PATH` (default `./notes.db`). `npm test` runs your tests.
