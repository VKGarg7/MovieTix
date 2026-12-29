import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRightIcon, UserRoundXIcon, UsersIcon } from "lucide-react";
import toast from "react-hot-toast";
import { useAppContext } from "../../context/useAppContext";

const StandingCrewCard = ({ movieId, date }) => {
  const { axios, getToken, user } = useAppContext();
  const navigate = useNavigate();
  const [crew, setCrew] = useState([]);
  const [loading, setLoading] = useState(false);
  const [excludingId, setExcludingId] = useState(null);

  const loadCrew = useCallback(async () => {
    if (!user) {
      setCrew([]);
      return;
    }
    setLoading(true);
    try {
      const { data } = await axios.get("/api/group-booking/usual-crew", {
        headers: { Authorization: `Bearer ${await getToken()}` },
      });
      if (data.success) setCrew(data.crew);
    } catch (error) {
      toast.error(error.response?.data?.message || "Couldn't load your usual crew");
    } finally {
      setLoading(false);
    }
  }, [axios, getToken, user]);

  useEffect(() => {
    loadCrew();
  }, [loadCrew]);

  const excludeMember = async (companionUserId) => {
    setExcludingId(companionUserId);
    try {
      const { data } = await axios.post(
        "/api/group-booking/usual-crew/exclude",
        { companionUserId },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        setCrew((current) => current.filter((companion) => companion.userId !== companionUserId));
        toast.success("They won't be suggested again");
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Couldn't update your usual crew");
    } finally {
      setExcludingId(null);
    }
  };

  if (!user || loading || crew.length === 0) return null;

  return (
    <div className="max-w-xl rounded-2xl border border-nebula-cyan/20 bg-nebula-cyan/[0.05] p-4 mt-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-medium text-white">
            <UsersIcon className="w-4 h-4 text-nebula-cyan" />
            Your usual crew
          </p>
          <p className="text-xs text-gray-500 mt-1">
            Recognized from at least 3 shared, completed group bookings in the last 180 days.
          </p>
        </div>
        <button
          type="button"
          disabled={!date}
          onClick={() => navigate(`/movies/${movieId}/${date}/group-booking`, { state: { usualCrew: crew } })}
          className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
        >
          Invite your usual crew <ArrowRightIcon className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap gap-2 mt-3">
        {crew.map((companion) => (
          <div
            key={companion.userId}
            className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1 pr-2 py-1"
          >
            {companion.image ? (
              <img src={companion.image} alt="" className="w-6 h-6 rounded-full object-cover" />
            ) : (
              <span className="w-6 h-6 rounded-full bg-white/10 flex items-center justify-center text-[10px]">
                {companion.name.charAt(0).toUpperCase()}
              </span>
            )}
            <span className="text-xs text-gray-200">{companion.name}</span>
            <button
              type="button"
              onClick={() => excludeMember(companion.userId)}
              disabled={excludingId === companion.userId}
              aria-label={`Stop suggesting ${companion.name}`}
              title="Stop suggesting this person"
              className="text-gray-500 hover:text-red-300 disabled:opacity-50 cursor-pointer"
            >
              <UserRoundXIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default StandingCrewCard;
