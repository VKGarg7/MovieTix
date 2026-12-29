import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { LockKeyhole, Plus, Trash2 } from "lucide-react";

const ReleaseScheduleConfigCard = ({ enabled, onToggle, schedule, onChange }) => {
  const totalPercentage = schedule.reduce((sum, wave) => sum + (Number(wave.percentage) || 0), 0);

  const updateWave = (index, field, value) => {
    onChange(schedule.map((wave, waveIndex) => waveIndex === index ? { ...wave, [field]: value } : wave));
  };

  const addWave = () => {
    const lastWave = schedule[schedule.length - 1];
    if (!lastWave) return;
    const splitPercentage = Math.floor(Number(lastWave.percentage) / 2);
    const lastReleaseTime = new Date(lastWave.releasesAt).getTime();
    if (splitPercentage < 1 || !Number.isFinite(lastReleaseTime)) return;
    const nextRelease = new Date(lastReleaseTime + 60 * 60 * 1000);
    const localNextRelease = new Date(nextRelease.getTime() - nextRelease.getTimezoneOffset() * 60000)
      .toISOString().slice(0, 16);
    onChange([
      ...schedule.slice(0, -1),
      { ...lastWave, percentage: Number(lastWave.percentage) - splitPercentage },
      { percentage: splitPercentage, releasesAt: localNextRelease },
    ]);
  };

  const removeWave = (index) => {
    if (schedule.length <= 2) return;
    const next = schedule.filter((_, waveIndex) => waveIndex !== index);
    const recipientIndex = index === 0 ? 0 : index - 1;
    next[recipientIndex] = {
      ...next[recipientIndex],
      percentage: Number(next[recipientIndex].percentage) + Number(schedule[index].percentage),
    };
    onChange(next);
  };

  return (
    <section className="rounded-2xl border border-nebula-amber/20 bg-nebula-amber/[0.04] p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-nebula-amber/30 bg-nebula-amber/15">
            <LockKeyhole className="h-4 w-4 text-nebula-amber" />
          </span>
          <div>
            <p className="text-sm font-medium">Countdown Drops</p>
            <p className="text-[11px] text-gray-500">Release premiere seats in timed waves</p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Enable countdown ticket drops"
          onClick={() => onToggle(!enabled)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${enabled ? "bg-nebula-amber" : "bg-white/10"}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${enabled ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>

      <AnimatePresence>
        {enabled && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <p className="mb-3 mt-3 text-[11px] text-gray-500">
              Percentages are incremental waves and must total 100%. Set every release before showtime.
              Times use your browser&apos;s local timezone and apply to every showtime in this submission.
            </p>
            <div className="space-y-2">
              {schedule.map((wave, index) => (
                <div key={index} className="grid grid-cols-[1fr_2fr_auto] items-end gap-2">
                  <label className="text-[11px] text-gray-400">
                    Wave {index + 1} (%)
                    <input
                      type="number"
                      min="1"
                      max="100"
                      step="1"
                      value={wave.percentage}
                      onChange={(event) => updateWave(index, "percentage", event.target.value)}
                      className="mt-1 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs text-white outline-none focus:border-nebula-amber/50"
                    />
                  </label>
                  <label className="text-[11px] text-gray-400">
                    Releases at
                    <input
                      type="datetime-local"
                      value={wave.releasesAt}
                      onChange={(event) => updateWave(index, "releasesAt", event.target.value)}
                      className="mt-1 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs text-white outline-none focus:border-nebula-amber/50"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => removeWave(index)}
                    disabled={schedule.length <= 2}
                    aria-label={`Remove wave ${index + 1}`}
                    className="mb-0.5 rounded-lg p-2 text-gray-500 transition-colors hover:text-red-400 disabled:opacity-25"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between">
              <p className={`text-xs ${totalPercentage === 100 ? "text-nebula-cyan" : "text-red-400"}`}>
                Total: {totalPercentage}% {totalPercentage === 100 ? "· ready" : "· must equal 100%"}
              </p>
              <button
                type="button"
                onClick={addWave}
                className="flex items-center gap-1 rounded-full border border-white/10 px-3 py-1.5 text-[11px] text-gray-300 transition-colors hover:border-nebula-amber/40"
              >
                <Plus className="h-3 w-3" /> Add wave
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};

export default ReleaseScheduleConfigCard;
