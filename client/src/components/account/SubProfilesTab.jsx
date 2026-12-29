import React, { useEffect, useState } from "react";
import { UsersIcon, WalletIcon, SnowflakeIcon, PlusIcon, HistoryIcon } from "lucide-react";
import { useAppContext } from "../../context/useAppContext";
import toast from "react-hot-toast";

const GENRE_OPTIONS = [
  "Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary", "Drama",
  "Family", "Fantasy", "History", "Horror", "Music", "Mystery", "Romance",
  "Science Fiction", "Thriller", "War", "Western",
];

const SubProfilesTab = () => {
  const { axios, getToken, actingProfile, setActingProfile } = useAppContext();
  const [subProfiles, setSubProfiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newGenres, setNewGenres] = useState([]);
  const [expandedId, setExpandedId] = useState(null);
  const [historyById, setHistoryById] = useState({});
  const [topUpAmounts, setTopUpAmounts] = useState({});
  const [allowanceAmounts, setAllowanceAmounts] = useState({});
  const [allowanceSavingId, setAllowanceSavingId] = useState(null);

  const authHeaders = async () => ({ Authorization: `Bearer ${await getToken()}` });

  const fetchSubProfiles = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get("/api/sub-profile", { headers: await authHeaders() });
      if (data.success) {
        setSubProfiles(data.subProfiles);
      } else {
        toast.error(data.message || "Failed to load sub-profiles");
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to load sub-profiles");
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchSubProfiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleGenre = (genre) => {
    setNewGenres((prev) => (prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre]));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!newName.trim()) {
      toast.error("Enter a name for the sub-profile");
      return;
    }
    setCreating(true);
    try {
      const { data } = await axios.post(
        "/api/sub-profile",
        { name: newName.trim(), contentFilter: { mode: "block", genres: newGenres } },
        { headers: await authHeaders() }
      );
      if (data.success) {
        toast.success(`${data.subProfile.name} created`);
        setNewName("");
        setNewGenres([]);
        fetchSubProfiles();
      } else {
        toast.error(data.message || "Failed to create sub-profile");
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to create sub-profile");
    }
    setCreating(false);
  };

  const handleTopUp = async (subProfileId) => {
    const amount = Number(topUpAmounts[subProfileId]);
    if (!amount || amount <= 0) {
      toast.error("Enter a valid top-up amount");
      return;
    }
    try {
      const { data } = await axios.post(
        `/api/sub-profile/${subProfileId}/topup`,
        { amount },
        { headers: await authHeaders() }
      );
      if (data.success && data.url) {
        window.location.href = data.url;
      } else {
        toast.error(data.message || "Top-up failed");
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Top-up failed");
    }
  };

  const handleToggleFreeze = async (subProfile) => {
    try {
      const { data } = await axios.patch(
        `/api/sub-profile/${subProfile._id}/freeze`,
        { isFrozen: !subProfile.isFrozen },
        { headers: await authHeaders() }
      );
      if (data.success) {
        toast.success(data.subProfile.isFrozen ? "Wallet frozen" : "Wallet unfrozen");
        fetchSubProfiles();
      } else {
        toast.error(data.message || "Failed to update wallet");
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to update wallet");
    }
  };

  const handleSetAllowance = async (subProfile) => {
    const rawAmount = Object.prototype.hasOwnProperty.call(allowanceAmounts, subProfile._id)
      ? allowanceAmounts[subProfile._id]
      : subProfile.monthlySpendLimit ?? "";
    const monthlySpendLimit = rawAmount === "" ? null : Number(rawAmount);
    if (monthlySpendLimit !== null
      && (!Number.isFinite(monthlySpendLimit) || monthlySpendLimit < 0 || monthlySpendLimit > 10000)) {
      toast.error("Enter a monthly cap between $0 and $10,000, or leave it blank for no cap");
      return;
    }

    setAllowanceSavingId(subProfile._id);
    try {
      const { data } = await axios.patch(
        `/api/sub-profile/${subProfile._id}/allowance`,
        { monthlySpendLimit },
        { headers: await authHeaders() }
      );
      if (data.success) {
        toast.success(monthlySpendLimit === null ? "Monthly cap removed" : "Monthly cap updated");
        fetchSubProfiles();
      } else {
        toast.error(data.message || "Failed to update monthly cap");
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to update monthly cap");
    }
    setAllowanceSavingId(null);
  };

  const handleToggleHistory = async (subProfileId) => {
    if (expandedId === subProfileId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(subProfileId);
    if (!historyById[subProfileId]) {
      try {
        const { data } = await axios.get(`/api/sub-profile/${subProfileId}/bookings`, {
          headers: await authHeaders(),
        });
        if (data.success) {
          setHistoryById((prev) => ({ ...prev, [subProfileId]: data.bookings }));
        }
      } catch (error) {
        toast.error(error?.response?.data?.message || "Failed to load booking history");
      }
    }
  };

  const handleSwitchProfile = (subProfile) => {
    if (actingProfile?.type === "sub" && actingProfile.subProfileId === subProfile._id) {
      setActingProfile({ type: "parent" });
      toast.success("Switched back to parent profile");
    } else {
      setActingProfile({ type: "sub", subProfileId: subProfile._id, subProfileDoc: subProfile });
      toast.success(`Now browsing as ${subProfile.name}`);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-display font-medium mb-1 flex items-center gap-2">
          <UsersIcon className="w-5 h-5" /> Sub-Profiles
        </h2>
        <p className="text-sm text-gray-400">
          Create profiles for family members with a capped wallet and age-appropriate content filter.
        </p>
      </div>

      <form onSubmit={handleCreate} className="glass-panel p-5 space-y-4">
        <div>
          <label className="text-sm text-gray-400 mb-1 block">Profile name</label>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Kid A"
            className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="text-sm text-gray-400 mb-2 block">Blocked genres (optional)</label>
          <div className="flex flex-wrap gap-2">
            {GENRE_OPTIONS.map((genre) => (
              <button
                type="button"
                key={genre}
                onClick={() => toggleGenre(genre)}
                className={`px-3 py-1.5 rounded-full text-xs border transition-colors cursor-pointer ${
                  newGenres.includes(genre)
                    ? "bg-primary/20 border-primary/50 text-primary"
                    : "bg-white/5 border-white/10 text-gray-400 hover:text-white"
                }`}
              >
                {genre}
              </button>
            ))}
          </div>
        </div>
        <button
          type="submit"
          disabled={creating}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-white text-sm disabled:opacity-50 cursor-pointer"
        >
          <PlusIcon className="w-4 h-4" /> Create sub-profile
        </button>
      </form>

      {loading ? (
        <p className="text-sm text-gray-400">Loading sub-profiles…</p>
      ) : subProfiles.length === 0 ? (
        <p className="text-sm text-gray-400">No sub-profiles yet.</p>
      ) : (
        <div className="space-y-4">
          {subProfiles.map((subProfile) => {
            const isActing = actingProfile?.type === "sub" && actingProfile.subProfileId === subProfile._id;
            return (
              <div key={subProfile._id} className="glass-panel p-5 space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <p className="font-medium">{subProfile.name}</p>
                    <p className="text-xs text-gray-400">
                      Blocked: {subProfile.contentFilter?.genres?.length ? subProfile.contentFilter.genres.join(", ") : "None"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-1 text-sm text-primary">
                      <WalletIcon className="w-4 h-4" /> ${subProfile.walletBalance.toFixed(2)}
                    </span>
                    {subProfile.isFrozen && (
                      <span className="flex items-center gap-1 text-xs text-blue-300">
                        <SnowflakeIcon className="w-3.5 h-3.5" /> Frozen
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min="5"
                    max="1000"
                    placeholder="Top up $ (5-1000)"
                    value={topUpAmounts[subProfile._id] || ""}
                    onChange={(e) => setTopUpAmounts((prev) => ({ ...prev, [subProfile._id]: e.target.value }))}
                    className="w-28 bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm"
                  />
                  <button
                    onClick={() => handleTopUp(subProfile._id)}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                  >
                    Top up
                  </button>
                  <button
                    onClick={() => handleToggleFreeze(subProfile)}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                  >
                    {subProfile.isFrozen ? "Unfreeze" : "Freeze"}
                  </button>
                  <button
                    onClick={() => handleToggleHistory(subProfile._id)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                  >
                    <HistoryIcon className="w-3.5 h-3.5" /> History
                  </button>
                  <button
                    onClick={() => handleSwitchProfile(subProfile)}
                    className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer ${
                      isActing ? "bg-primary text-white" : "bg-white/10 hover:bg-white/20"
                    }`}
                  >
                    {isActing ? "Browsing as this profile" : "Switch to this profile"}
                  </button>
                </div>

                <div className="flex flex-wrap items-end justify-between gap-3 pt-3 border-t border-white/10">
                  <div>
                    <p className="text-sm font-medium">Monthly spending cap</p>
                    <p className="text-xs text-gray-400">
                      ${Number(subProfile.currentMonthSpend || 0).toFixed(2)} spent this month
                      {subProfile.monthlySpendLimit === null || subProfile.monthlySpendLimit === undefined
                        ? " · No cap"
                        : ` of $${subProfile.monthlySpendLimit.toFixed(2)}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      max="10000"
                      step="0.01"
                      aria-label={`Monthly spending cap for ${subProfile.name}`}
                      placeholder="No cap"
                      value={
                        Object.prototype.hasOwnProperty.call(allowanceAmounts, subProfile._id)
                          ? allowanceAmounts[subProfile._id]
                          : subProfile.monthlySpendLimit ?? ""
                      }
                      onChange={(e) => setAllowanceAmounts((prev) => ({ ...prev, [subProfile._id]: e.target.value }))}
                      className="w-28 bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm"
                    />
                    <button
                      onClick={() => handleSetAllowance(subProfile)}
                      disabled={allowanceSavingId === subProfile._id}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer disabled:opacity-50"
                    >
                      {allowanceSavingId === subProfile._id ? "Saving..." : "Set cap"}
                    </button>
                  </div>
                </div>

                {expandedId === subProfile._id && (
                  <div className="pt-2 border-t border-white/10 space-y-2">
                    {(historyById[subProfile._id] || []).length === 0 ? (
                      <p className="text-xs text-gray-400">No bookings yet.</p>
                    ) : (
                      historyById[subProfile._id].map((booking) => (
                        <div key={booking._id} className="flex items-center justify-between text-xs text-gray-300">
                          <span>{booking.show?.movie?.title || "Unknown movie"}</span>
                          <span>${booking.amount?.toFixed(2)}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default SubProfilesTab;
