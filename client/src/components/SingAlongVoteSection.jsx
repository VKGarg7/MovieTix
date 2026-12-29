import React, { useCallback, useEffect, useState } from "react";
import { useClerk } from "@clerk/clerk-react";
import { toast } from "react-hot-toast";
import { useAppContext } from "../context/useAppContext";

const POLL_INTERVAL_MS = 60000;

const SingAlongVoteSection = ({ theaterId }) => {
  const { axios, getToken, user } = useAppContext();
  const { openSignIn } = useClerk();
  const [vote, setVote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadVote = useCallback(async () => {
    try {
      const { data } = await axios.get(`/api/sing-along-vote/theater/${theaterId}`);
      if (data.success) {
        setVote(data.vote);
        setLoadError(false);
      }
    } catch (error) {
      console.error("Failed to load sing-along vote:", error);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [axios, theaterId]);

  useEffect(() => {
    loadVote();
    const interval = setInterval(loadVote, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [loadVote]);

  const castVote = async (movieId) => {
    if (!user) {
      toast.error("Sign in to cast your sing-along vote");
      return;
    }
    setSaving(true);
    try {
      const { data } = await axios.post(
        `/api/sing-along-vote/theater/${theaterId}/vote`,
        { movieId },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        setVote(data.vote);
        toast.success("Your vote has been recorded");
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to record your vote");
    } finally {
      setSaving(false);
    }
  };

  if (loading || (!vote && !loadError)) return null;

  return (
    <section className="glass-panel p-5 mb-10">
      <p className="section-eyebrow mb-1">Community pick</p>
      <h2 className="text-xl font-display font-medium mb-2">Choose the next sing-along</h2>
      {loadError ? (
        <p className="text-sm text-gray-400">The sing-along vote could not be loaded. Please try again later.</p>
      ) : !vote ? (
        <p className="text-sm text-gray-400">There is no active sing-along vote at this theater yet.</p>
      ) : (
        <>
          <p className="text-xs text-gray-500 mb-4">
            Vote for the musical you would like to sing along to. The theater confirms print availability before scheduling.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {vote.candidates.map((candidate) => {
              const selected = vote.myVote === candidate.movieId;
              const isLeader = vote.winner?.movieId === candidate.movieId;
              return (
                <button
                  key={candidate.movieId}
                  type="button"
                  onClick={() => castVote(candidate.movieId)}
                  disabled={saving || !user}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${
                    selected
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-white/10 bg-white/[0.02] text-gray-200 hover:border-primary/40"
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{candidate.title}</span>
                    {isLeader && <span className="text-[10px] text-nebula-amber">Current leader</span>}
                  </span>
                  <span className="shrink-0 text-xs text-gray-400">{candidate.votes} votes</span>
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-gray-500">
            {user ? "You can change your vote while this poll is open." : "Sign in to cast a vote."}
            {" "}· {vote.totalVotes} total votes
          </p>
          {!user && (
            <button type="button" onClick={() => openSignIn()} className="mt-2 block text-xs text-primary hover:underline cursor-pointer">
              Sign in to vote
            </button>
          )}
        </>
      )}
    </section>
  );
};

export default SingAlongVoteSection;
