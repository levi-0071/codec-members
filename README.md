# Codec Leaderboard
Dashboard with a leaderboard (sort by problems solved or rating, per platform) and a click-through heatmap per member.

## Run locally (Node 18+)
    node scripts/fetch-data.mjs      # pulls data into docs/data.json (takes ~1-2 min)
    python3 -m http.server -d docs   # open http://localhost:8000

## Host free on GitHub Pages (works on your phone)
Push this folder to a repo -> Settings > Pages > deploy from branch `main`, folder `/docs`.
The included workflow refreshes data.json every 6 hours (Actions tab > "Run workflow" to refresh now).

## Edit members
Change `members.json` (handles only, not full URLs).
