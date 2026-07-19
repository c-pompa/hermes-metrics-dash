# X Post Reviewer Operations

## Source of truth

- The canonical database is `data/x_posts.sqlite`.
- Override it only with `X_POST_REVIEWER_DB_PATH`; relative overrides resolve from this project root.
- Categories and keep/remove decisions come from `config/categories.json`.

## Required preflight (do this first)

Before building importers, mock data, or claiming posts are missing, run:

```bash
cd ~/.hermes/hermes-agent/x-post-reviewer && python -m src.pipeline stats
```

Rules:
- Do **not** invent a parallel database or scaffold "while waiting for archive" until `stats` succeeds.
- Do **not** claim that no posts were saved unless this command succeeds against the canonical database.
- A file search, directory listing, or prior chat summary is not sufficient evidence.
- Treat existing `data/x_posts.sqlite` rows as the current source of truth, even if the count is small.

## Review workflow

Display unreviewed posts:

```bash
python -m src.pipeline review --limit 20
```

Filter by a configured group when needed:

```bash
python -m src.pipeline review --limit 20 --group <group-id>
```

Use `session_search` for prior task history and `honcho_search` for semantic memory. The built-in `memory` tool is write-only and must not be used to retrieve earlier work.

The intended full account retrieval is not complete merely because the database contains smoke-test or sample records. Report exact counts from `stats`.
