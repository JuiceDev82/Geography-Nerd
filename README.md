# Geography Nerd

## Deploy publicly with Cloudflare

The recommended public setup uses GitHub as the code repository and Cloudflare Pages to host the game, with a Cloudflare D1 database for the shared leaderboard. The Pages Function in `functions/api/scores.js` replaces the Python scoreboard API on the public site; GitHub Pages cannot run that API.

1. Create a public GitHub repository named `Geography-Nerd`, then push this project to its `main` branch.
2. In the Cloudflare dashboard, create a **Pages** project using **Workers & Pages > Create application > Pages > Connect to Git**. Select the repository, leave the build command empty, and set the build output directory to `.`. Do not create a Workers application or set a `npx wrangler deploy` deployment command; this repository uses Pages Functions.
3. Create a D1 database named `geography-nerd-scores`.
4. From the project folder, apply both SQL files in order before deploying:

   ```powershell
   npx wrangler d1 execute geography-nerd-scores --remote --file=./migrations/0001_create_scores.sql
   npx wrangler d1 execute geography-nerd-scores --remote --file=./migrations/0002_unique_score_submissions.sql
   ```

   Wrangler will ask you to log in to Cloudflare if needed. Alternatively, run the SQL files in the D1 dashboard's SQL console, in the same order. For an existing installation that already has the first schema, apply only `0002_unique_score_submissions.sql` before deploying this update.
5. In the Pages project's **Settings > Bindings**, add a D1 database binding with variable name `DB` and select `geography-nerd-scores`. Redeploy the project so the Function can use the binding.

The site URL and API are then served by the same Cloudflare Pages project. Deployments from GitHub update the static game and the API together. The local `scores.json` file is excluded from Git using `.gitignore`; Cloudflare uses the D1 database for hosted scores. Preview deployments need their own D1 binding if you want to test score saving there.

Leaderboard submissions are public and have no accounts or authentication; do not use it to store private information. The API validates submissions, but a public scoreboard can still receive unwanted entries. The free Cloudflare quotas are subject to change.

## Run on your home network

Install Python 3 if it is not already available. From PowerShell, start the app server:

```powershell
cd "C:\Users\pietr\OneDrive\Code\Geography Nerd"
python server.py
```

Open `http://localhost:8000` on the computer running the server. To play from a phone or another computer, connect it to the same Wi-Fi network and open `http://<computer-ip-address>:8000`. Find the computer's Wi-Fi IPv4 address with `ipconfig`. If Windows Firewall prompts you, allow Python on **Private networks** only.

Keep the server window open while people are playing. Press `Ctrl+C` in that window to stop the server.

## Shared scoreboard

When using the local Python server, scores are saved in `scores.json` beside the app. On the Cloudflare deployment, scores are saved in D1 instead. Each game mode has its own top-10 leaderboard, ordered by percentage correct, then correct answers, fewer incorrect guesses, and shorter time. Each record includes the correct and incorrect counts and elapsed time.

The selected mode's top-10 leaderboard appears on the starting screen and results screen. Each game creates a unique play ID, and the API stores at most one submitted score for that ID. Repeated submissions for the same play are rejected. Leaderboard names and scores are visible to anyone who can access the app. The local Python server is intended for a trusted private network; it does not provide accounts or authentication.

To erase all leaderboard entries and recreate the current `scores` table, run `migrations/reset_scores.sql` in the D1 SQL console. This drops the existing `scores` table before recreating it; all scores in that table will be permanently deleted.

### Cloudflare deployment troubleshooting

If the build log runs `npx wrangler deploy` and reports that it found both a `functions` directory and static files at the root, the repository is being deployed as a Worker instead of a Pages project. Create a Pages project as described above; Pages automatically deploys the root static files and the `functions/api/scores.js` endpoint together.
