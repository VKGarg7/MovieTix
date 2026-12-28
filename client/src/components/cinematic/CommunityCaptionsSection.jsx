import React, { useRef, useState } from "react";
import { toast } from "react-hot-toast";
import { CaptionsIcon, ThumbsUpIcon, ThumbsDownIcon, ChevronDownIcon } from "lucide-react";
import { useAppContext } from "../../context/useAppContext";

const CaptionRow = ({ submission, canVote, isMine, onVote }) => (
  <div className="flex items-center justify-between gap-3 py-2.5 border-b border-white/5 last:border-0">
    <div className="min-w-0">
      {submission.hasCaptionTrack ? (
        <p className="text-sm text-nebula-cyan">Available in the trailer caption menu</p>
      ) : (
        <a
          href={submission.fileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-primary hover:underline truncate block"
        >
          {submission.fileUrl}
        </a>
      )}
      <p className="text-xs text-gray-400 mt-0.5">by {submission.contributor?.name || "A viewer"}</p>
    </div>
    <div className="flex items-center gap-2 shrink-0">
      <button
        onClick={() => onVote(submission._id, "up")}
        disabled={!canVote || isMine}
        className="flex items-center gap-1 text-xs text-gray-300 hover:text-nebula-cyan disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
      >
        <ThumbsUpIcon className="w-3.5 h-3.5" /> {submission.up}
      </button>
      <button
        onClick={() => onVote(submission._id, "down")}
        disabled={!canVote || isMine}
        className="flex items-center gap-1 text-xs text-gray-300 hover:text-red-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
      >
        <ThumbsDownIcon className="w-3.5 h-3.5" /> {submission.down}
      </button>
    </div>
  </div>
);

const LanguageCard = ({ entry, userId, hasWatched, onVote }) => {
  const [expanded, setExpanded] = useState(false);
  const winner = entry.submissions.find((s) => s.isCommunityDefault);
  const others = entry.submissions.filter((s) => !s.isCommunityDefault);

  return (
    <div className="glass-panel p-5">
      <p className="text-sm font-medium mb-3">{entry.language}</p>
      <CaptionRow
        submission={winner}
        canVote={hasWatched}
        isMine={winner.contributor?._id === userId}
        onVote={onVote}
      />
      {others.length > 0 && (
        <>
          <button
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1 text-xs text-gray-400 hover:text-white mt-2 cursor-pointer transition-colors"
          >
            <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
            See {others.length} other submission{others.length === 1 ? "" : "s"}
          </button>
          {expanded && (
            <div className="mt-1">
              {others.map((submission) => (
                <CaptionRow
                  key={submission._id}
                  submission={submission}
                  canVote={hasWatched}
                  isMine={submission.contributor?._id === userId}
                  onVote={onVote}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

const CommunityCaptionsSection = ({ movieId, user, hasWatched, getToken, languages, onSubmitted }) => {
  const { axios } = useAppContext();
  const [language, setLanguage] = useState("");
  const [captionFile, setCaptionFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const captionFileRef = useRef(null);

  const handleVote = async (submissionId, choice) => {
    try {
      const { data } = await axios.post(
        `/api/captions/${submissionId}/vote`,
        { choice },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) onSubmitted();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to vote");
    }
  };

  const handleSubmit = async () => {
    if (!language.trim() || !captionFile) {
      toast.error("Enter a language and choose an SRT or WebVTT caption file");
      return;
    }
    const extension = captionFile.name.split(".").pop()?.toLowerCase();
    if (!["srt", "vtt"].includes(extension)) {
      toast.error("Choose an .srt or .vtt caption file");
      return;
    }
    if (captionFile.size > 512 * 1024) {
      toast.error("Caption files must be 512 KB or smaller");
      return;
    }
    setSubmitting(true);
    try {
      const query = new URLSearchParams({
        movieId,
        language: language.trim(),
        format: extension,
      });
      const { data } = await axios.post(
        `/api/captions/upload?${query.toString()}`,
        await captionFile.text(),
        {
          headers: {
            Authorization: `Bearer ${await getToken()}`,
            "Content-Type": "text/plain",
          },
        }
      );
      if (data.success) {
        toast.success("Caption submitted for community review");
        setLanguage("");
        setCaptionFile(null);
        if (captionFileRef.current) captionFileRef.current.value = "";
        onSubmitted();
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to submit caption");
    }
    setSubmitting(false);
  };

  return (
    <div>
      <p className="section-eyebrow mb-2">Watch In Your Language</p>
      <p className="text-2xl font-display font-medium mb-2 flex items-center gap-2">
        <CaptionsIcon className="w-6 h-6 text-primary" /> Community Captions
      </p>
      <p className="text-xs text-gray-500 mb-8">
        Community-contributed, unofficial captions — not an official subtitle track.
      </p>

      {user && hasWatched && (
        <div className="max-w-xl glass-panel p-5 mb-8">
          <p className="text-sm font-medium mb-3">Submit a caption file</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              placeholder="Language (e.g. Spanish)"
              className="flex-1 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-primary/50"
            />
            <input
              ref={captionFileRef}
              id="community-caption-file"
              type="file"
              accept=".srt,.vtt,application/x-subrip,text/vtt"
              onChange={(e) => setCaptionFile(e.target.files?.[0] || null)}
              className="flex-1 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-sm text-white file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-xs file:text-white"
            />
          </div>
          <p className="text-xs text-gray-500 mt-2">
            SRT or WebVTT, up to 512 KB. The highest-rated caption per language appears in the trailer caption menu.
            {captionFile ? ` Selected: ${captionFile.name}` : ""}
          </p>
          <button
            onClick={handleSubmit}
            disabled={submitting || !captionFile}
            className="mt-3 px-6 py-2.5 text-sm bg-primary hover:bg-primary-dull transition-colors rounded-full font-medium cursor-pointer disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit Caption"}
          </button>
        </div>
      )}

      {languages.length === 0 ? (
        <p className="text-gray-400 text-sm mb-8">No community captions yet — be the first to contribute.</p>
      ) : (
        <div className="max-w-xl flex flex-col gap-4 mb-8">
          {languages.map((entry) => (
            <LanguageCard
              key={entry.language}
              entry={entry}
              userId={user?.id}
              hasWatched={hasWatched}
              onVote={handleVote}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default CommunityCaptionsSection;
