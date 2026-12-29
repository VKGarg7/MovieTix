import React, { useEffect, useState } from "react";
import { ShieldCheckIcon, XIcon } from "lucide-react";
import { toast } from "react-hot-toast";
import { useAppContext } from "../context/useAppContext";
import { dateFormat } from "../lib/dateFomat";
import Modal from "./common/Modal";

const REASONS = [
  { value: "illness", label: "Illness" },
  { value: "transit-failure", label: "Transit failure" },
  { value: "work-emergency", label: "Work emergency" },
  { value: "other", label: "Other" },
];

const TicketProtectionModal = ({ booking, onClose, onDone }) => {
  const { axios, getToken } = useAppContext();
  const currency = import.meta.env.VITE_CURRENCY;
  const [reason, setReason] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const loadCandidates = async () => {
      try {
        const { data } = await axios.get(
          `/api/booking/protection/${booking._id}/reschedule-candidates`,
          { headers: { Authorization: `Bearer ${await getToken()}` } }
        );
        if (data.success) setCandidates(data.candidates);
      } catch (error) {
        toast.error(error?.response?.data?.message || "Failed to load reschedule options");
      } finally {
        setLoading(false);
      }
    };
    loadCandidates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking._id]);

  const invokeProtection = async (action, newShowId) => {
    if (!reason) {
      toast.error("Choose a reason before using ticket protection");
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await axios.post(
        `/api/booking/protection/${booking._id}/invoke`,
        { action, reason, ...(newShowId ? { newShowId } : {}) },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        toast.success(action === "refund" ? "Refund initiated; protection fee retained" : "Booking rescheduled; protection fee retained");
        onDone();
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to use ticket protection");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm font-medium flex items-center gap-2">
          <ShieldCheckIcon className="w-4 h-4 text-primary" />
          Use Ticket Protection
        </p>
        <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-white cursor-pointer">
          <XIcon className="w-4 h-4" />
        </button>
      </div>

      <p className="text-xs text-gray-400 mb-4">
        Choose the reason that best applies. No documentation is required. The {currency}{booking.ticketProtection?.feeAmount || 0} protection fee is retained when used.
      </p>
      <label className="block text-xs text-gray-400 mb-2" htmlFor="ticket-protection-reason">Reason</label>
      <select
        id="ticket-protection-reason"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        className="w-full bg-[#0B0B10] border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white mb-5"
      >
        <option value="">Select a reason</option>
        {REASONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>

      <div className="mb-5">
        <p className="text-sm font-medium mb-2">Reschedule to another show</p>
        {loading ? (
          <p className="text-xs text-gray-400 py-3">Loading options...</p>
        ) : candidates.length ? (
          <div className="flex flex-col gap-2 max-h-44 overflow-y-auto">
            {candidates.map((candidate) => (
              <button
                key={candidate.showId}
                onClick={() => invokeProtection("reschedule", candidate.showId)}
                disabled={submitting}
                className="flex items-center justify-between glass-panel glass-panel-hover px-3 py-2.5 text-left cursor-pointer disabled:opacity-50"
              >
                <span>
                  <span className="block text-sm">{candidate.theaterName}</span>
                  <span className="block text-xs text-gray-400">{candidate.screenName} · {dateFormat(candidate.showDateTime)}</span>
                </span>
                <span className="text-xs text-primary">{submitting ? "Processing..." : "Choose"}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-gray-400">No same-movie shows with enough seats are available within seven days.</p>
        )}
      </div>

      <button
        onClick={() => invokeProtection("refund")}
        disabled={submitting}
        className="w-full px-4 py-2.5 text-sm bg-primary rounded-full font-medium cursor-pointer disabled:opacity-50"
      >
        {submitting ? "Processing..." : "Request refund (protection fee retained)"}
      </button>
    </Modal>
  );
};

export default TicketProtectionModal;
