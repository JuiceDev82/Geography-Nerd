(() => {
  const GAME_SECONDS = 10 * 60;
  const MAX_TYPE_ATTEMPTS = 3;
  const MODE_NAMES = {
    countries: "Name countries",
    flags: "Flags",
    birds: "National birds",
    maps: "Map outlines",
    animals: "National animals"
  };
  const normalize = (value) => value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  function createPlayId() {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  const shuffle = (items) => {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    return shuffled;
  };

  const countryByAnswer = new Map();
  const countryByName = new Map();
  window.COUNTRIES.forEach((country) => {
    countryByName.set(country.name, country);
    [country.name, ...(country.aliases || [])].forEach((answer) => {
      countryByAnswer.set(normalize(answer), country);
    });
  });
  const outlineNameFixes = new Map([
    ["C?te d'Ivoire", "C\u00f4te d'Ivoire"],
    ["T?rkiye", "T\u00fcrkiye"]
  ]);
  const outlineHighlightOwners = new Map([["Greenland", "Denmark"]]);
  const outlinesByCountry = new Map(Object.entries(window.COUNTRY_ASSETS.outlines).map(([name, path]) => [
    outlineNameFixes.get(name) || name,
    path
  ]));

  const elements = {
    setup: document.querySelector("#setup-panel"),
    game: document.querySelector("#game-panel"),
    result: document.querySelector("#result-panel"),
    start: document.querySelector("#start-button"),
    reset: document.querySelector("#reset-button"),
    playAgain: document.querySelector("#play-again-button"),
    subtitle: document.querySelector("#card-subtitle"),
    modeOptions: [...document.querySelectorAll(".mode-option")],
    styleOptions: [...document.querySelectorAll(".style-option")],
    styleHint: document.querySelector("#setup-hint"),
    stylePanel: document.querySelector("#answer-style"),
    timerEnabled: document.querySelector("#timer-enabled"),
    photoCredit: document.querySelector("#photo-credit"),
    form: document.querySelector("#guess-form"),
    input: document.querySelector("#guess-input"),
    feedback: document.querySelector("#feedback"),
    score: document.querySelector("#score"),
    incorrectScore: document.querySelector("#incorrect-score"),
    timerLabel: document.querySelector("#timer-label"),
    scoreLabel: document.querySelector("#score-label"),
    scoreTotal: document.querySelector("#score-total"),
    timer: document.querySelector("#timer"),
    timerBlock: document.querySelector("#timer-block"),
    endRound: document.querySelector("#end-round-button"),
    progress: document.querySelector("#progress-track"),
    progressFill: document.querySelector("#progress-fill"),
    answerCount: document.querySelector("#answer-count"),
    answers: document.querySelector("#answer-list"),
    namedMap: document.querySelector("#named-map"),
    namedMapCount: document.querySelector("#named-map-count"),
    worldMap: document.querySelector("#named-world-map"),
    questionPanel: document.querySelector("#question-panel"),
    questionKicker: document.querySelector("#question-kicker"),
    questionPrompt: document.querySelector("#question-prompt"),
    questionText: document.querySelector("#question-text"),
    choiceList: document.querySelector("#choice-list"),
    next: document.querySelector("#next-button"),
    answerHint: document.querySelector("#answer-hint"),
    finalScore: document.querySelector("#final-score"),
    finalCorrect: document.querySelector("#final-correct"),
    finalIncorrect: document.querySelector("#final-incorrect"),
    finalAccuracy: document.querySelector("#final-accuracy"),
    finalElapsed: document.querySelector("#final-elapsed"),
    resultCopy: document.querySelector("#result-copy"),
    resultKicker: document.querySelector("#result-kicker"),
    resultHeading: document.querySelector("#result-panel > h3"),
    scoreForm: document.querySelector("#score-entry"),
    scoreName: document.querySelector("#score-name"),
    scoreSubmit: document.querySelector("#score-submit"),
    scoreStatus: document.querySelector("#score-status"),
    homeLeaderboard: {
      title: document.querySelector("#home-leaderboard-title"),
      status: document.querySelector("#home-leaderboard-status"),
      list: document.querySelector("#home-leaderboard-list"),
      requestId: 0
    },
    resultLeaderboard: {
      title: document.querySelector("#leaderboard-title"),
      status: document.querySelector("#leaderboard-status"),
      list: document.querySelector("#leaderboard-list"),
      requestId: 0
    },
    missedCount: document.querySelector("#missed-count"),
    missedTitle: document.querySelector("#missed-title"),
    missed: document.querySelector("#missed-list")
  };

  let mode = "countries";
  let answerStyle = "choice";
  let targets = [];
  let questionIndex = 0;
  let question = null;
  let secondsLeft = GAME_SECONDS;
  let elapsedSeconds = 0;
  let playId = null;
  let roundStartedAt = 0;
  let timerEnabled = true;
  let timerId = null;
  let advanceTimerId = null;
  let incorrectAttempts = 0;
  let incorrectGuesses = 0;
  let namedMapBuilt = false;
  let finished = false;
  let scoreSaving = false;
  let scoreSaved = false;
  let answerAudioContext = null;
  const found = new Set();
  const incorrectlyAnswered = new Set();

  function showFeedback(message, kind) {
    elements.feedback.textContent = message;
    elements.feedback.className = `feedback${kind ? ` feedback-${kind}` : ""}`;
  }

  function setHeadingText(heading, text) {
    heading.firstChild.nodeValue = text;
  }

  function updateScore() {
    const total = targets.length;
    elements.score.textContent = found.size;
    elements.incorrectScore.textContent = incorrectGuesses;
    elements.scoreTotal.textContent = total;
    elements.answerCount.textContent = `(${found.size})`;
    elements.progress.setAttribute("aria-label", mode === "countries" ? "Countries named" : `${MODE_NAMES[mode]} answers correct`);
    elements.progress.setAttribute("aria-valuemax", total);
    elements.progress.setAttribute("aria-valuenow", found.size);
    elements.progressFill.style.width = `${total ? (found.size / total) * 100 : 0}%`;
    updateNamedMap();
  }

  function playAnswerSound(isCorrect) {
    const AudioContextConstructor = window.AudioContext;
    if (!AudioContextConstructor) return;
    try {
      if (!answerAudioContext) answerAudioContext = new AudioContextConstructor();

      const context = answerAudioContext;
      if (context.state === "suspended") {
        context.resume().catch((error) => console.error("Could not resume answer audio.", error));
      }

      const oscillator = context.createOscillator();
      const volume = context.createGain();
      const now = context.currentTime;
      const duration = isCorrect ? 0.28 : 0.22;

      oscillator.type = isCorrect ? "sine" : "triangle";
      oscillator.frequency.setValueAtTime(isCorrect ? 660 : 150, now);
      if (isCorrect) {
        oscillator.frequency.setValueAtTime(880, now + 0.1);
      } else {
        oscillator.frequency.exponentialRampToValueAtTime(55, now + duration);
      }

      volume.gain.setValueAtTime(0.0001, now);
      volume.gain.exponentialRampToValueAtTime(isCorrect ? 0.12 : 0.18, now + 0.01);
      volume.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      oscillator.connect(volume);
      volume.connect(context.destination);
      oscillator.addEventListener("ended", () => {
        oscillator.disconnect();
        volume.disconnect();
      }, { once: true });
      oscillator.start(now);
      oscillator.stop(now + duration);
    } catch (error) {
      console.error("Could not play answer sound.", error);
    }
  }

  function recordIncorrectGuess() {
    incorrectGuesses += 1;
    elements.incorrectScore.textContent = incorrectGuesses;
    playAnswerSound(false);
  }

  function formatTime(totalSeconds) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function formatElapsedTime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    return hours
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
      : `${minutes}:${String(remainder).padStart(2, "0")}`;
  }

  function updateTimer() {
    if (!roundStartedAt) return;
    elapsedSeconds = Math.floor((Date.now() - roundStartedAt) / 1000);
    if (!timerEnabled) {
      elements.timer.textContent = formatElapsedTime(elapsedSeconds);
      elements.timerBlock.classList.remove("timer-warning");
      return;
    }

    secondsLeft = Math.max(GAME_SECONDS - elapsedSeconds, 0);
    elements.timer.textContent = formatTime(secondsLeft);
    elements.timerBlock.classList.toggle("timer-warning", secondsLeft <= 60);
    if (secondsLeft <= 0) endGame();
  }

  function getTargets() {
    if (mode === "countries" || mode === "flags") return [...window.COUNTRIES];
    if (mode === "birds") {
      return window.NATIONAL_BIRDS.map((fact) => ({
        ...countryByName.get(fact.country),
        clue: fact.bird,
        status: fact.status,
        image: window.BIRD_IMAGES[fact.bird]
      }));
    }
    if (mode === "animals") {
      return window.NATIONAL_ANIMALS.map((fact) => {
        const imageName = fact.animal === "Carabao" ? "Water buffalo" : fact.animal;
        return {
          ...countryByName.get(fact.country),
          clue: fact.animal,
          status: fact.status,
          image: window.ANIMAL_IMAGES[imageName] || window.BIRD_IMAGES[fact.animal]
        };
      });
    }
    return [...outlinesByCountry.keys()]
      .map((name) => countryByName.get(name))
      .filter(Boolean);
  }

  function getOutlineViewBox(pathData) {
    const coordinatePattern = /[ML](-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let match;

    while ((match = coordinatePattern.exec(pathData)) !== null) {
      const x = Number(match[1]);
      const y = Number(match[2]);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }

    if (!Number.isFinite(minX)) return "0 0 420 240";

    const width = Math.max(maxX - minX, 0.1);
    const height = Math.max(maxY - minY, 0.1);
    const padding = Math.max(width, height) * 0.06;
    return `${minX - padding} ${minY - padding} ${width + padding * 2} ${height + padding * 2}`;
  }

  function renderPrompt() {
    const target = question;
    elements.questionPrompt.replaceChildren();
    const hasPhoto = mode === "birds" || mode === "animals";
    elements.questionPrompt.classList.toggle("photo-prompt", hasPhoto);
    elements.photoCredit.hidden = !hasPhoto;
    elements.questionKicker.textContent = mode === "flags"
      ? "FLAG"
      : mode === "birds"
        ? target.status === "common" ? "COMMON BIRD" : "NATIONAL BIRD"
        : mode === "animals"
          ? target.status === "representative" ? "REPRESENTATIVE WILDLIFE" : "NATIONAL ANIMAL / SYMBOL"
          : "COUNTRY OUTLINE";

    if (mode === "flags") {
      const code = window.COUNTRY_ASSETS.flags[target.name];
      const flag = document.createElement("img");
      flag.className = "question-flag-image";
      flag.alt = "Country flag";
      flag.src = `flags/${code}.svg`;
      flag.draggable = false;
      elements.questionPrompt.append(flag);
      elements.questionText.textContent = "Which country does this flag belong to?";
    } else if (mode === "maps") {
      const outline = outlinesByCountry.get(target.name);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      svg.setAttribute("viewBox", getOutlineViewBox(outline));
      svg.setAttribute("class", "question-map");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "Outline of a country");
      path.setAttribute("d", outline);
      svg.append(path);
      elements.questionPrompt.append(svg);
      elements.questionText.textContent = "Which country is outlined?";
    } else {
      if (hasPhoto) {
        const image = document.createElement("img");
        image.className = "question-photo-image";
        image.src = target.image.src;
        image.alt = `Photograph of ${target.clue}`;
        image.draggable = false;
        elements.questionPrompt.append(image);
        const credit = document.createElement("a");
        credit.href = target.image.source;
        credit.target = "_blank";
        credit.rel = "noreferrer";
        credit.textContent = `Photo: ${target.image.credit} · ${target.image.license}`;
        elements.photoCredit.replaceChildren(credit);
      }
      const clue = document.createElement("span");
      clue.className = "question-fact";
      clue.textContent = target.clue;
      elements.questionPrompt.append(clue);
      elements.questionText.textContent = mode === "birds"
        ? target.status === "common"
          ? "Which country is this bird common in?"
          : "Which country is associated with this national bird?"
        : target.status === "representative"
          ? "Which country is associated with this representative wildlife?"
          : "Which country is associated with this symbol?";
    }

    if (answerStyle === "choice") {
      renderChoices(target);
    } else {
      elements.choiceList.hidden = true;
      elements.form.hidden = false;
      elements.input.disabled = false;
      elements.input.focus();
    }
  }

  function renderChoices(target) {
    const distractors = shuffle(window.COUNTRIES.filter((country) => country.name !== target.name)).slice(0, 3);
    const choices = shuffle([target, ...distractors]);
    elements.choiceList.replaceChildren();
    choices.forEach((country) => {
      const button = document.createElement("button");
      button.className = "choice-button";
      button.type = "button";
      button.textContent = country.name;
      button.addEventListener("click", () => selectChoice(button, country));
      elements.choiceList.append(button);
    });
    elements.choiceList.hidden = false;
    elements.form.hidden = true;
  }

  function renderQuestion() {
    if (questionIndex >= targets.length) {
      endGame();
      return;
    }
    question = targets[questionIndex];
    incorrectAttempts = 0;
    elements.questionPanel.hidden = false;
    elements.next.hidden = true;
    elements.input.value = "";
    elements.input.disabled = false;
    elements.form.hidden = answerStyle === "choice";
    elements.choiceList.hidden = true;
    renderPrompt();
    showFeedback(`Question ${questionIndex + 1} of ${targets.length}`);
  }

  function scheduleQuestionAdvance() {
    clearTimeout(advanceTimerId);
    advanceTimerId = window.setTimeout(() => {
      advanceTimerId = null;
      questionIndex += 1;
      renderQuestion();
    }, 2000);
  }

  function correctAnswer(country) {
    if (finished || found.has(country.name)) return;
    playAnswerSound(true);
    found.add(country.name);
    const chip = document.createElement("span");
    chip.className = "answer-chip";
    chip.textContent = country.name;
    elements.answers.append(chip);
    updateScore();
    showFeedback(`Correct — ${country.name}! Next question in a moment.`, "success");

    if (mode === "countries") {
      if (found.size === targets.length) endGame();
      return;
    }

    elements.input.disabled = true;
    elements.choiceList.querySelectorAll("button").forEach((button) => {
      button.disabled = true;
      if (button.textContent === country.name) button.classList.add("correct");
    });
    elements.next.hidden = false;
    scheduleQuestionAdvance();
  }

  function selectChoice(button, country) {
    if (!question || finished) return;
    if (country.name === question.name) {
      correctAnswer(question);
      return;
    }
    incorrectlyAnswered.add(question.name);
    recordIncorrectGuess();
    button.classList.add("incorrect");
    button.disabled = true;
    showFeedback("Not quite — try another option.", "error");
  }

  function handleIncorrectTypedAnswer() {
    recordIncorrectGuess();
    if (mode === "countries") {
      showFeedback("Not quite — try another country.", "error");
      return;
    }

    incorrectlyAnswered.add(question.name);
    incorrectAttempts += 1;
    if (incorrectAttempts >= MAX_TYPE_ATTEMPTS) {
      elements.input.disabled = true;
      showFeedback(`Answer: ${question.name}. Moving on...`, "reveal");
      elements.next.hidden = false;
      scheduleQuestionAdvance();
      return;
    }

    const remaining = MAX_TYPE_ATTEMPTS - incorrectAttempts;
    showFeedback(`Not quite — ${remaining} ${remaining === 1 ? "try" : "tries"} left.`, "error");
  }

  async function loadLeaderboard(leaderboardMode = mode, leaderboard = elements.resultLeaderboard) {
    const requestId = ++leaderboard.requestId;
    leaderboard.title.textContent = `${MODE_NAMES[leaderboardMode]} leaderboard`;
    leaderboard.status.textContent = "Loading scores...";
    leaderboard.status.className = "leaderboard-status";
    leaderboard.list.replaceChildren();
    try {
      const response = await fetch(`/api/scores?mode=${encodeURIComponent(leaderboardMode)}`, {
        cache: "no-store"
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load scores.");
      if (!result || !Array.isArray(result.scores)) {
        throw new Error("The scoreboard returned an invalid response.");
      }
      if (requestId !== leaderboard.requestId) return;
      if (!result.scores.length) {
        leaderboard.status.textContent = "No scores yet for this mode. Be the first!";
        return;
      }

      result.scores.forEach((score, index) => {
        const row = document.createElement("li");
        const rank = document.createElement("span");
        rank.className = "leaderboard-rank";
        rank.textContent = String(index + 1);
        const player = document.createElement("span");
        player.className = "leaderboard-player";
        const name = document.createElement("strong");
        name.textContent = score.name;
        const detail = document.createElement("small");
        const percentage = Math.round((score.correct / score.total) * 100);
        const time = Number.isInteger(score.elapsedSeconds)
          ? formatElapsedTime(score.elapsedSeconds)
          : "time not recorded";
        detail.textContent = `${percentage}% · ${score.incorrect} incorrect · ${time}`;
        player.append(name, detail);
        const resultText = document.createElement("strong");
        resultText.className = "leaderboard-score";
        resultText.textContent = `${score.correct} / ${score.total}`;
        row.append(rank, player, resultText);
        leaderboard.list.append(row);
      });
      leaderboard.status.textContent = "";
    } catch (error) {
      if (requestId !== leaderboard.requestId) return;
      leaderboard.status.textContent = `Could not load the leaderboard: ${error.message}`;
      leaderboard.status.classList.add("error");
    }
  }

  async function submitScore(event) {
    event.preventDefault();
    if (scoreSaving || scoreSaved) return;
    const name = elements.scoreName.value.trim();
    if (!name) {
      elements.scoreStatus.textContent = "Enter a name to save your score.";
      elements.scoreStatus.className = "score-status error";
      elements.scoreName.focus();
      return;
    }

    scoreSaving = true;
    elements.scoreSubmit.disabled = true;
    elements.scoreStatus.textContent = "Saving your score...";
    elements.scoreStatus.className = "score-status";
    const submittedMode = mode;
    try {
      const response = await fetch("/api/scores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mode: submittedMode,
          correct: found.size,
          total: targets.length,
          incorrect: incorrectGuesses,
          elapsedSeconds,
          playId
        })
      });
      const result = await response.json();
      if (response.status === 409) {
        scoreSaved = true;
        elements.scoreStatus.textContent = result.error || "A score has already been submitted for this play.";
        await Promise.all([
          loadLeaderboard(submittedMode, elements.resultLeaderboard),
          loadLeaderboard(submittedMode, elements.homeLeaderboard)
        ]);
        return;
      }
      if (!response.ok) throw new Error(result.error || "Could not save your score.");
      if (!result || !result.score) throw new Error("The server returned an invalid save response.");
      scoreSaved = true;
      elements.scoreStatus.textContent = "Score saved to the shared leaderboard.";
      await Promise.all([
        loadLeaderboard(submittedMode, elements.resultLeaderboard),
        loadLeaderboard(submittedMode, elements.homeLeaderboard)
      ]);
    } catch (error) {
      elements.scoreStatus.textContent = `Could not save your score: ${error.message}`;
      elements.scoreStatus.className = "score-status error";
    } finally {
      scoreSaving = false;
      elements.scoreSubmit.disabled = scoreSaved;
    }
  }

  function endGame() {
    if (finished) return;
    finished = true;
    clearInterval(timerId);
    clearTimeout(advanceTimerId);
    advanceTimerId = null;
    elements.game.hidden = true;
    elements.result.hidden = false;
    elements.reset.hidden = false;
    elements.subtitle.textContent = "Your world tour results";
    elements.finalScore.textContent = found.size;
    elements.finalCorrect.textContent = found.size;
    elements.finalIncorrect.textContent = incorrectGuesses;
    const totalGuesses = found.size + incorrectGuesses;
    elements.finalAccuracy.textContent = totalGuesses
      ? `${Math.round((found.size / totalGuesses) * 100)}%`
      : "—";
    elapsedSeconds = Math.floor((Date.now() - roundStartedAt) / 1000);
    elements.finalElapsed.textContent = formatElapsedTime(elapsedSeconds);
    scoreSaving = false;
    scoreSaved = false;
    elements.scoreForm.reset();
    elements.scoreSubmit.disabled = false;
    elements.scoreStatus.textContent = "Your name and score will be shared with everyone using this game.";
    elements.scoreStatus.className = "score-status";
    elements.resultKicker.textContent = secondsLeft <= 0 ? "TIME'S UP" : "ROUND COMPLETE";
    setHeadingText(elements.resultHeading, mode === "countries" ? "You named " : "You got ");
    const percentage = targets.length ? Math.round((found.size / targets.length) * 100) : 0;
    elements.resultCopy.textContent = found.size === targets.length
      ? `Perfect round — every ${MODE_NAMES[mode].toLowerCase()} answer!`
      : `${found.size} of ${targets.length} correct (${percentage}%). ${found.size >= targets.length / 2 ? "A strong round." : "Every round is a chance to learn something new."}`;
    setHeadingText(elements.missedTitle, mode === "countries" ? "Countries you didn't name " : "Correct answers for missed questions ");
    const missed = targets.filter((country) => !found.has(country.name));
    elements.missedCount.textContent = `(${missed.length})`;
    elements.missed.replaceChildren();
    missed.forEach((country) => {
      const chip = document.createElement("span");
      chip.className = "missed-chip";
      const status = mode === "countries"
        ? ""
        : incorrectlyAnswered.has(country.name)
          ? " — answered incorrectly"
          : " — not answered";
      chip.textContent = `${country.name}${status}`;
      elements.missed.append(chip);
    });
    void loadLeaderboard(mode, elements.resultLeaderboard);
  }

  function updateNamedMap() {
    elements.namedMap.hidden = mode !== "countries";
    if (mode !== "countries") return;

    if (!namedMapBuilt) {
      outlinesByCountry.forEach((pathData, name) => {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
        path.setAttribute("class", "named-country");
        path.setAttribute("data-country", name);
        path.setAttribute("d", pathData);
        title.textContent = name;
        path.append(title);
        elements.worldMap.append(path);
      });
      namedMapBuilt = true;
    }

    elements.namedMapCount.textContent = `${found.size} / ${targets.length}`;
    elements.worldMap.querySelectorAll(".named-country").forEach((path) => {
      const owner = outlineHighlightOwners.get(path.dataset.country);
      path.classList.toggle("identified", found.has(path.dataset.country) || (owner && found.has(owner)));
    });
  }

  function startGame() {
    clearInterval(timerId);
    clearTimeout(advanceTimerId);
    advanceTimerId = null;
    mode = document.querySelector(".mode-option.selected").dataset.mode;
    playId = createPlayId();
    answerStyle = mode === "countries"
      ? "type"
      : document.querySelector(".style-option.selected").dataset.style;
    timerEnabled = elements.timerEnabled.checked;
    targets = shuffle(getTargets());
    questionIndex = 0;
    question = null;
    secondsLeft = GAME_SECONDS;
    elapsedSeconds = 0;
    roundStartedAt = Date.now();
    finished = false;
    incorrectGuesses = 0;
    scoreSaving = false;
    scoreSaved = false;
    found.clear();
    incorrectlyAnswered.clear();
    elements.answers.replaceChildren();
    elements.missed.replaceChildren();
    elements.input.value = "";
    elements.setup.hidden = true;
    elements.result.hidden = true;
    elements.game.hidden = false;
    elements.reset.hidden = false;
    elements.timerBlock.hidden = false;
    elements.timerLabel.textContent = timerEnabled ? "TIME LEFT" : "TIME PLAYED";
    elements.endRound.hidden = timerEnabled;
    elements.questionPanel.hidden = mode === "countries";
    elements.form.hidden = mode !== "countries" && answerStyle === "choice";
    elements.choiceList.hidden = true;
    elements.next.hidden = true;
    elements.input.disabled = false;
    elements.scoreLabel.textContent = "CORRECT GUESSES";
    elements.answerHint.textContent = mode === "countries" ? "Keep going — you’ve got this" : "One question at a time";
    elements.subtitle.textContent = `${MODE_NAMES[mode]} · ${answerStyle === "type" ? "type your answer" : "multiple choice"}`;
    elements.answers.previousElementSibling.querySelector("h3").firstChild.nodeValue =
      mode === "countries" ? "Your countries " : "Your answers ";
    updateScore();
    updateTimer();
    if (mode === "countries") {
      showFeedback("Start typing to name your first country.");
      elements.input.focus();
    } else {
      renderQuestion();
    }
    timerId = window.setInterval(updateTimer, 1000);
  }

  function resetGame() {
    clearInterval(timerId);
    clearTimeout(advanceTimerId);
    advanceTimerId = null;
    finished = false;
    found.clear();
    elements.setup.hidden = false;
    elements.game.hidden = true;
    elements.result.hidden = true;
    elements.reset.hidden = true;
    elements.subtitle.textContent = "Choose a mode to begin";
    void loadLeaderboard(
      document.querySelector(".mode-option.selected").dataset.mode,
      elements.homeLeaderboard
    );
  }

  function selectMode(button) {
    elements.modeOptions.forEach((option) => {
      const selected = option === button;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
    const nameMode = button.dataset.mode === "countries";
    elements.styleOptions.forEach((option) => {
      option.disabled = nameMode;
    });
    elements.stylePanel.hidden = nameMode;
    const modeHint = nameMode
      ? "Country-name mode is always a free-typing challenge."
      : "Choose how you want to answer this round.";
    const timerHint = elements.timerEnabled.checked
      ? " The 10-minute clock starts when you do."
      : " No timer — play at your own pace.";
    elements.styleHint.textContent = `${modeHint}${timerHint}`;
    void loadLeaderboard(button.dataset.mode, elements.homeLeaderboard);
  }

  function setAnswerStyle(button) {
    elements.styleOptions.forEach((option) => {
      const selected = option === button;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
  }

  elements.modeOptions.forEach((button) => button.addEventListener("click", () => selectMode(button)));
  elements.styleOptions.forEach((button) => button.addEventListener("click", () => setAnswerStyle(button)));
  elements.timerEnabled.addEventListener("change", () => {
    selectMode(document.querySelector(".mode-option.selected"));
  });
  elements.start.addEventListener("click", startGame);
  elements.playAgain.addEventListener("click", startGame);
  elements.reset.addEventListener("click", resetGame);
  elements.endRound.addEventListener("click", endGame);
  elements.scoreForm.addEventListener("submit", submitScore);
  elements.next.addEventListener("click", () => {
    clearTimeout(advanceTimerId);
    advanceTimerId = null;
    questionIndex += 1;
    renderQuestion();
  });
  elements.form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (finished || elements.input.disabled) return;
    const guess = normalize(elements.input.value);
    elements.input.value = "";
    if (!guess) {
      showFeedback("Type a country name first.", "neutral");
      return;
    }
    const country = countryByAnswer.get(guess);
    if (!country) {
      handleIncorrectTypedAnswer();
      return;
    }
    if (mode === "countries") {
      if (found.has(country.name)) {
        showFeedback(`${country.name} is already on your list.`, "neutral");
      } else {
        correctAnswer(country);
      }
      return;
    }
    if (country.name === question.name) {
      correctAnswer(question);
    } else {
      handleIncorrectTypedAnswer();
    }
  });

  elements.modeOptions.forEach((button) => {
    const mode = button.dataset.mode;
    if (mode === "flags") button.querySelector(".mode-detail").textContent = `${window.COUNTRIES.length} flags`;
    if (mode === "birds") button.querySelector(".mode-detail").textContent = `${window.NATIONAL_BIRDS.length} bird clues`;
    if (mode === "animals") button.querySelector(".mode-detail").textContent = `${window.NATIONAL_ANIMALS.length} animal clues`;
    if (mode === "maps") {
      const countryOutlineCount = [...outlinesByCountry.keys()].filter((name) => countryByName.has(name)).length;
      button.querySelector(".mode-detail").textContent = `${countryOutlineCount} outlines`;
    }
  });
  selectMode(elements.modeOptions[0]);
})();
