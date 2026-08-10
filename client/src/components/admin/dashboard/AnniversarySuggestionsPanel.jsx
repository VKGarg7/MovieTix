import React, { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { CalendarHeartIcon, XIcon, ClapperboardIcon } from "lucide-react";
import { useAppContext } from "../../../context/useAppContext";

const CONFIDENCE_STYLES = {
  high: "bg-nebula-cyan/10 border-nebula-cyan/25 text-nebula-cyan",
  medium: "bg-nebula-violet/10 border-nebula-violet/25 text-nebula-violet",
  low: "bg-nebula-amber/10 border-nebula-amber/25 text-nebula-amber",
};

const CONFIDENCE_LABELS = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence",
};

const formatAnniversaryDate = (date) =>
  new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const AnniversarySuggestionsPanel = ({ theaterId }) => {
  const { axios, getToken } = useAppContext();
  const navigate = useNavigate();
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);

  const fetchSuggestions = async () => {
    try {
      const { data } = await axios.get("/api/admin/anniversary-suggestions", {
        params: theaterId ? { theaterId } : undefined,
        headers: { Authorization: `Bearer ${await getToken()}` },
      });
      if (data.success) setSuggestions(data.suggestions);
    } catch (error) {
      console.error("Failed to load anniversary suggestions:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSuggestions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theaterId]);

  const updateStatus = async (id, status) => {
    setUpdatingId(id);
    try {
      const { data } = await axios.patch(
        `/api/admin/anniversary-suggestions/${id}`,
        { status },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        setSuggestions((prev) => prev.filter((s) => s._id !== id));
      }
    } catch (error) {
      console.error("Failed to update anniversary suggestion:", error);
    }
    setUpdatingId(null);
  };

  const handleCreateShow = (suggestion) => {
    updateStatus(suggestion._id, "converted");
    navigate(`/admin/add-shows?movieId=${suggestion.movieId._id || suggestion.movieId}`);
  };

  return (
    <div className="relative glass-panel p-5 md:p-6 h-full flex flex-col overflow-hidden">
      <div
        className="absolute -top-16 -right-16 w-48 h-48 rounded-full blur-3xl opacity-25 pointer-events-none"
        style={{ background: "radial-gradient(circle, rgba(255,184,107,0.5), transparent 70%)" }}
      />
      <div className="relative flex items-center gap-2 mb-4">
        <span className="relative w-8 h-8 rounded-lg flex items-center justify-center bg-nebula-amber/15 border border-nebula-amber/30">
          <CalendarHeartIcon className="w-4 h-4 text-nebula-amber" />
        </span>
        <p className="text-sm font-medium">Anniversary Rewatch Suggestions</p>
      </div>

      {loading ? (
        <div className="space-y-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-20 rounded-xl bg-white/5 animate-pulse" />
          ))}
        </div>
      ) : suggestions.length === 0 ? (
        <p className="relative text-sm text-gray-400">No anniversary opportunities right now.</p>
      ) : (
        <div className="relative flex-1 space-y-3 overflow-y-auto no-scrollbar max-h-96">
          <AnimatePresence initial={false}>
            {suggestions.map((suggestion) => (
              <motion.div
                key={suggestion._id}
                layout
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: 20 }}
                transition={{ duration: 0.3 }}
                className="px-3.5 py-3 rounded-xl border border-white/8 bg-white/[0.02]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-100 truncate">
                      {suggestion.movieId?.title || "Unknown movie"}
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {suggestion.anniversaryYear} years — {formatAnniversaryDate(suggestion.anniversaryDate)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-medium border ${CONFIDENCE_STYLES[suggestion.confidence]}`}
                  >
                    {CONFIDENCE_LABELS[suggestion.confidence]}
                  </span>
                </div>

                <p className="text-xs text-gray-400 mt-2">{suggestion.rationale}</p>

                <details className="mt-2">
                  <summary className="text-[11px] text-primary cursor-pointer w-fit">Marketing copy</summary>
                  <p className="text-[11px] text-gray-400 mt-1">{suggestion.marketingCopy}</p>
                </details>

                <div className="flex items-center gap-2 mt-3">
                  <button
                    onClick={() => handleCreateShow(suggestion)}
                    disabled={updatingId === suggestion._id}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-primary rounded-full font-medium cursor-pointer disabled:opacity-50"
                  >
                    <ClapperboardIcon className="w-3.5 h-3.5" /> Create Show
                  </button>
                  <button
                    onClick={() => updateStatus(suggestion._id, "dismissed")}
                    disabled={updatingId === suggestion._id}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-400 hover:text-white border border-white/10 rounded-full cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    <XIcon className="w-3.5 h-3.5" /> Dismiss
                  </button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
};

export default AnniversarySuggestionsPanel;
