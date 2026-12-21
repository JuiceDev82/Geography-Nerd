const VALID_MODES = new Set(["countries", "flags", "birds", "maps", "animals"]);
const MAX_NAME_LENGTH = 24;
const MAX_COUNTRIES = 196;
const MAX_ELAPSED_SECONDS = 31536000;
const MAX_REQUEST_SIZE = 4096;
const PLAY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonResponse(payload, status = 200) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

function errorResponse(message, status) {
  return jsonResponse({ error: message }, status);
}

function getDatabase(env) {
  if (!env.DB) throw new Error("The D1 database binding named DB is not configured.");
  return env.DB;
}

export async function onRequestGet({ request, env }) {
  const mode = new URL(request.url).searchParams.get("mode");
  if (!VALID_MODES.has(mode)) return errorResponse("Choose a valid game mode.", 400);

  try {
    const result = await getDatabase(env)
      .prepare(`
        SELECT name, mode, correct, total, incorrect,
               elapsedSeconds, createdAt
        FROM scores
        WHERE mode = ?
        ORDER BY CAST(correct AS REAL) / total DESC,
                 correct DESC,
                 incorrect ASC,
                 CASE WHEN elapsedSeconds IS NULL THEN 1 ELSE 0 END ASC,
                 elapsedSeconds ASC,
                 createdAt ASC
        LIMIT 10
      `)
      .bind(mode)
      .all();
    return jsonResponse({ scores: result.results });
  } catch (error) {
    console.error("Could not read the scoreboard:", error);
    return errorResponse("Could not read the scoreboard. Check the Pages Function logs.", 500);
  }
}

export async function onRequestPost({ request, env }) {
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_SIZE) {
    return errorResponse("Score submission is too large.", 413);
  }

  let rawBody = "";
  try {
    const reader = request.body?.getReader();
    if (reader) {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let bodySize = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bodySize += value.byteLength;
        if (bodySize > MAX_REQUEST_SIZE) {
          await reader.cancel();
          return errorResponse("Score submission is too large.", 413);
        }
        rawBody += decoder.decode(value, { stream: true });
      }
      rawBody += decoder.decode();
    }
  } catch (error) {
    return errorResponse("Score submission must be valid UTF-8.", 400);
  }

  let submission;
  try {
    submission = JSON.parse(rawBody);
  } catch (error) {
    return errorResponse("Score submission must be valid JSON.", 400);
  }
  if (!submission || typeof submission !== "object" || Array.isArray(submission)) {
    return errorResponse("Score submission must be a JSON object.", 400);
  }

  const { name: submittedName, mode, correct, total, incorrect, elapsedSeconds } = submission;
  const submittedPlayId = submission.playId;
  if (typeof submittedPlayId !== "string" || !PLAY_ID_PATTERN.test(submittedPlayId)) {
    return errorResponse("Invalid play identifier.", 400);
  }
  const playId = submittedPlayId.toLowerCase();
  if (typeof submittedName !== "string") {
    return errorResponse("Enter a display name.", 400);
  }
  const name = submittedName.trim();
  if (
    !name ||
    [...name].length > MAX_NAME_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(name)
  ) {
    return errorResponse("Display names must be 1 to 24 characters without control characters.", 400);
  }
  if (typeof mode !== "string" || !VALID_MODES.has(mode)) {
    return errorResponse("Choose a valid game mode.", 400);
  }
  if (
    !Number.isSafeInteger(correct) ||
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(incorrect) ||
    !Number.isSafeInteger(elapsedSeconds) ||
    total < 1 ||
    total > MAX_COUNTRIES ||
    correct < 0 ||
    correct > total ||
    incorrect < 0 ||
    incorrect > 1000000 ||
    elapsedSeconds < 0 ||
    elapsedSeconds > MAX_ELAPSED_SECONDS
  ) {
    return errorResponse("Score values are outside the allowed range.", 400);
  }

  const score = {
    name,
    mode,
    correct,
    total,
    incorrect,
    elapsedSeconds,
    playId,
    createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z")
  };

  try {
    const result = await getDatabase(env)
      .prepare(`
        INSERT INTO scores (name, mode, correct, total, incorrect, elapsedSeconds, playId, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(playId) DO NOTHING
      `)
      .bind(
        score.name,
        score.mode,
        score.correct,
        score.total,
        score.incorrect,
        score.elapsedSeconds,
        score.playId,
        score.createdAt
      )
      .run();
    if (result.meta.changes === 0) {
      return errorResponse("A score has already been submitted for this play.", 409);
    }
    return jsonResponse({ score }, 201);
  } catch (error) {
    console.error("Could not save the score:", error);
    return errorResponse("Could not save the score. Check the Pages Function logs.", 500);
  }
}
