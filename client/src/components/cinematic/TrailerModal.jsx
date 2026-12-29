import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { XIcon } from "lucide-react";
import toast from "react-hot-toast";
import { useAppContext } from "../../context/useAppContext";
import CinematicPlayer from "./CinematicPlayer";

const getEmbedUrl = (url) => {
  const videoId = url.split("v=")[1];
  return `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`;
};

const TrailerModal = ({ open, onClose, videoUrl, captionTracks = [] }) => {
  const { axios } = useAppContext();
  const [selectedTrackId, setSelectedTrackId] = useState("");
  const [captionCues, setCaptionCues] = useState([]);
  const requestIdRef = useRef(0);
  const playableTracks = captionTracks || [];

  useEffect(() => {
    requestIdRef.current += 1;
    setSelectedTrackId("");
    setCaptionCues([]);
  }, [open, videoUrl]);

  const handleTrackChange = async (event) => {
    const submissionId = event.target.value;
    const requestId = ++requestIdRef.current;
    setSelectedTrackId(submissionId);
    setCaptionCues([]);
    if (!submissionId) return;

    try {
      const { data } = await axios.get(`/api/captions/${submissionId}/cues`);
      if (requestId === requestIdRef.current && data.success) setCaptionCues(data.cues);
    } catch (error) {
      if (requestId === requestIdRef.current) {
        toast.error(error?.response?.data?.message || "Failed to load community captions");
      }
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="fixed inset-0 z-[100] flex items-center justify-center p-6"
          onClick={onClose}
        >
          <div className="absolute inset-0 bg-black/85 backdrop-blur-md" />
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-4xl glass-panel p-3 md:p-4"
          >
            <button
              onClick={onClose}
              className="absolute -top-4 -right-4 w-10 h-10 rounded-full bg-black/80 border border-white/10 flex items-center justify-center hover:bg-primary transition-colors z-10"
            >
              <XIcon className="w-5 h-5" />
            </button>
            {playableTracks.length > 0 ? (
              <>
                <div className="flex items-center justify-end gap-2 mb-3 pr-8">
                  <label htmlFor="trailer-community-captions" className="text-xs text-gray-400">
                    Community captions
                  </label>
                  <select
                    id="trailer-community-captions"
                    value={selectedTrackId}
                    onChange={handleTrackChange}
                    className="max-w-48 bg-[#0B0B10] border border-white/15 rounded-full px-3 py-1.5 text-xs text-white"
                  >
                    <option value="">Off</option>
                    {playableTracks.map((track) => (
                      <option key={track.submissionId} value={track.submissionId}>
                        {track.language}
                      </option>
                    ))}
                  </select>
                </div>
                <CinematicPlayer
                  trailer={{ videoUrl }}
                  captionCues={captionCues}
                  autoPlay
                />
              </>
            ) : (
              <div className="rounded-[20px] overflow-hidden aspect-video">
                <iframe
                  width="100%"
                  height="100%"
                  src={getEmbedUrl(videoUrl)}
                  title="Trailer"
                  frameBorder="0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default TrailerModal;
