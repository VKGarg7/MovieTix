import React, { useEffect, useState } from "react";
import { XIcon, CloudLightningIcon } from "lucide-react";
import { toast } from "react-hot-toast";
import { useAppContext } from "../context/useAppContext";
import { dateFormat } from "../lib/dateFomat";
import Modal from "./common/Modal";

const WeatherRescheduleModal = ({ booking, onClose, onDone, onRefund }) => {
  const { axios, getToken } = useAppContext();
  const [loading, setLoading] = useState(true);
  const [candidates, setCandidates] = useState([]);
  const [fallback, setFallback] = useState(null);
  const [reschedulingShowId, setReschedulingShowId] = useState(null);

  const fetchCandidates = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`/api/booking/reschedule/${booking._id}/candidates`, {
        headers: { Authorization: `Bearer ${await getToken()}` },
      });
      if (data.success) {
        setCandidates(data.candidates);
        setFallback(data.fallback || null);
      } else {
        toast.error(data.message || "Failed to load reschedule options");
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to load reschedule options");
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchCandidates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chooseShow = async (showId) => {
    setReschedulingShowId(showId);
    try {
      const { data } = await axios.post(
        `/api/booking/reschedule/${booking._id}`,
        { newShowId: showId },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        toast.success("Booking rescheduled — no charge, no cancellation used.");
        onDone();
      } else {
        toast.error(data.message || "Reschedule failed");
      }
    } catch (error) {
      if (error?.response?.data?.code === "SEATS_UNAVAILABLE") {
        toast.error("Those seats just got taken — pick another showtime.");
        fetchCandidates();
      } else {
        toast.error(error?.response?.data?.message || "Reschedule failed");
      }
    }
    setReschedulingShowId(null);
  };

  return (
    <Modal onClose={onClose}>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm font-medium flex items-center gap-1.5">
          <CloudLightningIcon className="w-4 h-4 text-primary" />
          Free weather reschedule
        </p>
        <button onClick={onClose} className="text-gray-400 hover:text-white cursor-pointer">
          <XIcon className="w-4 h-4" />
        </button>
      </div>

      <p className="text-[11px] text-gray-500 mb-4">
        Pick another showtime for the same movie within 7 days, at no extra cost. This doesn't
        count against your normal cancellation window.
      </p>

      {loading ? (
        <p className="text-sm text-gray-400 text-center py-6">Loading options…</p>
      ) : candidates.length > 0 ? (
        <div className="flex flex-col gap-2">
          {candidates.map((candidate) => (
            <button
              key={candidate.showId}
              onClick={() => chooseShow(candidate.showId)}
              disabled={reschedulingShowId !== null}
              className="flex items-center justify-between glass-panel glass-panel-hover px-4 py-3 text-left cursor-pointer disabled:opacity-50"
            >
              <div>
                <p className="text-sm font-medium">{candidate.theaterName}</p>
                <p className="text-xs text-gray-400">{candidate.screenName} &middot; {dateFormat(candidate.showDateTime)}</p>
              </div>
              <span className="text-xs text-primary font-medium shrink-0 ml-3">
                {reschedulingShowId === candidate.showId ? "Rescheduling..." : "Choose"}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="text-center py-4">
          <p className="text-sm text-gray-300 mb-4">
            {fallback || "No other showtimes for this movie are available within 7 days."}
          </p>
          <button
            onClick={() => onRefund(booking._id)}
            className="w-full px-4 py-2.5 text-sm bg-primary rounded-full font-medium cursor-pointer"
          >
            Request a refund instead
          </button>
        </div>
      )}
    </Modal>
  );
};

export default WeatherRescheduleModal;
