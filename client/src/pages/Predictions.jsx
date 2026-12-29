import React, { useCallback, useEffect, useState } from "react";
import { useClerk } from "@clerk/clerk-react";
import { motion } from "framer-motion";
import { CheckCircle2Icon, Clock3Icon, SparklesIcon, TrophyIcon } from "lucide-react";
import toast from "react-hot-toast";
import { useAppContext } from "../context/useAppContext";

const formatDate = (value) => new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
}).format(new Date(value));

const PredictionCard = ({ prediction, isAdmin, user, axios, authConfig, onUpdated }) => {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const existingAnswer = prediction.myPrediction?.answer;
  const isOpen = prediction.status === "open" && new Date(prediction.resolvesAt) > new Date();
  const isResolved = prediction.status === "resolved";
  const isAwaitingResolution = prediction.status === "resolving"
    || (prediction.status === "open" && !isOpen);

  const runAction = async ({ path, payload, successMessage, errorMessage, onSuccess }) => {
    setBusy(true);
    try {
      await axios.post(path, payload, await authConfig());
      toast.success(successMessage);
      onSuccess?.();
      await onUpdated();
    } catch (error) {
      toast.error(error?.response?.data?.message || errorMessage);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!user) {
      toast.error("Sign in to make a free prediction");
      return;
    }
    if (!answer) {
      toast.error("Choose an answer first");
      return;
    }
    await runAction({
      path: `/api/predictions/${prediction._id}/entries`,
      payload: { answer },
      successMessage: "Your free prediction is in!",
      errorMessage: "Could not submit your prediction",
    });
  };

  const resolve = async () => {
    if (!answer) {
      toast.error("Choose the correct answer");
      return;
    }
    await runAction({
      path: `/api/predictions/${prediction._id}/resolve`,
      payload: { correctAnswer: answer },
      successMessage: "Prediction resolved and points awarded",
      errorMessage: "Could not resolve this prediction",
      onSuccess: () => setAnswer(""),
    });
  };

  const voidQuestion = async () => {
    const reason = window.prompt("Why is this question being voided? No points were charged to enter.");
    if (!reason?.trim()) return;
    await runAction({
      path: `/api/predictions/${prediction._id}/void`,
      payload: { reason: reason.trim() },
      successMessage: "Question voided; any awarded points were reversed",
      errorMessage: "Could not void this prediction",
    });
  };

  const movie = prediction.movieId;

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-panel p-5 md:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest text-nebula-violet">
            {movie?.title || "Movie prediction"}
          </p>
          <h2 className="mt-2 text-lg md:text-xl font-display">{prediction.question}</h2>
          <p className="mt-1 text-xs text-gray-400">
            {isResolved
              ? `Resolved ${prediction.resolvedAt ? formatDate(prediction.resolvedAt) : ""}`
              : prediction.status === "void"
                ? "Voided"
                : isAwaitingResolution
                  ? "Entries closed · awaiting results"
                  : `Closes ${formatDate(prediction.resolvesAt)}`}
          </p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs ${
          isResolved
            ? "border-nebula-cyan/30 text-nebula-cyan"
            : prediction.status === "void"
              ? "border-gray-500/30 text-gray-400"
              : "border-primary/30 text-primary"
        }`}>
          {isResolved ? "Resolved" : prediction.status === "void" ? "Voided" : isAwaitingResolution ? "Awaiting result" : "Open"}
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {prediction.options.map((option) => {
          const isCorrect = isResolved && prediction.correctAnswer === option;
          const isMine = existingAnswer === option;
          return (
            <button
              key={option}
              type="button"
              disabled={!isOpen || Boolean(existingAnswer) || !user || busy}
              onClick={() => setAnswer(option)}
              className={`rounded-xl border px-4 py-3 text-left text-sm transition-colors ${
                isCorrect
                  ? "border-nebula-cyan/60 bg-nebula-cyan/10 text-white"
                  : isMine
                    ? "border-primary/50 bg-primary/10 text-white"
                    : answer === option
                      ? "border-nebula-violet/60 bg-nebula-violet/10 text-white"
                      : "border-white/10 bg-white/[0.03] text-gray-300 hover:bg-white/[0.07]"
              } disabled:cursor-default`}
            >
              <span className="flex items-center justify-between gap-2">
                {option}
                {isCorrect && <CheckCircle2Icon className="h-4 w-4 shrink-0 text-nebula-cyan" />}
                {isMine && !isResolved && <span className="text-xs text-primary">Your pick</span>}
              </span>
            </button>
          );
        })}
      </div>

      {isOpen && !existingAnswer && user && (
        <button
          type="button"
          onClick={submit}
          disabled={!answer || busy}
          className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? "Submitting..." : "Submit free prediction"}
        </button>
      )}
      {isOpen && !existingAnswer && !user && (
        <p className="text-sm text-gray-400">Sign in to submit one free prediction before this question closes.</p>
      )}
      {existingAnswer && (
        <p className="text-sm text-gray-300">
          Your prediction: <span className="text-white">{existingAnswer}</span>
          {isResolved && (
            <span className={existingAnswer === prediction.correctAnswer ? "text-nebula-cyan" : "text-gray-400"}>
              {existingAnswer === prediction.correctAnswer
                ? ` · Correct, +${prediction.myPrediction.pointsAwarded} points`
                : " · Not quite this time"}
            </span>
          )}
        </p>
      )}
      {prediction.status === "void" && (
        <p className="text-sm text-gray-400">
          This question was voided. {prediction.voidReason} No points were charged to enter.
        </p>
      )}

      {isAdmin && (prediction.status === "open" || prediction.status === "resolving") && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
          <select
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            className="glass-input min-w-48 flex-1"
          >
            <option value="">Select the correct answer</option>
            {prediction.options.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
          <button
            type="button"
            onClick={resolve}
            disabled={!answer || busy || isOpen}
            className="rounded-full bg-nebula-cyan/15 px-4 py-2 text-sm text-nebula-cyan disabled:opacity-40"
            title={isOpen ? "Resolution time has not arrived" : "Resolve and award points"}
          >
            Resolve (+10 points)
          </button>
          <button
            type="button"
            onClick={voidQuestion}
            disabled={busy}
            className="rounded-full border border-white/15 px-4 py-2 text-sm text-gray-300 disabled:opacity-50"
          >
            Void question
          </button>
        </div>
      )}
      {isAdmin && prediction.status === "resolved" && (
        <div className="border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={voidQuestion}
            disabled={busy}
            className="rounded-full border border-white/15 px-4 py-2 text-sm text-gray-300 disabled:opacity-50"
          >
            Void and reverse awarded points
          </button>
        </div>
      )}
      {isAdmin && prediction.status === "voiding" && (
        <div className="border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={voidQuestion}
            disabled={busy}
            className="rounded-full border border-white/15 px-4 py-2 text-sm text-gray-300 disabled:opacity-50"
          >
            Retry void and reverse awarded points
          </button>
        </div>
      )}
    </motion.article>
  );
};

const PredictionCards = ({ predictions, isAdmin, user, axios, authConfig, onUpdated }) => (
  <div className="space-y-4">
    {predictions.map(prediction => (
      <PredictionCard
        key={prediction._id}
        prediction={prediction}
        isAdmin={isAdmin}
        user={user}
        axios={axios}
        authConfig={authConfig}
        onUpdated={onUpdated}
      />
    ))}
  </div>
);

const Predictions = () => {
  const { axios, getToken, user } = useAppContext();
  const { openSignIn } = useClerk();
  const [predictions, setPredictions] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [movies, setMovies] = useState([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    movieId: "",
    question: "",
    options: "",
    resolvesAt: "",
  });

  const authConfig = useCallback(async () => ({
    headers: { Authorization: `Bearer ${await getToken()}` },
  }), [getToken]);

  const loadData = useCallback(async () => {
    try {
      const [predictionResponse, leaderboardResponse] = await Promise.all([
        axios.get("/api/predictions"),
        axios.get("/api/predictions/leaderboard"),
      ]);
      setPredictions(predictionResponse.data.predictions || []);
      setLeaderboard(leaderboardResponse.data.leaderboard || []);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not load predictions");
    } finally {
      setLoading(false);
    }
  }, [axios]);

  useEffect(() => {
    loadData();
  }, [loadData, user?.id]);

  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      return;
    }
    let active = true;
    const loadAdminTools = async () => {
      try {
        const config = await authConfig();
        const { data } = await axios.get("/api/admin/is-admin", config);
        if (active && data.isAdmin) {
          setIsAdmin(true);
          const movieResponse = await axios.get("/api/show/all");
          if (active) setMovies(movieResponse.data.shows || []);
        }
      } catch (error) {
        if (active) setIsAdmin(false);
        if (error?.response?.status !== 403 && error?.response?.status !== 401) {
          toast.error(error?.response?.data?.message || "Could not verify admin access");
        }
      }
    };
    loadAdminTools();
    return () => { active = false; };
  }, [authConfig, axios, user]);

  const createQuestion = async (event) => {
    event.preventDefault();
    const options = form.options.split("\n").map(option => option.trim()).filter(Boolean);
    if (!form.movieId || !form.question.trim() || options.length < 2 || !form.resolvesAt) {
      toast.error("Choose a movie, add a question and at least two options, and set a close time");
      return;
    }
    setCreating(true);
    try {
      await axios.post("/api/predictions/admin", {
        movieId: form.movieId,
        question: form.question.trim(),
        options,
        resolvesAt: new Date(form.resolvesAt).toISOString(),
      }, await authConfig());
      toast.success("Free prediction question created");
      setForm({ movieId: "", question: "", options: "", resolvesAt: "" });
      await loadData();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not create this prediction");
    } finally {
      setCreating(false);
    }
  };

  const openQuestions = predictions.filter(
    prediction => prediction.status === "open" && new Date(prediction.resolvesAt) > new Date()
  );
  const pendingResolution = predictions.filter(
    prediction => prediction.status === "resolving"
      || prediction.status === "voiding"
      || (prediction.status === "open" && new Date(prediction.resolvesAt) <= new Date())
  );
  const completedQuestions = predictions.filter(
    prediction => prediction.status === "resolved" || prediction.status === "void"
  );

  return (
    <main className="min-h-screen px-4 pb-16 pt-32 md:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="section-eyebrow mb-2">Play for bragging rights</p>
            <h1 className="font-display text-4xl md:text-5xl">Prediction Game</h1>
            <p className="mt-3 max-w-2xl text-sm text-gray-400">
              Make a call on upcoming releases, then see who got it right. Every question is free to enter:
              no point stakes, entry fees, odds, or cash payouts.
            </p>
          </div>
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-nebula-cyan/25 bg-nebula-cyan/[0.06] px-4 py-2 text-xs text-nebula-cyan">
            <SparklesIcon className="h-4 w-4" /> Free points-only social game
          </div>
        </header>

        {isAdmin && (
          <form onSubmit={createQuestion} className="glass-panel mb-8 grid gap-4 p-5 md:grid-cols-2">
            <div className="md:col-span-2">
              <p className="text-lg font-display">Create a question</p>
              <p className="mt-1 text-xs text-gray-400">Correct predictions award 10 loyalty points. Entering never costs points or money.</p>
            </div>
            <select
              value={form.movieId}
              onChange={(event) => setForm(current => ({ ...current, movieId: event.target.value }))}
              className="glass-input"
              required
            >
              <option value="">Choose a movie with upcoming shows</option>
              {movies.map(movie => <option key={movie._id} value={movie._id}>{movie.title}</option>)}
            </select>
            <input
              type="datetime-local"
              value={form.resolvesAt}
              onChange={(event) => setForm(current => ({ ...current, resolvesAt: event.target.value }))}
              className="glass-input"
              required
            />
            <input
              value={form.question}
              onChange={(event) => setForm(current => ({ ...current, question: event.target.value }))}
              className="glass-input md:col-span-2"
              maxLength={300}
              placeholder="Question (e.g. Will opening weekend exceed ₹100 crore?)"
              required
            />
            <textarea
              value={form.options}
              onChange={(event) => setForm(current => ({ ...current, options: event.target.value }))}
              className="glass-input min-h-24 md:col-span-2"
              placeholder={"One answer per line\nAbove ₹100 crore\n₹100 crore or less"}
              required
            />
            <button
              type="submit"
              disabled={creating}
              className="w-fit rounded-full bg-primary px-5 py-2 text-sm font-medium disabled:opacity-50"
            >
              {creating ? "Creating..." : "Create free prediction"}
            </button>
          </form>
        )}

        {pendingResolution.length > 0 && (
          <div className="space-y-4">
            <h2 className="flex items-center gap-2 text-xl font-display">
              <Clock3Icon className="h-5 w-5 text-nebula-amber" /> Awaiting results
            </h2>
            <PredictionCards
              predictions={pendingResolution}
              isAdmin={isAdmin}
              user={user}
              axios={axios}
              authConfig={authConfig}
              onUpdated={loadData}
            />
          </div>
        )}

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
          <section className="space-y-8">
            {loading ? (
              <div className="glass-panel p-6 text-sm text-gray-400">Loading prediction questions...</div>
            ) : openQuestions.length > 0 ? (
              <div className="space-y-4">
                <h2 className="flex items-center gap-2 text-xl font-display">
                  <Clock3Icon className="h-5 w-5 text-primary" /> Open questions
                </h2>
                <PredictionCards
                  predictions={openQuestions}
                  isAdmin={isAdmin}
                  user={user}
                  axios={axios}
                  authConfig={authConfig}
                  onUpdated={loadData}
                />
              </div>
            ) : (
              <div className="glass-panel p-6 text-sm text-gray-400">
                No open predictions right now. Check back when admins add a question for an upcoming movie.
              </div>
            )}

            {completedQuestions.length > 0 && (
              <div className="space-y-4">
                <h2 className="flex items-center gap-2 text-xl font-display">
                  <CheckCircle2Icon className="h-5 w-5 text-nebula-cyan" /> Results
                </h2>
                <PredictionCards
                  predictions={completedQuestions}
                  isAdmin={isAdmin}
                  user={user}
                  axios={axios}
                  authConfig={authConfig}
                  onUpdated={loadData}
                />
              </div>
            )}
          </section>

          <aside className="glass-panel h-fit p-5">
            <h2 className="flex items-center gap-2 font-display text-lg">
              <TrophyIcon className="h-5 w-5 text-nebula-amber" /> Global leaderboard
            </h2>
            <p className="mt-1 text-xs text-gray-400">Points earned from correct predictions only.</p>
            {leaderboard.length ? (
              <ol className="mt-5 space-y-3">
                {leaderboard.map((leader, index) => (
                  <li key={leader.userId} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate text-gray-300">
                      <span className="mr-2 text-gray-500">{index + 1}.</span>{leader.name || "MovieTix player"}
                    </span>
                    <span className="shrink-0 font-medium text-nebula-amber">{leader.points} pts</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-5 text-sm text-gray-500">Leaderboard scores appear after the first question is resolved.</p>
            )}
            {!user && (
              <button
                type="button"
                onClick={() => openSignIn()}
                className="mt-5 rounded-full border border-white/15 px-4 py-2 text-xs text-white hover:bg-white/5"
              >
                Sign in to predict
              </button>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
};

export default Predictions;
