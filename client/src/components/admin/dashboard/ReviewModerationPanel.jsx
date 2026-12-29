import React, { useCallback, useEffect, useState } from "react";
import { useAppContext } from "../../../context/useAppContext";
import toast from "react-hot-toast";

const ReviewModerationPanel = () => {
  const { axios, getToken } = useAppContext();
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axios.get("/api/review/admin/pending", {
        headers: { Authorization: `Bearer ${await getToken()}` },
      });
      if (!data.success) throw new Error(data.message || "Failed to load pending reviews");
      setReviews(data.reviews);
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to load pending reviews");
      console.error(error);
    } finally {
      setLoading(false);
    }
  }, [axios, getToken]);

  useEffect(() => {
    load();
  }, [load]);

  const resolve = async (reviewId, action) => {
    setSavingId(reviewId);
    try {
      const { data } = await axios.patch(
        `/api/review/admin/${reviewId}/moderation`,
        { action },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (!data.success) throw new Error(data.message || "Failed to update review");
      toast.success(action === "approve" ? "Review approved" : "Review rejected");
      await load();
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to update review");
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section className="glass-panel p-5 mb-8">
      <div className="mb-4">
        <p className="section-eyebrow mb-1">Community safety</p>
        <h2 className="text-lg font-display font-medium">Pending review moderation</h2>
        <p className="text-xs text-gray-500 mt-1">
          Clips without a transcript and content flagged or unavailable to automated moderation stay private until reviewed.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-gray-400">Loading pending reviews...</p>
      ) : reviews.length === 0 ? (
        <p className="text-sm text-gray-400">No reviews are waiting for moderation.</p>
      ) : (
        <div className="space-y-3">
          {reviews.map((review) => (
            <article key={review._id} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <div className="flex flex-wrap justify-between gap-2 mb-2">
                <div>
                  <p className="text-sm font-medium">{review.movie?.title || "Movie"} · {review.rating}/5</p>
                  <p className="text-xs text-gray-500">by {review.user?.name || "A viewer"}</p>
                </div>
                <span className="text-xs text-amber-300">
                  {review.moderationReason?.replaceAll("_", " ") || "pending"}
                </span>
              </div>
              {review.text ? (
                <p className="text-sm text-gray-300 whitespace-pre-wrap mb-3">{review.text}</p>
              ) : (
                <p className="text-sm text-gray-400 mb-3">Transcript unavailable — audio-only review.</p>
              )}
              {review.audioUrl && (
                <audio controls preload="none" src={review.audioUrl} className="w-full max-w-md mb-3">
                  Your browser does not support audio playback.
                </audio>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => resolve(review._id, "approve")}
                  disabled={savingId === review._id}
                  className="rounded-full bg-primary px-4 py-2 text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() => resolve(review._id, "reject")}
                  disabled={savingId === review._id}
                  className="rounded-full border border-white/10 px-4 py-2 text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  Reject
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};

export default ReviewModerationPanel;
