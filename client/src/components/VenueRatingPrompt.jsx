import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../context/useAppContext";
import RatingStars from "./cinematic/RatingStars";
import toast from "react-hot-toast";

const DIMENSIONS = [
  { key: "sound", label: "Sound" },
  { key: "seatComfort", label: "Seat comfort" },
  { key: "cleanliness", label: "Cleanliness" },
  { key: "temperature", label: "Temperature / AC" },
];

const emptyDimensions = Object.fromEntries(DIMENSIONS.map(({ key }) => [key, 0]));

const VenueRatingPrompt = ({ bookingId, initialRating, movieId }) => {
  const { axios, getToken } = useAppContext();
  const [rating, setRating] = useState(initialRating || null);
  const [values, setValues] = useState(initialRating?.dimensions || emptyDimensions);
  const [editing, setEditing] = useState(!initialRating);
  const [dismissed, setDismissed] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (DIMENSIONS.some(({ key }) => !values[key])) {
      toast.error("Please rate all four venue dimensions");
      return;
    }

    setSaving(true);
    try {
      const { data } = await axios.post(
        "/api/venue-rating",
        { bookingId, dimensions: values },
        { headers: { Authorization: `Bearer ${await getToken()}` } }
      );
      if (data.success) {
        setRating(data.rating);
        setEditing(false);
        toast.success("Thanks for rating the venue!");
      }
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to save your venue rating");
    } finally {
      setSaving(false);
    }
  };

  if (dismissed) return null;

  return (
    <section className="w-full max-w-sm mb-3 glass-panel p-3 text-left">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div>
          <p className="text-xs font-medium text-white">
            {rating && !editing ? "Venue feedback saved" : "How was the theater?"}
          </p>
          <p className="text-[11px] text-gray-500">Separate from your movie rating</p>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="shrink-0 text-[11px] text-gray-500 hover:text-white cursor-pointer"
        >
          Not now
        </button>
      </div>

      {editing ? (
        <>
          <div className="space-y-1.5">
            {DIMENSIONS.map(({ key, label }) => (
              <div key={key} className="flex items-center justify-between gap-2">
                <span className="text-xs text-gray-300">{label}</span>
                <RatingStars
                  value={values[key]}
                  onChange={(value) => setValues((current) => ({ ...current, [key]: value }))}
                  size="sm"
                />
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="mt-3 px-4 py-1.5 text-xs bg-primary rounded-full font-medium cursor-pointer disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save venue rating"}
          </button>
        </>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-nebula-cyan">Thanks — your feedback helps improve this screen.</p>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="shrink-0 text-xs text-primary hover:underline cursor-pointer"
          >
            Edit
          </button>
        </div>
      )}

      {movieId && (
        <Link
          to={`/movies/${movieId}#reviews`}
          className="inline-block mt-2 text-[11px] text-gray-400 hover:text-white underline underline-offset-2"
        >
          Rate the movie separately
        </Link>
      )}
    </section>
  );
};

export default VenueRatingPrompt;
