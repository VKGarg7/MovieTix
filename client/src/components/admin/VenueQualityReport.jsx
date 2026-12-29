import React from "react";
import InlineSpinner from "./InlineSpinner";

const DIMENSIONS = [
  { key: "sound", label: "Sound" },
  { key: "seatComfort", label: "Seat comfort" },
  { key: "cleanliness", label: "Cleanliness" },
  { key: "temperature", label: "Temperature / AC" },
];

const VenueQualityReport = ({ loading, screens }) => (
  <section className="glass-panel p-5 mb-10">
    <div className="mb-4">
      <p className="section-eyebrow mb-1">Operations</p>
      <h2 className="text-lg font-display font-medium">Theater Report Card</h2>
      <p className="text-xs text-gray-500 mt-1">
        Guest feedback by screen, separate from movie ratings and revenue analytics.
      </p>
    </div>

    {loading ? (
      <InlineSpinner />
    ) : screens.length === 0 ? (
      <p className="text-sm text-gray-400">No screens are available for this theater.</p>
    ) : (
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {screens.map((screen) => {
          const declining = DIMENSIONS.filter(({ key }) => screen.dimensions[key].declining);
          return (
            <article key={screen.screenId} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div>
                  <p className="text-sm font-medium text-white">{screen.theaterName} · {screen.screenName}</p>
                  <p className="text-xs text-gray-500">{screen.city}</p>
                </div>
                {declining.length > 0 && (
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] text-amber-300">
                    Needs attention
                  </span>
                )}
              </div>

              <p className={`text-xs mb-3 ${screen.enoughData ? "text-gray-400" : "text-amber-200"}`}>
                {screen.enoughData
                  ? `${screen.ratingCount} venue ratings`
                  : `Not enough data yet · ${screen.ratingCount} of 5 ratings`}
              </p>

              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                {DIMENSIONS.map(({ key, label }) => {
                  const score = screen.dimensions[key];
                  return (
                    <div key={key} className="min-w-0">
                      <p className="text-[11px] text-gray-500">{label}</p>
                      <p className={`text-sm font-medium ${score.declining ? "text-amber-300" : "text-gray-200"}`}>
                        {score.average == null ? "—" : `${score.average.toFixed(1)} / 5`}
                        {score.declining && (
                          <span className="ml-1 text-[10px]">
                            down {Math.abs(score.change).toFixed(1)} this week
                          </span>
                        )}
                      </p>
                    </div>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>
    )}
    <p className="text-[10px] text-gray-600 mt-3">
      Scores need 5 responses; a weekly decline is flagged at 0.5 points with at least 3 ratings in each 7-day period.
    </p>
  </section>
);

export default VenueQualityReport;
