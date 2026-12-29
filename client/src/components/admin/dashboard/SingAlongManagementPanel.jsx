import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../../../context/useAppContext";
import toast from "react-hot-toast";

const authHeaders = async (getToken) => ({ Authorization: `Bearer ${await getToken()}` });

const SingAlongManagementPanel = ({ theaters, adminRole }) => {
  const { axios, getToken } = useAppContext();
  const [theaterId, setTheaterId] = useState("");
  const [musicals, setMusicals] = useState([]);
  const [votes, setVotes] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [resolutionChoices, setResolutionChoices] = useState({});
  const [resolutionNotes, setResolutionNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = theaterId ? { theaterId } : {};
      const config = { params, headers: await authHeaders(getToken) };
      const { data } = await axios.get("/api/sing-along-vote/admin", config);
      if (!data.success) throw new Error(data.message || "Failed to load sing-along votes");
      setVotes(data.votes);
      const effectiveTheaterId = data.theaterId || theaterId;
      if (effectiveTheaterId && effectiveTheaterId !== theaterId) setTheaterId(effectiveTheaterId);

      if (effectiveTheaterId) {
        const musicalsResponse = await axios.get("/api/sing-along-vote/admin/musicals", {
          params: { theaterId: effectiveTheaterId },
          headers: await authHeaders(getToken),
        });
        if (musicalsResponse.data.success) setMusicals(musicalsResponse.data.movies);
      } else {
        setMusicals([]);
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to load sing-along management");
      console.error(error);
    } finally {
      setLoading(false);
    }
  }, [axios, theaterId, getToken]);

  useEffect(() => {
    if (adminRole !== "theaterAdmin" && !theaterId && theaters.length > 0) {
      setTheaterId(theaters[0]._id);
    }
  }, [adminRole, theaterId, theaters]);

  useEffect(() => {
    setSelectedIds([]);
    load();
  }, [load, theaterId]);

  const toggleCandidate = (movieId) => {
    setSelectedIds((current) => current.includes(movieId)
      ? current.filter((id) => id !== movieId)
      : current.length < 8 ? [...current, movieId] : current);
  };

  const createPoll = async () => {
    if (selectedIds.length < 2) {
      toast.error("Choose at least two eligible musicals");
      return;
    }
    setSaving(true);
    try {
      const { data } = await axios.post(
        "/api/sing-along-vote/admin",
        { theaterId: theaterId || undefined, candidateMovieIds: selectedIds },
        { headers: await authHeaders(getToken) }
      );
      if (data.success) {
        toast.success("Sing-along vote opened");
        setSelectedIds([]);
        await load();
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to open sing-along vote");
    } finally {
      setSaving(false);
    }
  };

  const resolveVote = async (vote, action) => {
    const selectedMovieId = resolutionChoices[vote.voteId] || vote.winner?.movieId;
    const note = resolutionNotes[vote.voteId] || "";
    setSaving(true);
    try {
      const { data } = await axios.post(
        `/api/sing-along-vote/admin/${vote.voteId}/resolve`,
        { action, selectedMovieId, note },
        { headers: await authHeaders(getToken) }
      );
      if (data.success) {
        toast.success(action === "approve" ? "Sing-along title approved" : "Vote outcome rejected");
        await load();
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to resolve sing-along vote");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="glass-panel p-5 mb-10">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <p className="section-eyebrow mb-1">Community programming</p>
          <h2 className="text-lg font-display font-medium">Sing-along votes</h2>
          <p className="text-xs text-gray-500 mt-1">
            Confirm a lyrics-overlay print before approving the winner; substitute another musical or reject the outcome if needed.
          </p>
        </div>
        {adminRole !== "theaterAdmin" && (
          <label className="flex flex-col gap-1 text-[11px] text-gray-400">
            Theater
            <select
              value={theaterId}
              onChange={(event) => setTheaterId(event.target.value)}
              className="glass-input !rounded-xl text-sm py-2"
            >
              <option value="" className="bg-[#1a1a1c] text-white">Choose a theater</option>
              {theaters.map((theater) => (
                <option key={theater._id} value={theater._id} className="bg-[#1a1a1c] text-white">
                  {theater.name} · {theater.city}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {theaterId && (
        <>
          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 mb-5">
            <p className="text-sm font-medium mb-1">Open a community vote</p>
            <p className="text-xs text-gray-500 mb-3">
              Eligible titles are catalog movies tagged Music or Musical. Select 2–8 titles.
            </p>
            {musicals.length === 0 ? (
              <p className="text-sm text-gray-400">No eligible musicals are in the catalog yet.</p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {musicals.map((movie) => {
                    const checked = selectedIds.includes(movie._id);
                    return (
                      <label key={movie._id} className="flex items-center gap-2 rounded-lg border border-white/10 p-2 text-xs text-gray-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!checked && selectedIds.length >= 8}
                          onChange={() => toggleCandidate(movie._id)}
                          className="accent-primary"
                        />
                        <span className="truncate">{movie.title}</span>
                      </label>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={createPoll}
                  disabled={saving || selectedIds.length < 2 || votes.some((vote) => vote.status === "open")}
                  className="mt-3 px-4 py-2 rounded-full bg-primary text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {votes.some((vote) => vote.status === "open") ? "A vote is already open" : saving ? "Opening..." : `Open vote (${selectedIds.length} selected)`}
                </button>
              </>
            )}
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium">Recent votes</p>
            {loading ? (
              <p className="text-sm text-gray-400">Loading votes...</p>
            ) : votes.length === 0 ? (
              <p className="text-sm text-gray-400">No sing-along votes have been created for this theater.</p>
            ) : votes.map((vote) => (
              <article key={vote.voteId} className="rounded-xl border border-white/10 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <p className="text-sm font-medium capitalize">{vote.status} · {vote.totalVotes} votes</p>
                  {vote.status === "approved" && (
                    <Link
                      to={`/admin/add-shows?movieId=${encodeURIComponent(vote.selectedMovieId)}&theaterId=${vote.theaterId}&singAlongVoteId=${vote.voteId}`}
                      className="text-xs text-primary hover:underline"
                    >
                      Schedule this sing-along
                    </Link>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 mb-3">
                  {vote.candidates.map((candidate) => (
                    <span key={candidate.movieId} className="rounded-full border border-white/10 px-3 py-1 text-xs text-gray-300">
                      {candidate.title} · {candidate.votes}
                    </span>
                  ))}
                </div>
                {vote.status === "open" && (
                  <>
                    <p className="text-xs text-gray-400 mb-2">
                      {vote.winner ? `Provisional winner: ${vote.winner.title}` : "At least 3 votes are required to approve a winner."}
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto_auto] gap-2">
                      <select
                        value={resolutionChoices[vote.voteId] ?? vote.winner?.movieId ?? ""}
                        onChange={(event) => setResolutionChoices((current) => ({ ...current, [vote.voteId]: event.target.value }))}
                        className="glass-input !rounded-lg text-xs py-2"
                        disabled={!vote.winner}
                      >
                        <option value="" className="bg-[#1a1a1c]">Choose a title</option>
                        {musicals.map((movie) => (
                          <option key={movie._id} value={movie._id} className="bg-[#1a1a1c]">{movie.title}</option>
                        ))}
                      </select>
                      <input
                        value={resolutionNotes[vote.voteId] || ""}
                        onChange={(event) => setResolutionNotes((current) => ({ ...current, [vote.voteId]: event.target.value }))}
                        placeholder="Required for substitution / rejection"
                        className="glass-input !rounded-lg text-xs py-2"
                      />
                      <button
                        type="button"
                        onClick={() => resolveVote(vote, "approve")}
                        disabled={saving || !vote.winner || !(resolutionChoices[vote.voteId] || vote.winner?.movieId)}
                        className="px-3 py-2 rounded-lg bg-primary text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        Approve title
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveVote(vote, "reject")}
                        disabled={saving}
                        className="px-3 py-2 rounded-lg border border-red-400/30 text-red-300 text-xs cursor-pointer disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  </>
                )}
                {vote.status !== "open" && (
                  <p className="text-xs text-gray-400">
                    {vote.status === "approved"
                      ? `Approved title: ${vote.selectedMovieTitle}`
                      : vote.status === "scheduled"
                        ? `Scheduled title: ${vote.selectedMovieTitle}`
                        : "Outcome rejected"}
                    {vote.resolutionNote && ` · ${vote.resolutionNote}`}
                  </p>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
};

export default SingAlongManagementPanel;
