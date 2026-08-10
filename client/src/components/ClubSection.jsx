import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "react-hot-toast";
import { UsersIcon, ClapperboardIcon, PlusIcon, EyeIcon, CalendarXIcon } from "lucide-react";
import { useAppContext } from "../context/useAppContext";
import { dateFormat } from "../lib/dateFomat";
import ClubMemberList from "./ClubMemberList";

const ClubCard = ({ club, onChanged }) => {
  const { axios, getToken, user } = useAppContext();
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [posting, setPosting] = useState(false);

  const loadDetail = async () => {
    setLoadingDetail(true);
    try {
      const headers = user ? { Authorization: `Bearer ${await getToken()}` } : undefined;
      const { data } = await axios.get(`/api/clubs/${club._id}`, { headers });
      if (data.success) setDetail(data);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to load club");
    }
    setLoadingDetail(false);
  };

  const toggleExpanded = () => {
    if (!expanded && !detail) loadDetail();
    setExpanded((v) => !v);
  };

  const handleJoin = async () => {
    if (!user) return toast.error("Please login to join a club");
    setPosting(true);
    try {
      const { data } = await axios.post(
        `/api/clubs/${club._id}/join`,
        {},
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        toast.success(`Joined ${club.name}`);
        loadDetail();
        onChanged();
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to join club");
    }
    setPosting(false);
  };

  const handleLeave = async () => {
    setPosting(true);
    try {
      const { data } = await axios.post(
        `/api/clubs/${club._id}/leave`,
        {},
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        toast.success(`Left ${club.name}`);
        loadDetail();
        onChanged();
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to leave club");
    }
    setPosting(false);
  };

  const handleOptIn = async () => {
    setPosting(true);
    try {
      const { data } = await axios.post(
        `/api/clubs/${club._id}/visibility`,
        { visibleToClub: true },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        toast.success("You're now visible to fellow club members");
        loadDetail();
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to update visibility");
    }
    setPosting(false);
  };

  return (
    <div className="glass-panel p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 cursor-pointer" onClick={toggleExpanded}>
          <p className="font-medium truncate">{club.name}</p>
          <p className="text-xs text-gray-400 flex items-center gap-1.5 mt-0.5">
            <ClapperboardIcon className="w-3.5 h-3.5" /> {club.genreOrTag}
            <span className="text-gray-600">&middot;</span>
            <UsersIcon className="w-3.5 h-3.5" /> {club.memberCount} member{club.memberCount === 1 ? "" : "s"}
          </p>
        </div>
        {detail?.isMember ? (
          <button
            onClick={handleLeave}
            disabled={posting}
            className="shrink-0 border border-red-500 text-red-500 px-3.5 py-1.5 text-xs rounded-full font-medium cursor-pointer disabled:opacity-50 hover:bg-red-500/10 transition-colors"
          >
            Leave
          </button>
        ) : (
          <button
            onClick={handleJoin}
            disabled={posting}
            className="shrink-0 bg-primary px-3.5 py-1.5 text-xs rounded-full font-medium cursor-pointer disabled:opacity-50"
          >
            Join
          </button>
        )}
      </div>

      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.3 }}
            className="overflow-hidden"
          >
            <div className="pt-4 mt-4 border-t border-white/10">
              {loadingDetail ? (
                <p className="text-xs text-gray-400">Loading…</p>
              ) : detail ? (
                <>
                  {detail.nextShow ? (
                    <div className="mb-4">
                      <p className="text-xs text-gray-400 mb-1">Next up</p>
                      <p className="text-sm font-medium">{detail.nextShow.movieTitle}</p>
                      <p className="text-xs text-gray-400">
                        {detail.nextShow.theaterName} &middot; {detail.nextShow.screenName} &middot; {dateFormat(detail.nextShow.showDateTime)}
                      </p>
                    </div>
                  ) : (
                    <div className="mb-4 flex items-center gap-2 text-xs text-gray-400">
                      <CalendarXIcon className="w-4 h-4" />
                      Nothing scheduled right now — check back soon.
                    </div>
                  )}

                  {detail.nextShow && detail.isMember && (
                    detail.viewerCanSeeAttendees ? (
                      <div>
                        <p className="text-xs text-gray-400 mb-1.5 flex items-center gap-1.5">
                          <EyeIcon className="w-3.5 h-3.5" /> Fellow members going
                        </p>
                        <ClubMemberList members={detail.attendees} emptyLabel="No other opted-in members booked yet." />
                      </div>
                    ) : (
                      <button
                        onClick={handleOptIn}
                        disabled={posting}
                        className="text-xs text-primary font-medium hover:underline cursor-pointer disabled:opacity-50"
                      >
                        Opt in to see who else is going
                      </button>
                    )
                  )}
                </>
              ) : null}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const ClubSection = ({ theaterId }) => {
  const { axios, getToken, user } = useAppContext();
  const [clubs, setClubs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState("");
  const [genreOrTag, setGenreOrTag] = useState("");
  const [creating, setCreating] = useState(false);

  const loadClubs = async () => {
    try {
      const { data } = await axios.get(`/api/clubs/theater/${theaterId}`);
      if (data.success) setClubs(data.clubs);
    } catch (error) {
      console.log(error);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (theaterId) loadClubs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theaterId]);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!user) return toast.error("Please login to create a club");
    if (!name.trim() || !genreOrTag.trim()) return toast.error("Enter a name and a genre/tag");

    setCreating(true);
    try {
      const { data } = await axios.post(
        "/api/clubs",
        { theaterId, name: name.trim(), genreOrTag: genreOrTag.trim() },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        toast.success(`${data.club.name} created`);
        setName("");
        setGenreOrTag("");
        setShowCreateForm(false);
        loadClubs();
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to create club");
    }
    setCreating(false);
  };

  if (loading) return null;

  return (
    <div className="mb-14">
      <div className="flex items-center justify-between mb-6">
        <div>
          <p className="section-eyebrow mb-2">Community</p>
          <p className="text-2xl font-display font-medium">Genre Clubs</p>
        </div>
        <button
          onClick={() => setShowCreateForm((v) => !v)}
          className="flex items-center gap-1.5 px-4 py-2 text-sm bg-primary rounded-full font-medium cursor-pointer"
        >
          <PlusIcon className="w-4 h-4" /> Start a club
        </button>
      </div>

      <AnimatePresence>
        {showCreateForm && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            onSubmit={handleCreate}
            className="glass-panel p-5 mb-6 flex flex-col sm:flex-row gap-3 overflow-hidden"
          >
            <input
              type="text"
              placeholder="Club name (e.g. Weekly Horror Night)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 glass-input"
            />
            <input
              type="text"
              placeholder="Genre/tag (e.g. Horror)"
              value={genreOrTag}
              onChange={(e) => setGenreOrTag(e.target.value)}
              className="flex-1 glass-input"
            />
            <button
              type="submit"
              disabled={creating}
              className="px-5 py-2.5 text-sm bg-primary rounded-full font-medium cursor-pointer disabled:opacity-50"
            >
              {creating ? "Creating..." : "Create"}
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      {clubs.length === 0 ? (
        <p className="text-gray-400 text-sm font-light">No clubs at this theater yet — start one!</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {clubs.map((club) => (
            <ClubCard key={club._id} club={club} onChanged={loadClubs} />
          ))}
        </div>
      )}
    </div>
  );
};

export default ClubSection;
